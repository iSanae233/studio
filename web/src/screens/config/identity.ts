import { isMap, isScalar, parseDocument } from 'yaml'

export const identityModes = ['off', 'private', 'invite', 'open'] as const
export type IdentityMode = typeof identityModes[number]

// Edit scalar ranges in the original source. Re-serializing unrelated YAML
// could change comments, block strings, numeric IDs or credential references.
function setField(source: string, path: string[], value: string | boolean): string {
  const doc = parseDocument(source)
  if (doc.errors.length) throw new Error('invalid YAML')
  let node: unknown = doc.contents
  for (const [i, key] of path.entries()) {
    if (!isMap(node) || !node.range || node.anchor || node.has('<<')) throw new Error('indirect settings')
    const child: unknown = node.get(key, true)
    if (!child) {
      if (value === false) return source // off by default
      let field = String(value)
      for (const name of path.slice(i + 1).reverse()) field = '{ ' + name + ': ' + field + ' }'
      field = key + ': ' + field
      const start = node.range[0]
      if (node.flow) {
        if (source[start] !== '{') throw new Error('expected flow mapping')
        return source.slice(0, start + 1) + field + (node.items.length ? ', ' : '') + source.slice(start + 1)
      }
      const indent = source.slice(source.lastIndexOf('\n', start - 1) + 1, start)
      if (indent.trim()) throw new Error('ambiguous indentation')
      return source.slice(0, start) + field + '\n' + indent + source.slice(start)
    }
    if (i === path.length - 1) {
      if (!isScalar(child) || !child.range || child.anchor || child.tag ||
          !(typeof value === 'boolean' ? typeof child.value === 'boolean' : ['open', 'invite'].includes(String(child.value)))) {
        throw new Error('indirect setting')
      }
      if (child.value === value) return source
      return source.slice(0, child.range[0]) + value + source.slice(child.range[1])
    }
    if (!isMap(child)) throw new Error('expected settings map')
    node = child
  }
  return source
}

export function stageIdentity(source: string, mode: IdentityMode): string {
  if (!identityModes.includes(mode)) throw new Error('invalid mode')
  const api = mode === 'invite' || mode === 'open'
  let next = setField(source, ['runtime', 'identity', 'enabled'], mode !== 'off')
  next = setField(next, ['runtime', 'users', 'enabled'], api)
  if (api) next = setField(next, ['runtime', 'users', 'registration'], mode)
  if (parseDocument(next).errors.length) throw new Error('invalid settings')
  return next
}
