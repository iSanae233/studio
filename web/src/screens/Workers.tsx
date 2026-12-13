import { useState } from 'react'
import { Plus, RotateCw, Trash2 } from 'lucide-react'
import type { WorkerInfo, WorkerTokenInfo } from '@/api/types'
import { errorMessage, featureOff } from '@/api/client'
import {
  AsyncView,
  Banner,
  Button,
  Chip,
  Chips,
  CopyButton,
  Field,
  IconButton,
  Input,
  Modal,
  Page,
  Section,
  StatusChip,
  Table,
} from '@/components/ui'
import { useAsync, useScreenActions } from '@/lib/hooks'
import { humanDuration, orDash, shortID } from '@/lib/format'
import { t } from '@/i18n'
import { useClient } from '@/state/session'
import { confirm, toast, toastError } from '@/state/ui'

interface WorkersData {
  workers: WorkerInfo[]
  tokens: WorkerTokenInfo[]
}

export default function Workers() {
  const client = useClient()
  const { data, error, loading, reload } = useAsync<WorkersData>(
    async (signal) => {
      const [wRes, tRes] = await Promise.all([client.workers(signal), client.workerTokens(signal)])
      return { workers: wRes.workers ?? [], tokens: tRes.tokens ?? [] }
    },
    [client],
    { interval: 5000 },
  )
  useScreenActions({ refresh: () => reload() })

  const [mintOpen, setMintOpen] = useState(false)
  const [name, setName] = useState('')
  const [labelsRaw, setLabelsRaw] = useState('')
  const [minting, setMinting] = useState(false)
  const [minted, setMinted] = useState<{ token: string; labels: string[] } | null>(null)

  const off = error ? featureOff(error) : null
  const now = Date.now() / 1000

  function closeMint() {
    setMintOpen(false)
    setName('')
    setLabelsRaw('')
    setMinted(null)
  }

  async function submitMint() {
    const trimmed = name.trim()
    if (!trimmed) return
    const labels = labelsRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    setMinting(true)
    try {
      const res = await client.createWorkerToken(trimmed, labels)
      setMinted({ token: res.token, labels })
      toast(t('workers.tokenMinted'), 'success')
      reload()
    } catch (err) {
      toastError(err)
    } finally {
      setMinting(false)
    }
  }

  async function revoke(tok: WorkerTokenInfo) {
    const ok = await confirm({
      title: t('workers.revokeTitle'),
      message: t('workers.revokeConfirm', { name: tok.name }),
      confirmLabel: t('workers.revokeAction'),
      danger: true,
    })
    if (!ok) return
    try {
      await client.revokeWorkerToken(tok.id)
      toast(t('workers.tokenRevoked'), 'success')
      reload()
    } catch (err) {
      toastError(err)
    }
  }

  const serverURL = /^https?:\/\//i.test(client.displayURL) ? client.displayURL : 'https://<core-gateway-url>'
  const commandExample = minted
    ? [
        'sandclave worker',
        `-server ${serverURL}`,
        `-token ${minted.token}`,
        ...(minted.labels.length > 0 ? [`-labels ${minted.labels.join(',')}`] : []),
      ].join(' ')
    : ''

  return (
    <Page
      title={t('workers.title')}
      subtitle={t('workers.subtitle')}
      banner={
        data && error && !off ? (
          <Banner tone="warning">{t('workers.refreshFailed', { message: errorMessage(error) })}</Banner>
        ) : null
      }
      actions={
        <>
          <IconButton icon={RotateCw} label={t('common.refresh')} onClick={() => reload()} />
          {!off && data && (
            <Button variant="primary" size="sm" icon={Plus} onClick={() => setMintOpen(true)}>
              {t('workers.mintToken')}
            </Button>
          )}
        </>
      }
    >
      <AsyncView
        loading={loading}
        error={error}
        hasData={!!data}
        retry={() => reload()}
        loadingText={t('workers.loading')}
        offTitle={t('common.notEnabled')}
      >
        {data && (
          <div className="flex flex-col gap-3">
            <Section title={t('workers.poolTitle')} subtitle={t('workers.poolSubtitle')} flush>
              <Table
                rows={data.workers}
                rowKey={(w) => w.id}
                empty={t('workers.poolEmpty')}
                columns={[
                  {
                    key: 'status',
                    title: t('workers.colStatus'),
                    width: 110,
                    render: (w) => {
                      const online = w.last_seen > 0 && now - w.last_seen <= 45
                      return online ? (
                        <StatusChip tone="success" pulse>{t('workers.statusOnline')}</StatusChip>
                      ) : (
                        <StatusChip>{t('workers.statusStale')}</StatusChip>
                      )
                    },
                  },
                  {
                    key: 'name',
                    title: t('workers.colName'),
                    render: (w) => (
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="min-w-0 truncate font-semibold" title={w.name || undefined}>{orDash(w.name)}</span>
                        <span className="shrink-0 font-mono text-xs text-muted">{shortID(w.id)}</span>
                      </div>
                    ),
                  },
                  {
                    key: 'provider',
                    title: t('workers.colProvider'),
                    width: 120,
                    render: (w) => <Chip>{orDash(w.provider)}</Chip>,
                  },
                  {
                    key: 'labels',
                    title: t('workers.colLabels'),
                    render: (w) => (w.labels?.length ? <Chips items={w.labels} /> : <span className="text-muted">—</span>),
                  },
                  {
                    key: 'slots',
                    title: t('workers.colSlots'),
                    width: 110,
                    mono: true,
                    render: (w) => `${w.active_jobs} / ${w.concurrency}`,
                  },
                  {
                    key: 'seen',
                    title: t('workers.colLastSeen'),
                    width: 120,
                    render: (w) =>
                      w.last_seen <= 0
                        ? '—'
                        : now - w.last_seen <= 5
                          ? t('workers.seenNow')
                          : t('workers.seenAgo', { duration: humanDuration(now - w.last_seen) }),
                  },
                ]}
              />
            </Section>

            <Section title={t('workers.tokensTitle')} subtitle={t('workers.tokensSubtitle')} flush>
              <Table
                rows={data.tokens}
                rowKey={(tok) => tok.id}
                empty={t('workers.tokensEmpty')}
                columns={[
                  {
                    key: 'name',
                    title: t('workers.colTokenName'),
                    render: (tok) => (
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="min-w-0 truncate font-semibold" title={tok.name}>{tok.name}</span>
                        <span className="min-w-0 truncate font-mono text-xs text-muted" title={tok.id}>{tok.id}</span>
                      </div>
                    ),
                  },
                  {
                    key: 'labels',
                    title: t('workers.colLabels'),
                    render: (tok) => (tok.labels?.length ? <Chips items={tok.labels} /> : <span className="text-muted">—</span>),
                  },
                  {
                    key: 'state',
                    title: t('workers.colStatus'),
                    width: 110,
                    render: (tok) =>
                      tok.revoked_at > 0 ? (
                        <StatusChip tone="danger">{t('workers.tokenRevokedState')}</StatusChip>
                      ) : (
                        <StatusChip tone="success">{t('workers.tokenActiveState')}</StatusChip>
                      ),
                  },
                  {
                    key: 'actions',
                    title: '',
                    width: 60,
                    align: 'right',
                    render: (tok) =>
                      !tok.revoked_at ? (
                        <IconButton icon={Trash2} label={t('workers.revokeAction')} size="sm" onClick={() => revoke(tok)} />
                      ) : null,
                  },
                ]}
              />
            </Section>
          </div>
        )}
      </AsyncView>

      <Modal
        open={mintOpen}
        dismissable={!minted}
        onClose={closeMint}
        title={t('workers.mintTitle')}
        subtitle={t('workers.mintSubtitle')}
        footer={
          minted ? (
            <Button variant="primary" onClick={closeMint}>
              {t('common.done')}
            </Button>
          ) : (
            <>
              <Button onClick={closeMint}>{t('common.cancel')}</Button>
              <Button variant="primary" loading={minting} disabled={!name.trim()} onClick={submitMint}>
                {t('workers.mintSubmit')}
              </Button>
            </>
          )
        }
      >
        {minted ? (
          <div className="flex flex-col gap-3">
            <Banner tone="accent">{t('workers.mintOnceNotice')}</Banner>
            <Field label={t('workers.tokenLabel')}>
              <div className="flex items-center gap-2">
                <Input readOnly mono value={minted.token} />
                <CopyButton text={minted.token} />
              </div>
            </Field>
            <Field label={t('workers.cliCommand')}>
              <div className="flex items-center gap-2">
                <Input readOnly mono value={commandExample} />
                <CopyButton text={commandExample} />
              </div>
            </Field>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <Field label={t('workers.tokenNameLabel')}>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('workers.tokenNamePlaceholder')} />
            </Field>
            <Field label={t('workers.tokenLabelsLabel')} hint={t('workers.tokenLabelsHint')}>
              <Input value={labelsRaw} onChange={(e) => setLabelsRaw(e.target.value)} placeholder={t('workers.tokenLabelsPlaceholder')} />
            </Field>
          </div>
        )}
      </Modal>
    </Page>
  )
}
