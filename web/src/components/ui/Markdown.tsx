// Renders bundled Markdown (the documentation and the builder's inline guide).
// The content is compiled into the app, never fetched or user-supplied, so the
// HTML marked produces is trusted. Links are intercepted: a link to another
// guide navigates inside the viewer, an anchor scrolls, and anything external
// opens in a new tab.
import { useMemo, useRef } from 'react'
import { Marked, Renderer } from 'marked'
import { assetFor, headingID, slugFor } from '@/docs/library'
import { t, useLang } from '@/i18n'
import { inDesktopShell, openExternalURL } from '@/lib/desktop'
import { copyText } from '@/lib/format'
import { toast } from '@/state/ui'
import { cx } from './index'

function escapeHTML(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const words = (list: string) => new Set(list.split(' '))

const KEYWORDS: Record<string, Set<string>> = {
  typescript: words(
    'as async await break case catch class const continue debugger default delete do else enum export extends false finally for from function if implements import in instanceof interface let new null of package private protected public readonly return static super switch this throw true try type typeof var void while with yield',
  ),
  yaml: words('true false null yes no on off'),
  bash: words('if then else fi for do done export echo curl cd make go git sandclave'),
  json: words('true false null'),
}

/**
 * A small highlighter for the fenced blocks the guides use (ts/js, yaml, bash,
 * json). It marks comments, strings, numbers and keywords; anything else is
 * left as plain text.
 */
export function highlightCode(code: string, lang: string): string {
  const l = lang
    .toLowerCase()
    .replace(/^(ts|typescript|js|javascript)$/, 'typescript')
    .replace(/^(sh|shell|console)$/, 'bash')
    .replace(/^yml$/, 'yaml')
  const kw = KEYWORDS[l]
  if (!kw) return escapeHTML(code)
  const comment = l === 'typescript' ? /\/\*[\s\S]*?\*\/|\/\/[^\n]*/y : l === 'json' ? null : /#[^\n]*/y
  const string = l === 'typescript' ? /`(?:[^`\\]|\\.)*`|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/y : /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/y
  const number = /\b\d+(?:\.\d+)?\b/y
  const word = /[A-Za-z_][A-Za-z0-9_]*/y
  let out = ''
  let i = 0
  const span = (color: string, text: string, italic = false) =>
    `<span style="color:var(${color})${italic ? ';font-style:italic' : ''}">${escapeHTML(text)}</span>`
  const at = (re: RegExp) => {
    re.lastIndex = i
    return re.exec(code)
  }
  while (i < code.length) {
    let m: RegExpExecArray | null
    // A '#' only starts a comment at line start or after whitespace.
    const commentOK = comment && (l === 'typescript' || i === 0 || /\s/.test(code[i - 1]))
    if (commentOK && (m = at(comment!))) {
      out += span('--af-faint', m[0], true)
    } else if ((m = at(string))) {
      out += span('--af-success', m[0])
    } else if ((m = at(number))) {
      out += span('--af-warning', m[0])
    } else if ((m = at(word))) {
      if (kw.has(m[0])) out += span('--af-accent2', m[0])
      else if (l === 'yaml' && /^\s*:/.test(code.slice(i + m[0].length))) out += span('--af-accent', m[0])
      else out += escapeHTML(m[0])
    } else {
      out += escapeHTML(code[i])
      i++
      continue
    }
    i += m![0].length
  }
  return out
}

/** Whether a link leads somewhere this viewer can take the reader. */
function resolvable(href: string): boolean {
  return href.startsWith('#') || slugFor(href) !== undefined || assetFor(href) !== undefined || /^(https?:)?\/\//.test(href) || href.startsWith('mailto:')
}

// The ids for the headings of the page being parsed, in order, when it is a
// translation (docHeadingIDs): each heading takes the English heading's id in
// the same position, so the guides' #links work in every language. Parsing is
// synchronous, so this is set around one parse call only.
let headingIDs: string[] | undefined
let headingIndex = 0

function renderer(): Marked {
  const md = new Marked({ gfm: true, breaks: false })
  md.use({
    renderer: {
      // A relative link to a file that is not bundled reads as plain text, as
      // in the desktop viewer, instead of a link that does nothing.
      link({ href, tokens }) {
        return resolvable(href) ? false : this.parser.parseInline(tokens)
      },
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens)
        const text = html.replace(/<[^>]+>/g, '')
        const own = headingID(text.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'"))
        const id = (headingIDs && headingIDs[headingIndex++]) || own
        return `<h${depth} id="${escapeHTML(id)}">${html}</h${depth}>\n`
      },
      table(token) {
        return `<div class="doc-table">${Renderer.prototype.table.call(this, token)}</div>`
      },
      code({ text, lang }) {
        const language = (lang ?? '').trim().split(/\s+/)[0]
        const label = ({ ts: 'TypeScript', js: 'JavaScript', sh: 'Shell', bash: 'Shell', yaml: 'YAML', json: 'JSON' } as Record<string, string>)[language] ?? language
        return `<pre data-lang="${escapeHTML(language)}"><span data-code-bar data-label="${escapeHTML(label)}"><button type="button" data-copy>${escapeHTML(t('editor.copyCode'))}</button></span><code>${highlightCode(text, language)}</code></pre>\n`
      },
    },
  })
  return md
}

const marked = renderer()

export function Markdown({
  source,
  compact,
  onNavigate,
  onSection,
  onAsset,
  headingIds,
  className,
}: {
  source: string
  /** Tighter type scale for side panels. */
  compact?: boolean
  /** Called for links to another bundled guide (slug, optional #anchor). */
  onNavigate?: (slug: string, anchor?: string) => void
  /** Let a guide viewer keep its section picker and URL in sync with local links. */
  onSection?: (anchor: string) => void
  /** Ids for the headings in order, for a translated guide (docHeadingIDs). */
  headingIds?: string[]
  /** Called for links to a bundled contract file (openapi/users.yaml, ...). */
  onAsset?: (path: string) => void
  className?: string
}) {
  const lang = useLang()
  const html = useMemo(() => {
    headingIDs = headingIds
    headingIndex = 0
    try {
      return marked.parse(source, { async: false }) as string
    } finally {
      headingIDs = undefined
    }
  }, [source, headingIds, lang])
  const root = useRef<HTMLDivElement>(null)
  return (
    <div
      ref={root}
      className={cx('prose-af', compact && 'compact', className)}
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(e) => {
        const target = e.target as HTMLElement
        if (target.closest('[data-copy]')) {
          const code = target.closest('pre')?.querySelector('code')?.textContent ?? ''
          void copyText(code).then(ok => {
            if (ok) toast(t('editor.codeCopied'), 'success')
            else toast(t('common.copyFailed'), 'danger')
          })
          return
        }
        const a = target.closest('a')
        if (!a) return
        const href = a.getAttribute('href') ?? ''
        if (href.startsWith('#')) {
          e.preventDefault()
          let targetId = href.slice(1)
          try {
            targetId = decodeURIComponent(targetId)
          } catch {
            /* malformed escape: match raw fragment */
          }
          if (onSection) {
            onSection(targetId)
            return
          }
          root.current?.querySelector(`[id="${CSS.escape(targetId)}"]`)?.scrollIntoView({
            behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
            block: 'start',
          })
          return
        }
        const slug = slugFor(href)
        if (slug) {
          e.preventDefault()
          const hash = href.indexOf('#')
          let frag: string | undefined
          if (hash >= 0) {
            frag = href.slice(hash + 1)
            try {
              frag = decodeURIComponent(frag)
            } catch {
              /* malformed escape */
            }
          }
          onNavigate?.(slug, frag)
          return
        }
        const asset = assetFor(href)
        if (asset) {
          e.preventDefault()
          onAsset?.(asset.path)
          return
        }
        if (/^(https?:)?\/\//.test(href) || href.startsWith('mailto:')) {
          e.preventDefault()
          void inDesktopShell().then((yes) => {
            if (yes && /^https?:\/\//i.test(href)) {
              void openExternalURL(href).catch(() => window.open(href, '_blank', 'noopener,noreferrer'))
            } else {
              window.open(href, '_blank', 'noopener,noreferrer')
            }
          })
          return
        }
        // A relative link to something that is not bundled goes nowhere useful.
        e.preventDefault()
      }}
    />
  )
}
