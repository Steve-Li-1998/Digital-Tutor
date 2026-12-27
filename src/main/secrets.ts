import type { SecretStore } from './settings'

/** One place in the operating system's credential store. */
export interface Slot {
  /** Null: nothing is kept there. */
  get(): string | null
  set(value: string): void
  delete(): void
}

/**
 * The most characters one place takes. Windows keeps 2560 bytes for a credential, and what is kept there is
 * written two bytes a character.
 */
export const SLOT_LIMIT = 1000

/** What stands in a place whose secret is kept in further ones, ahead of how many they are. No key begins like this. */
const MARK = '\u0001parts:'

/**
 * A secret store over the places `slot` gives. A secret that fits one place is kept there as it is, which is
 * how every key is kept. A longer one (the tokens of a sign-in) is cut into pieces kept at places of their
 * own, named after its place and numbered.
 */
export function slotted(slot: (name: string) => Slot, limit = SLOT_LIMIT): SecretStore {
  const pieces = (name: string): number => {
    const head = slot(name).get()
    const count = head?.startsWith(MARK) ? Number(head.slice(MARK.length)) : 0
    return Number.isInteger(count) && count > 0 ? count : 0
  }
  const piece = (name: string, index: number): Slot => slot(`${name}:${index}`)
  return {
    get(name) {
      const head = slot(name).get()
      if (!head?.startsWith(MARK)) return head
      const parts: string[] = []
      for (let i = 0; i < pieces(name); i++) {
        const part = piece(name, i).get()
        // One of them is gone: what is left is no secret.
        if (part === null) return null
        parts.push(part)
      }
      return parts.length ? parts.join('') : null
    },
    set(name, value) {
      const before = pieces(name)
      const parts = value.length > limit ? (value.match(new RegExp(`[^]{1,${limit}}`, 'g')) ?? []) : []
      parts.forEach((part, i) => piece(name, i).set(part))
      slot(name).set(parts.length ? MARK + parts.length : value)
      for (let i = parts.length; i < before; i++) piece(name, i).delete()
    },
    delete(name) {
      for (let i = 0, count = pieces(name); i < count; i++) piece(name, i).delete()
      slot(name).delete()
    },
  }
}
