import clsx, { type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// The theme's own radius, shadow and type-scale names, so a caller's override
// of them merges like any built-in utility.
const merge = extendTailwindMerge({
  extend: { theme: { radius: ['card', 'ctl'], shadow: ['float'], text: ['md'] } },
})

/**
 * Joins class names; when two utilities set the same property the later one
 * wins, so a caller's className reliably overrides a component's default.
 */
export function cx(...v: ClassValue[]): string {
  return merge(clsx(v))
}

export const CONTROL =
  'h-[1.875rem] w-full rounded-ctl border border-line bg-bg px-2.5 text-base text-text placeholder:text-faint transition-colors duration-100 ' +
  'hover:border-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 disabled:opacity-55 disabled:hover:border-line'
