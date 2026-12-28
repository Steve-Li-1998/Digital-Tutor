import { Fragment, type ReactNode } from 'react'

/**
 * A translated sentence with elements standing at its `{name}` places: an input or a piece of code keeps
 * its place in the sentence wherever the language puts it.
 */
export function withParts(text: string, parts: Record<string, ReactNode>): ReactNode[] {
  return text.split(/\{(\w+)\}/).map((piece, i) => (i % 2 ? <Fragment key={i}>{parts[piece]}</Fragment> : piece))
}
