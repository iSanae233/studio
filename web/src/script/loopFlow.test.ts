import { describe, expect, it } from 'vitest'
import { extractLoopFlow } from './loopFlow'

describe('extractLoopFlow', () => {
  it('shows a local command bypassing the model and both replies returning to onText', () => {
    const src = `import { loops as L } from "sandclave:loops/v1";
function loop() {
  L.onText(msg => {
    if (msg.text === "/help") return "Welcome";
    return L.turn(msg.text);
  });
}`
    const { nodes, edges } = extractLoopFlow({ 'loop.ts': src }, 'loop.ts')
    const [inbox, branch, model, reply] = nodes
    expect(inbox.label).toBe('loops.onText()')
    expect(branch.label).toContain('/help')
    expect(model.op).toBe('llm.chat')
    expect(reply.op).toBe('session.send')
    expect(edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: branch.id, to: reply.id, kind: 'true' }),
      expect.objectContaining({ from: branch.id, to: model.id, kind: 'false' }),
      expect.objectContaining({ from: model.id, to: reply.id }),
      expect.objectContaining({ from: reply.id, to: inbox.id, kind: 'loop' }),
    ]))
  })

  it('extracts decision branches, switch cases, inner tool loop, try/catch, and continue back-edges', () => {
    const src = `// af-prelude-version: 2
function loop() {
  while (true) {
    const m = session.inbox();
    if (!m) continue;
    const x = 1 + 2;
    if (x > 1) {
      const y = x + 3;
    }
    if (m.kind === 'cmd') {
      switch (m.text) {
        case '/reset':
          session.state.delete('hist');
          continue;
        default:
          session.send('unknown');
      }
    } else if (m.text.startsWith('!')) {
      session.skip();
      continue;
    }
    try {
      for (let i = 0; i < 4; i++) {
        const res = llm.chat({ messages: [] });
        if (!res.tool_calls?.length) {
          session.send(res.content);
          break;
        }
        tools.run(res.tool_calls[0].name, {});
      }
    } catch (err) {
      log.error(String(err));
      session.send('err');
    }
  }
}
`
    const cfg = extractLoopFlow({ 'loop.ts': src }, 'loop.ts')
    expect(cfg.entryFile).toBe('loop.ts')
    expect(cfg.entryName).toBe('loop')

    // Outer while(true) is transparent; session.inbox() is the entry node.
    const inbox = cfg.nodes.find((n) => n.op === 'session.inbox')
    expect(inbox?.kind).toBe('entry')
    expect(cfg.nodes.some((n) => n.label.startsWith('while (true)'))).toBe(false)

    // Trivial pure `if (x > 1)` is pruned.
    expect(cfg.nodes.some((n) => n.label.includes('x > 1'))).toBe(false)

    // Decisions exist for !m, m.kind === 'cmd', switch (m.text), m.text.startsWith('!'), for (...), !res.tool_calls?.length.
    const decisions = cfg.nodes.filter((n) => n.kind === 'decision')
    expect(decisions.some((d) => d.label.includes('!m'))).toBe(true)
    expect(decisions.some((d) => d.label.includes("m.kind === 'cmd'"))).toBe(true)
    expect(decisions.some((d) => d.label.includes('switch (m.text)'))).toBe(true)
    expect(decisions.some((d) => d.label.includes('for (let i = 0; i < 4; i++)'))).toBe(true)
    expect(decisions.some((d) => d.label.includes('!res.tool_calls?.length'))).toBe(true)

    // Case edge and catch node exist.
    expect(cfg.edges.some((e) => e.kind === 'case' && e.label === "'/reset'")).toBe(true)
    const catchNode = cfg.nodes.find((n) => n.kind === 'catch')
    expect(catchNode?.label).toBe('catch (err)')
    expect(cfg.edges.some((e) => e.kind === 'catch' && e.to === catchNode?.id)).toBe(true)

    // Continue edges loop back to session.inbox().
    const loopBacks = cfg.edges.filter((e) => e.kind === 'loop' && e.to === inbox?.id)
    expect(loopBacks.length).toBeGreaterThanOrEqual(2)
  })

  it('supports top-level while (true) loops without a function loop() wrapper', () => {
    const src = `// af-prelude-version: 2
while (true) {
  const m = session.inbox();
  if (!m.text) {
    session.skip();
    continue;
  }
  const r = llm.chat({ messages: [{ role: 'user', content: m.text }] });
  session.send(r.text || '');
}
`
    const cfg = extractLoopFlow({ 'main.ts': src }, 'main.ts')
    expect(cfg.entryName).toBe('main.ts')
    expect(cfg.nodes.some((n) => n.op === 'session.inbox')).toBe(true)
    expect(cfg.nodes.some((n) => n.op === 'llm.chat')).toBe(true)
    expect(cfg.nodes.some((n) => n.op === 'session.send')).toBe(true)
    expect(cfg.nodes.some((n) => n.op === 'session.skip')).toBe(true)
  })

  it('summarizes cross-file effectful helpers and expands them 1 level deep on demand', () => {
    const files = {
      '20_pure.ts': `
export function normalizeText(s: string): string {
  return s.trim().toLowerCase();
}
`,
      '25_gates.ts': `
function runGates(m: { text: string }): boolean {
  if (m.text.startsWith('/')) return false;
  const res = store.get('gates', m.text);
  return !res;
}
`,
      '90_loop.ts': `// af-prelude-version: 2
function loop() {
  while (true) {
    const m = session.inbox();
    const clean = normalizeText(m.text);
    if (runGates(m)) {
      session.skip();
      continue;
    }
    const r = llm.chat({ messages: [{ role: 'user', content: clean }] });
    session.send(r.text || '');
  }
}
`,
    }

    // Pure helper normalizeText is ignored; runGates is attached to decision node.
    const collapsed = extractLoopFlow(files, '90_loop.ts')
    expect(collapsed.nodes.some((n) => n.label.includes('normalizeText'))).toBe(false)
    const gateDec = collapsed.nodes.find((n) => n.helperName === 'runGates')
    expect(gateDec?.kind).toBe('decision')
    expect(gateDec?.helperFile).toBe('25_gates.ts')
    expect(gateDec?.ops).toContain('store.get')

    // Standalone helper call + expansion.
    const filesCall = {
      ...files,
      '90_loop.ts': `// af-prelude-version: 2
function loop() {
  while (true) {
    const m = session.inbox();
    runGates(m);
    const r = llm.chat({ messages: [{ role: 'user', content: m.text }] });
    session.send(r.text || '');
  }
}
`,
    }
    const compact = extractLoopFlow(filesCall, '90_loop.ts')
    const helperNode = compact.nodes.find((n) => n.kind === 'helper' && n.helperName === 'runGates')
    expect(helperNode?.expanded).toBe(false)
    expect(compact.nodes.some((n) => n.op === 'store.get')).toBe(false)

    const expanded = extractLoopFlow(filesCall, '90_loop.ts', { expandedHelpers: new Set(['runGates']) })
    const expHeader = expanded.nodes.find((n) => n.kind === 'helper' && n.helperName === 'runGates')
    expect(expHeader?.expanded).toBe(true)
    const storeNode = expanded.nodes.find((n) => n.op === 'store.get')
    expect(storeNode).toBeDefined()
    const llmNode = expanded.nodes.find((n) => n.op === 'llm.chat')
    expect(expanded.edges.some((e) => e.from === storeNode?.id && e.to === llmNode?.id)).toBe(true)
  })
})
