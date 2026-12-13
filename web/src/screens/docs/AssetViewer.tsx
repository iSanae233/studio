// A bundled contract file (the OpenAPI document, the TypeScript type definitions)
// shown read-only, to search, jump to symbols, copy, or save.
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import { Download, Search, WrapText, X } from 'lucide-react'
import { EditorView } from '@codemirror/view'
import { openSearchPanel } from '@codemirror/search'
import { assetSymbols, readAsset, type DocAsset } from '@/docs/library'
import { Button, Chip, CopyButton, EmptyState, IconButton, Select } from '@/components/ui'
import { CodeEditor } from '@/components/ui/CodeEditor'
import { downloadText } from '@/lib/format'
import { t } from '@/i18n'
import { toast } from '@/state/ui'

const MIME: Record<DocAsset['language'], string> = {
  yaml: 'application/yaml',
  json: 'application/json',
  typescript: 'text/plain',
  javascript: 'text/plain',
  text: 'text/plain',
}

export function AssetViewer({
  asset,
  path,
  line,
  findRef,
  onClose,
}: {
  asset: DocAsset | undefined
  path: string
  line?: number
  findRef?: MutableRefObject<(() => void) | null>
  onClose: () => void
}) {
  const text = asset ? readAsset(asset.path) : undefined
  const name = path.slice(path.lastIndexOf('/') + 1)
  const viewRef = useRef<EditorView | null>(null)
  const [wrap, setWrap] = useState(false)
  const [selectedSymbol, setSelectedSymbol] = useState('')
  const symbols = useMemo(() => (asset && text !== undefined ? assetSymbols(asset, text) : []), [asset, text])

  const jumpToLine = (targetLine: number) => {
    const view = viewRef.current
    if (!view || !Number.isFinite(targetLine) || targetLine < 1) return
    const clamped = Math.min(Math.max(1, Math.floor(targetLine)), view.state.doc.lines)
    const info = view.state.doc.line(clamped)
    view.dispatch({
      selection: { anchor: info.from },
      effects: EditorView.scrollIntoView(info.from, { y: 'start', yMargin: 24 }),
    })
  }

  const openFind = () => {
    const view = viewRef.current
    if (!view) return
    openSearchPanel(view)
    requestAnimationFrame(() => {
      const input = view.dom.querySelector<HTMLInputElement>('.cm-search input[name="search"]')
      input?.focus()
      input?.select()
    })
  }

  useEffect(() => {
    if (!findRef) return
    findRef.current = openFind
    return () => {
      findRef.current = null
    }
  }, [findRef])

  useEffect(() => {
    setSelectedSymbol('')
  }, [path])

  useEffect(() => {
    if (line && line > 0) jumpToLine(line)
  }, [line, text])

  if (!asset || text === undefined) {
    return <EmptyState title={t('docs.couldNotRead', { path })} guidance={t('docs.assetNotBundled')} actionLabel={t('docs.backToPage')} onAction={onClose} />
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 px-5 pb-4 pt-3">
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <h2 className="min-w-0 truncate text-lg font-semibold leading-tight">{t(asset.titleKey)}</h2>
        <Chip>{asset.path}</Chip>
        <span className="font-mono text-xs text-faint">{t('docs.assetLines', { n: text.split('\n').length })}</span>
        <span className="flex-1" />
        {symbols.length > 0 && (
          <Select
            value={selectedSymbol}
            onChange={(val) => {
              setSelectedSymbol(val)
              if (val) jumpToLine(Number(val))
            }}
            placeholder={t('docs.jumpToSymbol')}
            options={symbols.map((s) => ({ value: String(s.line), label: s.label }))}
            mono
            className="w-[13rem] max-w-full"
            aria-label={t('docs.jumpToSymbol')}
          />
        )}
        <Button
          size="sm"
          variant="ghost"
          icon={Search}
          onClick={openFind}
        >
          {t('docs.find')}
        </Button>
        <Button size="sm" variant={wrap ? 'default' : 'ghost'} icon={WrapText} aria-pressed={wrap} onClick={() => setWrap((w) => !w)}>
          {t('docs.wrap')}
        </Button>
        <CopyButton text={text} what={name} size="md" />
        <Button
          icon={Download}
          onClick={() => {
            void downloadText(name, text, MIME[asset.language]).then(
              (saved) => saved && toast(t('docs.downloaded', { name: saved }), 'success'),
            )
          }}
        >
          {t('docs.download')}
        </Button>
        <IconButton icon={X} label={t('docs.closeEsc')} onClick={onClose} />
      </div>
      <CodeEditor
        value={text}
        language={asset.language}
        readOnly
        lineWrapping={wrap}
        status
        onReady={(v) => {
          viewRef.current = v
          if (line && line > 0) jumpToLine(line)
        }}
        className="min-h-0 flex-1"
      />
    </div>
  )
}
