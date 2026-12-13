import { resolve } from 'node:path'
import type { Effort } from '../shared/types'

/** What one window works with: a profile, and the model and effort picked for it in that window. */
export interface Choice {
  profileId: string
  model: string
  effort: Effort
  effortEnabled: boolean
}

type Chosen = { id: string; model: string; effort: Effort; effortEnabled: boolean }

/** The choice a profile stands for as it is saved. */
export function choiceOf(profile: Chosen): Choice {
  return { profileId: profile.id, model: profile.model, effort: profile.effort, effortEnabled: profile.effortEnabled }
}

/** A profile with a window's model and effort in place of the saved ones. Another profile is left as it is. */
export function applyChoice<P extends Chosen>(profile: P, choice: Choice): P {
  if (profile.id !== choice.profileId) return profile
  return { ...profile, model: choice.model, effort: choice.effort, effortEnabled: choice.effortEnabled }
}

/**
 * A PDF's path in a form two spellings of the same file share, so one file is never open in two windows:
 * absolute, and without regard to case where the file system has none (Windows, macOS).
 */
export function pdfKey(path: string, platform: NodeJS.Platform = process.platform): string {
  const full = resolve(path)
  return platform === 'linux' ? full : full.toLowerCase()
}

/** The PDF named on a command line, if there is one. `exists` tells whether a path is a file that is there. */
export function pdfArgument(argv: string[], exists: (path: string) => boolean, cwd?: string): string | null {
  const arg = argv.slice(1).find((a) => /\.pdf$/i.test(a) && exists(cwd ? resolve(cwd, a) : a))
  return arg ? (cwd ? resolve(cwd, arg) : resolve(arg)) : null
}
