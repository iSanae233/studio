# Multi-region deployment

Use a separate [regional deployment](architecture.md#regional--several-instances-in-one-region) in each region. Route a user to the same region on every request. Sandclave keeps sessions, databases and vector indexes local to each region. Your application owns cross-region routing and any shared billing or chat entry point.

1. [Configure one cell](#the-cell) and verify its shared storage and secrets.
2. [Assign each user a region](#pinning-users-to-a-region) before enabling [shared chat ingress](#a-shared-chat-front-door).
3. Plan [user moves](#moving-a-user-between-regions) and [disaster recovery](#disaster-recovery) separately. A healthy neighboring cell has no automatic copy of the original session.

## The cell

One cell per region:

```yaml
runtime:
  topology: regional
  region: eu-west
  zone: eu-west-1a
  persistence: postgres://sandclave:${PG_PASSWORD}@db.eu-west.internal:5432/sandclave?sslmode=require
  admin:
    operators: { alice: "${ALICE_ADMIN_TOKEN}" }
  shutdown_grace: 5s
media: { backend: s3, s3: { bucket: sandclave-eu-media, region: eu-west-1 } }
files: { backend: s3, s3: { bucket: sandclave-eu-files, region: eu-west-1 } }
memory:
  backends:
    hot: { provider: redis, config: { url: redis://redis.eu-west.internal:6379 } }
    vec: { provider: qdrant, config: { url: http://qdrant.eu-west.internal:6333 } }
```

Every instance in the cell runs this config with the same `runtime.region`
(or shares it via `runtime.config_store: database`, with `gateway.trusted_proxies`
configured when behind an L7 load balancer). Instances differ only in their listen
addresses and their zone label. The validator refuses a local blob directory
(note `files:` may be omitted to inherit `media`'s S3 store), a SQLite memory
backend or SQLite `runtime.cells.persistence`, a log-plane directory, a cell
with no shared admin token or named operators, a `remote` sandbox without
`runtime.sandbox.signing_key`, `media.temp_url.enabled` without `secret`, and
Telegram channels or `runtime.cells.telegram_manager` in webhook mode without a webhook secret.

The cell's Redis is one region-wide cluster: sessions move between AZs within
the cell, so Redis locality is `region`. A durable conversation store must not
be on `volatile` (`instance`); validation refuses it unless the store sets
`locality_ok: true`.

## Pinning users to a region

The front door owns the user → region mapping. It should:

- create the profile in the user's home cell (`POST /v1/users/register` against
  that cell), and keep the mapping in its own database;
- send every subsequent request — `/v1/users/me`, channel traffic, Studio
  admin calls — to the same cell;
- route sign-up, invites, credential setup and password/identity changes to
  the home cell, never to a random one behind a load balancer.

`GET /v1/users/config` reports `"region"`, and `/admin/api/state` reports
`topology`, `region`, `zone`, `storage`, `config_epoch_differs`, optional
`cell`, and every live instance, so the front door (and an operator)
can tell which cell answered. Within a `regional` cell, `replyrelay` and the
shared `chat_requests` table (`chatreq`) relay cross-pod synchronous HTTP,
OpenAI, and Studio playground replies back to the ingress instance holding the
client connection. A load balancer that spreads one user's requests
across cells will split their profile, memory and files; pin at the edge, not
by luck.

## A shared chat front door

A Telegram bot has exactly one receiver for its webhook — or one long-polling
consumer. Two cells configured with the same bot token will fight over updates,
and whichever wins handles users who belong to the other cell. The same is true
of most chat platforms.

The pattern is a front-door router or per-cell bot credentials:

1. One service owns the bot token and receives every update (or each region runs its own bot token).
2. It resolves the sender to a region (the same mapping as above).
3. It forwards the message to that cell's `webhook` channel (or routes directly when each cell holds its own bot token).

Channels that are stateless per request (`webhook`, `github`) can be load-balanced to the user's cell directly; channels with a single external receiver (Telegram, most chat SDKs) go through the front door or use per-region bot credentials:

```bash
# Front door forwards an update to the user's home cell webhook:
curl -X POST https://eu-west.internal/webhook/telegram-proxy/ \
  -H 'Content-Type: application/json' \
  -d '{"from":"tg:12345","text":"hello"}'
```

## Admin and billing

Admin APIs are per cell. Studio connects to one cell at a time;
Studio's connection profiles keep one entry per cell, so switching regions is
the account switcher in the command bar rather than re-entering a token.

Billing fans out: call `GET /admin/api/usage` on every cell and sum the results (`tokens_input`, `tokens_output`, `tokens_cached`, `tokens_reasoning`, `calls`, `failed`, `billable_tokens`, `shell_cpu_ms`, `shell_memory_mb_s`, `shell_bandwidth_bytes`, `storage_bytes`, and `estimated_cost_micros`). Usage is deliberately not replicated across cells — a cross-region aggregation would have to reconcile two ledgers, and the ledger is the thing quota decisions are made from.

## Moving a user between regions

`GET /admin/api/users/{id}/bundle?public_key=<base64 X25519 public key>` returns
a zip with the profile, linked handles, memory rows in the user's scope, file
trees and blob bytes, group memberships, and credentials sealed to that public
key. `POST /admin/api/users/import` on the destination cell takes the zip and
the matching private key, recreates the profile with the same user uuid,
re-encrypts the credentials with that cell's master key, and reports what it
could not carry (a group the destination does not have, a store binding it does
not expose).

The CLI wraps both ends:

```
sandclave user keygen eu-move
sandclave user export u_abc -url https://eu-west.internal -pubkey eu-move.pub -out u_abc.zip
sandclave user import u_abc.zip -url https://us-east.internal -key eu-move.key
```

Move a user while they are idle: their sessions belong to the old cell until
the bundle is imported, and traffic sent to the new cell before that creates a
second, empty conversation. The front door should stop routing to the old cell,
drain (the old cell's `shutdown_grace` does not help here — this is a routing
change), import, then send traffic to the new cell.

## Disaster recovery

Each cell has its own PostgreSQL primary. A region outage is recovered by
standing up a replacement cell, not by promoting a global primary:

1. Keep a cross-region standby of the cell's PostgreSQL (streaming
   replication or a scheduled snapshot — the engine does not manage it).
2. Keep the S3 buckets replicated to the replacement region.
3. On loss of the region, promote the standby and start a cell with
   `runtime.region` set to the replacement region's label, pointing at the
   promoted database and the replicated buckets.
4. Re-point the front door's region mapping at the new cell. Sessions resume
   from the shared store; the `shutdown_grace` drain does not apply to a
   crashed cell, so peers in the old cell (if any survived) hand over at the
   session lease TTL.
5. Recreate the identity-provider, bot credentials, and cryptographic keys in the new cell (`CREDENTIALS_MASTER_KEY` so encrypted user credentials decrypt, `runtime.sandbox.signing_key` for remote workers, plus `ADMIN_TOKEN` / operator tokens), re-point `sandclave worker` nodes at the new cell URL, and verify connectivity with `sandclave doctor -online` before shifting traffic.

A user move between cells is the same bundle mechanism at a smaller scale. A
whole-region move is a database promotion plus a bundle for any users whose
home cell must change.

## What not to do

- Do not point two cells at one PostgreSQL to "share" state: the lease table
  would arbitrate sessions across regions, which is the global tier this
  design deliberately does not have, and the cross-region latency would land
  on every lease renewal.
- Do not put a cross-region Redis or Qdrant in front of two cells. A region's
  Redis is its own; a shared one reintroduces the cross-region dependency.
- Do not use one Telegram bot token in two cells.
- Do not replicate the usage ledger and sum replicas; fan out reads instead.
