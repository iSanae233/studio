import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, Client, encodeBody, errorMessage, featureOff, normalizeURL, parseBody, readSSE } from '@/api/client'
import type { ChatEvent } from '@/api/types'

function sse(chunks: string[]): Response {
  const enc = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch))
      c.close()
    },
  })
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}

function json(status: number, body: unknown): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
}

afterEach(() => vi.unstubAllGlobals())

describe('client', () => {
  it('sends the bearer token straight to the runtime in direct mode', async () => {
    const fetchMock = vi.fn(async () => json(200, { ok: true, agents: [{ name: 'echo' }] }))
    vi.stubGlobal('fetch', fetchMock)
    const c = new Client({ url: '127.0.0.1:8080/', token: ' secret ', viaProxy: false })
    const agents = await c.agents()
    expect(agents[0].name).toBe('echo')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('http://127.0.0.1:8080/admin/api/studio/agents')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer secret')
    expect(init.credentials).toBe('omit')
  })

  it('routes through the local proxy and names the target', async () => {
    const fetchMock = vi.fn(async () => json(200, { ok: true }))
    vi.stubGlobal('fetch', fetchMock)
    const c = new Client({ url: 'unix:///run/sandclave/admin.sock', token: 't', viaProxy: false })
    // A socket can only be reached through the proxy, whatever was asked.
    expect(c.viaProxy).toBe(true)
    expect(c.local).toBe(true)
    await c.state()
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/__af/admin/api/state')
    expect((init.headers as Record<string, string>)['X-AF-Target']).toBe('unix:///run/sandclave/admin.sock')
  })

  it('turns a nil list into an empty one', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(200, { ok: true, agents: null })))
    expect(await new Client({ url: 'http://x', token: 't', viaProxy: false }).agents()).toEqual([])
  })

  it('reports a rejected token', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(401, 'unauthorized\n')))
    const err = await new Client({ url: 'http://x', token: 'bad', viaProxy: false }).ping().catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(401)
    expect(err.message).toBe('admin token rejected: unauthorized')
  })

  it('joins validation errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(400, { ok: false, errors: ['name is required', 'unknown agent'] })))
    const err = await new Client({ url: 'http://x', token: 't', viaProxy: false }).channels().catch((e) => e)
    expect(err.message).toBe('name is required; unknown agent')
  })

  it('explains an unreachable runtime, and CORS in direct mode', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    vi.stubGlobal('location', { origin: 'http://127.0.0.1:5173' })
    const err = await new Client({ url: 'http://127.0.0.1:1', token: 't', viaProxy: false }).ping().catch((e) => e)
    expect(err.status).toBe(0)
    expect(err.network).toBe(true)
    expect(err.message).toContain('cannot reach http://127.0.0.1:1')
    expect(err.message).toContain('runtime.admin.cors_origins')
  })

  it('opens Windows Logs while idle, then decodes split UTF-8 without replaying history', async () => {
    const bytes = new TextEncoder().encode('data: 日志\n\ndata: live\n\n')
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(null, { headers: { 'X-Studio-Stream': 'private-handle' } }))
      .mockResolvedValueOnce(new Response(null)) // idle pull
      .mockResolvedValueOnce(new Response(bytes.slice(0, 7)))
      .mockResolvedValueOnce(new Response(bytes.slice(7)))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)
    const c = new Client({ url: 'studio://personal', token: '', viaProxy: true })
    const events: string[] = []
    await c.logs(line => events.push(line), undefined, () => {
      expect(fetchMock).toHaveBeenCalledTimes(1)
      events.push('open')
    })
    expect(events).toEqual(['open', '日志', 'live'])
    for (const [url, init] of fetchMock.mock.calls.slice(1)) {
      expect(url).toBe('/__af/__desktop/stream')
      expect(init.headers).toEqual({ 'X-Studio-Stream': 'private-handle' })
    }
  })

  it('closes a Windows log subscription when navigation aborts the pending read', async () => {
    const ctl = new AbortController()
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(null, { headers: { 'X-Studio-Stream': 'logs' } }))
      .mockImplementationOnce(async (_url, { signal }) => {
        ctl.abort()
        signal.throwIfAborted()
      })
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)
    const c = new Client({ url: 'http://x', token: 'secret', viaProxy: true })
    await expect(c.logs(vi.fn(), ctl.signal)).rejects.toMatchObject({ name: 'AbortError' })
    const [url, init] = fetchMock.mock.calls[2]
    expect(url).toBe('/__af/__desktop/stream')
    expect(init.method).toBe('DELETE')
    expect(init.headers).toEqual({ 'X-Studio-Stream': 'logs' })
    expect(init.signal).toBeUndefined()
  })

  it('ignores desktop handles from a direct runtime', async () => {
    const res = sse(['data: direct\n\n'])
    res.headers.set('X-Studio-Stream', 'untrusted')
    const fetchMock = vi.fn().mockResolvedValueOnce(res)
    vi.stubGlobal('fetch', fetchMock)
    const line = vi.fn()
    await new Client({ url: 'http://x', token: 't', viaProxy: false }).logs(line)
    expect(line).toHaveBeenCalledWith('direct')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reads a playground turn as trace, reply and done events', async () => {
    const stream = [
      ': keepalive\n\n',
      'event: trace\ndata: {"trace":{"seq":1,"kind":"turn.start"}}\n\n',
      // A chunk boundary in the middle of an event must not split it.
      'event: reply\ndata: {"reply":{"text":"hel',
      'lo","status":"final"}}\n\n',
      'event: done\r\ndata: {"type":"done","done":{"thread":"t1","events":2,"timed_out":false}}\r\n\r\n',
    ]
    vi.stubGlobal('fetch', vi.fn(async () => sse(stream)))
    const events: ChatEvent[] = []
    await new Client({ url: 'http://x', token: 't', viaProxy: false }).chat({ agent: 'echo', thread: 't1', text: 'hi' }, (ev) => events.push(ev))
    expect(events.map((e) => e.type)).toEqual(['trace', 'reply', 'done'])
    expect(events[0].trace?.kind).toBe('turn.start')
    expect(events[1].reply?.text).toBe('hello')
    expect(events[2].done?.thread).toBe('t1')
  })

  it('streams approval prompts and submits studio approval decisions', async () => {
    const stream = [
      'event: trace\ndata: {"trace":{"seq":1,"kind":"turn.start"}}\n\n',
      'event: approval\ndata: {"type":"approval","approval":{"id":"ap-1","session_key":"echo|studio:t1","agent":"echo","action":"builtin:fs.write","destination":"sandbox:app","args_preview":{"api_key":"[REDACTED]"},"expires_at":1800000000}}\n\n',
      'event: done\ndata: {"type":"done","done":{"thread":"t1","events":1,"timed_out":false}}\n\n',
    ]
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(sse(stream))
      .mockResolvedValueOnce(json(200, { ok: true, approvals: [{ id: 'ap-1', status: 'pending', session_key: 'echo|studio:t1', agent: 'echo', action: 'builtin:fs.write', expires_at: 1800000000, created_at: 1700000000 }] }))
      .mockResolvedValueOnce(json(200, { ok: true, approval: { id: 'ap-1', status: 'approved', session_key: 'echo|studio:t1', agent: 'echo', action: 'builtin:fs.write', expires_at: 1800000000, created_at: 1700000000 } }))
    vi.stubGlobal('fetch', fetchMock)

    const c = new Client({ url: 'http://x', token: 't', viaProxy: false })
    const events: ChatEvent[] = []
    await c.chat({ agent: 'echo', thread: 't1', text: 'write' }, (ev) => events.push(ev))
    expect(events.map((e) => e.type)).toEqual(['trace', 'approval', 'done'])
    expect(events[1].approval?.args_preview?.api_key).toBe('[REDACTED]')

    const list = await c.studioApprovals('echo|studio:t1')
    expect(list).toHaveLength(1)
    expect(list[0].id).toBe('ap-1')

    const decided = await c.decideStudioApproval('ap-1', true)
    expect(decided.status).toBe('approved')
  })

  it('reads the log tail line by line', async () => {
    const lines: string[] = []
    await readSSE(sse(['data: 10:00:00 INF up\n\ndata: 10:00:01 ERR boom\n\n', 'data: tail without blank line\n']), (_e, d) => lines.push(d))
    expect(lines).toEqual(['10:00:00 INF up', '10:00:01 ERR boom', 'tail without blank line'])
  })

  it('sends an empty tenant when removing an every-member grant', async () => {
    const fetchMock = vi.fn(async () => json(200, { ok: true }))
    vi.stubGlobal('fetch', fetchMock)
    await new Client({ url: 'http://x', token: 't', viaProxy: false }).removeGrant('p 1', 'echo', '')
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe('http://x/admin/api/pools/p%201/grants?agent=echo&tenant=')
  })

  it('recognizes a switched-off subsystem', () => {
    expect(featureOff(new ApiError(503, 'identity layer not enabled'))).toContain('runtime.identity.enabled')
    expect(featureOff(new ApiError(500, 'boom'))).toBeNull()
  })

  it('normalizes addresses', () => {
    expect(normalizeURL(' 127.0.0.1:8080/ ')).toBe('http://127.0.0.1:8080')
    expect(normalizeURL('unix:///run/a.sock')).toBe('unix:///run/a.sock')
  })
})

describe('nanosecond mtimes', () => {
  // The runtime stamps channels.yaml and the safety config in nanoseconds and
  // refuses a write whose stamp differs by a single digit.
  const exact = '1794839575017614971'

  it('survives the round trip digit for digit', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'GET'
        ? new Response(`{"ok":true,"mtime": ${exact},"channels":[]}`, { status: 200 })
        : new Response(`{"ok":true,"mtime":${exact},"channels":[]}`, { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const c = new Client({ url: 'http://x', token: 't', viaProxy: false })
    const list = await c.channels()
    expect(list.mtime).toBe(exact)
    // A plain JSON.parse would have rounded it.
    expect(String(JSON.parse(`{"mtime":${exact}}`).mtime)).not.toBe(exact)

    await c.saveChannel(0, { name: 'local', type: 'webhook', agent: 'echo' }, list.mtime)
    const put = fetchMock.mock.calls[1] as unknown as [string, RequestInit]
    // Sent as a bare number: Go's int64 field rejects a quoted value.
    expect(put[1].body).toContain(`"mtime":${exact}}`)
    expect(put[1].body).not.toContain(`"${exact}"`)

    await c.deleteChannel(2, list.mtime)
    expect((fetchMock.mock.calls[2] as unknown as [string])[0]).toBe(`http://x/admin/api/studio/channels/2?mtime=${exact}`)
  })

  it('leaves second-resolution stamps as numbers', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"ok":true,"mtime":1794839575,"raw":"a: 1","path":"/x","view":{}}', { status: 200 })))
    const f = await new Client({ url: 'http://x', token: 't', viaProxy: false }).config()
    expect(f.mtime).toBe(1794839575)
  })

  it('does not rewrite a look-alike inside a string value', () => {
    const body = encodeBody({ raw: 'note: "mtime":"123"', mtime: exact })
    expect(JSON.parse(body.replace(/"mtime":\d+\}$/, '"mtime":0}')).raw).toBe('note: "mtime":"123"')
    expect(parseBody<{ text: string }>('{"text":"\\"mtime\\": 1794839575017614971"}').text).toBe('"mtime": 1794839575017614971')
  })
})

describe('timeouts', () => {
  it('gives up on a runtime that never answers', async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
          }),
      ),
    )
    const pending = new Client({ url: 'http://x', token: 't', viaProxy: false }).state().catch((e) => e)
    await vi.advanceTimersByTimeAsync(61_000)
    const err = await pending
    vi.useRealTimers()
    expect(err).toBeInstanceOf(ApiError)
    expect(err.message).toBe('no answer from http://x within 60s')
  })
})

describe('error sanitization and feature flags', () => {
  it('suppresses HTML error bodies instead of showing raw markup', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<!doctype html><html><body><h1>502 Bad Gateway</h1></body></html>', { status: 502 })),
    )
    const err = await new Client({ url: 'http://x', token: 't', viaProxy: false }).state().catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.message).not.toContain('<html')
    expect(err.message).not.toContain('<h1>')
    expect(err.message).toContain('502')
  })

  it('strips multi-line Go and JS stack traces in errorMessage', () => {
    const goErr = new Error('panic: runtime error\ngoroutine 1 [running]:\nmain.main()\n\t/srv/app/main.go:42 +0x1a')
    expect(errorMessage(goErr)).toBe('panic: runtime error')

    const jsErr = new Error('boom happened\n    at render (App.tsx:10:5)\n    at flush (react.js:20:3)')
    expect(errorMessage(jsErr)).toBe('boom happened')
  })

  it('returns worker guidance from featureOff on 503 worker disabled errors', () => {
    const msg = featureOff(new ApiError(503, 'remote workers not enabled'))
    expect(msg).not.toBeNull()
    expect(msg?.toLowerCase()).toContain('remote worker')
  })
})

describe('Studio Telegram test & Event Center client APIs', () => {
  const origFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = origFetch
  })

  it('calls POST /admin/api/studio/channels/telegram/test and unwraps bot info', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          bot: {
            bot_id: 9901,
            username: 'helper_bot',
            first_name: 'Helper',
            can_join_groups: true,
            can_read_all_group_messages: false,
            privacy_mode_enabled: true,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    globalThis.fetch = mockFetch as unknown as typeof fetch

    const client = new Client({ url: 'http://127.0.0.1:8080', token: 'tok', viaProxy: false })
    const bot = await client.testTelegramToken({ index: 0, token: 'abc' })
    expect(bot.username).toBe('helper_bot')
    expect(bot.privacy_mode_enabled).toBe(true)

    const [url, init] = mockFetch.mock.calls[0]
    expect(String(url)).toBe('http://127.0.0.1:8080/admin/api/studio/channels/telegram/test')
    expect((init as RequestInit).method).toBe('POST')
  })

  it('queries studioEvents and studioSessionTrace with URL parameters', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            events: [
              {
                id: 'e1',
                ts: 1700000000,
                direction: 'out',
                status: 'ignored',
                channel: 'telegram',
                chat: '-1001',
                sender: '-1001',
                agent: 'group_bot',
                session_id: 'group_bot|telegram:-1001',
                text: 'not_mentioned',
                has_trace: true,
                outcome: 'ignored',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            session: 'group_bot|telegram:-1001',
            events: [
              { seq: 1, ts: '2026-01-01T00:00:00Z', agent: 'group_bot', session: 'group_bot|telegram:-1001', kind: 'turn.skip', text: 'not_mentioned', ok: true },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
    globalThis.fetch = mockFetch as unknown as typeof fetch

    const client = new Client({ url: 'http://127.0.0.1:8080', token: 'tok', viaProxy: false })
    const events = await client.studioEvents({ channel: 'telegram', status: 'ignored', limit: 50 })
    expect(events).toHaveLength(1)
    expect(events[0].outcome).toBe('ignored')
    expect(String(mockFetch.mock.calls[0][0])).toBe('http://127.0.0.1:8080/admin/api/studio/events?channel=telegram&status=ignored&limit=50')

    const trace = await client.studioSessionTrace('group_bot|telegram:-1001')
    expect(trace.session).toBe('group_bot|telegram:-1001')
    expect(trace.events[0].kind).toBe('turn.skip')
    expect(String(mockFetch.mock.calls[1][0])).toContain('/admin/api/studio/session-trace?session=group_bot')

    mockFetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          session: 'group_bot|telegram:-1001',
          turn: 'turn-42',
          events: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    const turnTrace = await client.studioSessionTrace('group_bot|telegram:-1001', undefined, 'turn-42')
    expect(turnTrace.turn).toBe('turn-42')
    expect(String(mockFetch.mock.calls[2][0])).toBe(
      'http://127.0.0.1:8080/admin/api/studio/session-trace?session=group_bot%7Ctelegram%3A-1001&turn=turn-42',
    )
  })

  it('calls POST /admin/api/studio/channels/qq/test and unwraps QQ bot info', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          bot: {
            app_id: '102999',
            bot_id: 'qq-1',
            username: 'QQGroupBot',
            gateway_url: 'wss://api.bot.qq.com/websocket',
            shards: 1,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    globalThis.fetch = mockFetch as unknown as typeof fetch

    const client = new Client({ url: 'http://127.0.0.1:8080', token: 'tok', viaProxy: false })
    const bot = await client.testQQCredentials({ index: 0, app_id: '102999', secret: 'sec' })
    expect(bot.app_id).toBe('102999')
    expect(bot.username).toBe('QQGroupBot')
    expect(String(mockFetch.mock.calls[0][0])).toBe('http://127.0.0.1:8080/admin/api/studio/channels/qq/test')
  })

  it('posts email test connection requests without leaking secrets', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          email: {
            imap_host: 'imap.example.com',
            imap_port: 993,
            smtp_host: 'smtp.example.com',
            smtp_port: 465,
            username: 'bot@example.com',
            mailbox: 'INBOX',
            messages: 4,
            idle_support: true,
            imap_ok: true,
            smtp_ok: true,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    globalThis.fetch = mockFetch as unknown as typeof fetch

    const client = new Client({ url: 'http://127.0.0.1:8080', token: 'tok', viaProxy: false })
    const info = await client.testEmailConnection({
      index: 0,
      imap_host: 'imap.example.com',
      smtp_host: 'smtp.example.com',
      username: 'bot@example.com',
    })
    expect(info.imap_ok).toBe(true)
    expect(info.smtp_ok).toBe(true)
    expect(info.idle_support).toBe(true)
    expect(info.messages).toBe(4)
    expect(String(mockFetch.mock.calls[0][0])).toBe('http://127.0.0.1:8080/admin/api/studio/channels/email/test')
  })

  it('calls POST /admin/api/studio/channels/onebot11/test and onebot12/test', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, bot: { user_id: 1001, nickname: 'OB11' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, bot: { impl: 'go-ob12', version: '1.0', onebot_version: '12' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    globalThis.fetch = mockFetch as unknown as typeof fetch

    const client = new Client({ url: 'http://127.0.0.1:8080', token: 'tok', viaProxy: false })
    const b11 = await client.testOneBot11Credentials({ api_base: 'ws://127.0.0.1:3001' })
    expect(b11.user_id).toBe(1001)
    expect(String(mockFetch.mock.calls[0][0])).toBe('http://127.0.0.1:8080/admin/api/studio/channels/onebot11/test')

    const b12 = await client.testOneBot12Credentials({ api_base: 'http://127.0.0.1:8088' })
    expect(b12.impl).toBe('go-ob12')
    expect(String(mockFetch.mock.calls[1][0])).toBe('http://127.0.0.1:8080/admin/api/studio/channels/onebot12/test')
  })
})
