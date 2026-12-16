import { EditorState } from '@codemirror/state'
import { afterEach, describe, expect, it } from 'vitest'
import { lookup } from './api'
import { entryCard, scriptSources, scriptSupport } from './codemirror'
import { stripSnippet } from './service'

interface FakeNode {
  tagName: string
  className: string
  textContent: string
  title?: string
  children: FakeNode[]
  append(...items: Array<FakeNode | string>): void
  setAttribute(): void
}

function makeFakeDoc() {
  const mk = (tag: string): FakeNode => {
    const node: FakeNode = {
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      children: [],
      append(...items) {
        for (const it of items) {
          if (typeof it === 'string') node.textContent += it
          else {
            node.children.push(it)
            node.textContent += it.textContent
          }
        }
      },
      setAttribute() {},
    }
    return node
  }
  const orig = globalThis.document
  ;(globalThis as unknown as { document: { createElement: (t: string) => FakeNode } }).document = {
    createElement: (t: string) => mk(t),
  }
  return () => {
    ;(globalThis as unknown as { document: unknown }).document = orig
  }
}

describe('codemirror script support', () => {
  let restore: (() => void) | undefined
  afterEach(() => {
    restore?.()
    restore = undefined
  })

  it('uses snippet tab stops for completions with placeholders and preserves plain ghost text', () => {
    const sources = scriptSources({ preludeVersion: 2, capabilities: null, requireLoop: false })
    const doc = '// af-prelude-version: 2\nfunction loop() {\n  session.sen\n}\n'
    const pos = doc.indexOf('session.sen') + 'session.sen'.length
    const state = EditorState.create({ doc, selection: { anchor: pos } })

    const res = sources.completions({ state, pos, explicit: true } as never)
    expect(res).not.toBeNull()
    const sendOpt = res!.options.find((o) => o.label === 'send')
    expect(sendOpt).toBeDefined()
    expect(typeof sendOpt!.apply).toBe('function')
    expect(stripSnippet(lookup('session.send')?.insert ?? '')).toBe('send(text)')
    expect(stripSnippet(lookup('session.send')?.insert ?? '')).not.toContain('${1:')

    const ext = scriptSupport({
      preludeVersion: 2,
      capabilities: null,
      semanticProvider: { diagnostics: () => [] },
    })
    expect(Array.isArray(ext)).toBe(true)
  })

  it('renders overloads and structured effect metadata in entryCard', () => {
    restore = makeFakeDoc()
    const osDate = lookup('os.date')!
    const dateCard = entryCard(osDate) as unknown as FakeNode
    const readAll = (n: FakeNode): string => n.textContent + ' ' + n.children.map(readAll).join(' ')
    const dateText = readAll(dateCard)
    expect(dateText).toContain('os.date(): OSDateFields')
    expect(dateText).toContain('os.date(format: string, ts?: number): string')

    const shellRun = lookup('shell.run')!
    const shellCard = entryCard(shellRun) as unknown as FakeNode
    const shellText = readAll(shellCard)
    expect(shellText).toContain('shell.exec')
    expect(shellText).toContain('opts.timeout in seconds')
    expect(shellText).toContain('context: loop')
  })

  it('completes onText through the named standard loops import', () => {
    const doc = '// af-prelude-version: 2\nimport { loops as behavior } from "sandclave:loops/v1"\nbehavior.onT'
    const source = scriptSources({ preludeVersion: 2, capabilities: null, requireLoop: false })
    expect(source.completions({ state: EditorState.create({ doc }), pos: doc.length, explicit: true } as never)
      ?.options.map((item) => item.label)).toContain('onText')
  })
})
