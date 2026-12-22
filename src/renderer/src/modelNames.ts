import { useEffect, useSyncExternalStore } from 'react'

// The names models go by, beside their ids: "Claude Opus 5.5" for claude-opus-5-5. A reply records the id
// alone. The name is looked up when the reply is shown, in the list its profile's endpoint gives, so it is
// there only while that endpoint can be asked and lists the model.

type Profile = { id: string; name: string }
/** For each profile asked, by its id: the names of the models its endpoint lists, by their ids. */
export type NameLists = ReadonlyMap<string, ReadonlyMap<string, string>>

/**
 * The name of a model a reply was written by, or null when none is known and the id is all there is to show.
 * Looked for only in the list of the profile the reply names: what another profile calls a model of that id
 * says nothing about this one. A profile that is gone or renamed, or gives its models no names, leaves the id.
 */
export function displayName(lists: NameLists, profiles: readonly Profile[], profile: string | undefined, model: string): string | null {
  const own = profiles.find((p) => p.name === profile)
  const name = own && lists.get(own.id)?.get(model)
  // An API without names of its own gives the id again.
  return name && name !== model ? name : null
}

let profiles: Profile[] = []
const lists = new Map<string, ReadonlyMap<string, string>>()
/** The profiles whose list was asked for, so that each is asked once. */
const asked = new Set<string>()
/** What each profile's list depends on, as it was when the list was asked for. */
const signatures = new Map<string, string>()
const listeners = new Set<() => void>()
let version = 0

const changed = (): void => {
  version++
  for (const listener of listeners) listener()
}

/**
 * Tells this module the profiles there are. A profile whose endpoint or key changed is asked again the next
 * time one of its replies is shown.
 */
export function knowProfiles(next: ReadonlyArray<Profile & { apiType: string; urlMode: string; url: string; hasKey: boolean }>): void {
  profiles = next.map(({ id, name }) => ({ id, name }))
  for (const p of next) {
    const signature = [p.apiType, p.urlMode, p.url, p.hasKey].join('\n')
    if (signatures.get(p.id) !== signature) asked.delete(p.id)
    signatures.set(p.id, signature)
  }
  changed()
}

function ask(profileId: string): void {
  if (asked.has(profileId)) return
  asked.add(profileId)
  void window.tutor.listModels(profileId).then((result) => {
    // No list: the ids are shown, as they were before.
    if (!result.ok) return
    lists.set(profileId, new Map(result.value.map((m) => [m.id, m.name])))
    changed()
  })
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The name of the model a reply was written by, once it is known; null until then and when there is none. */
export function useModelName(profile: string | undefined, model: string | undefined): string | null {
  const seen = useSyncExternalStore(subscribe, () => version)
  const own = profiles.find((p) => p.name === profile)?.id
  useEffect(() => {
    if (own && model) ask(own)
  }, [own, model, seen])
  return model ? displayName(lists, profiles, profile, model) : null
}
