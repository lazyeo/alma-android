import { useEffect, useState } from 'react'
import type { AlmaApi } from '../relay'

type SkillNamesSource = Pick<AlmaApi, 'listSkillNames'>

interface DesktopSkillNames {
  names?: ReadonlySet<string>
  pending?: Promise<ReadonlySet<string>>
}

// Each connection's API owns its own answer (as workspace favicons do), so a
// skill on one desktop never turns text into a chip on another.
const desktops = new WeakMap<SkillNamesSource, DesktopSkillNames>()

function entryFor(api: SkillNamesSource) {
  let entry = desktops.get(api)
  if (!entry) {
    entry = {}
    desktops.set(api, entry)
  }
  return entry
}

/** The desktop's skill names if already fetched this session. */
export function peekSkillNames(
  api: SkillNamesSource,
): ReadonlySet<string> | undefined {
  return desktops.get(api)?.names
}

/**
 * The desktop's skill names, fetched at most once per session. A failure
 * (usually the relay dropping) is not remembered, so a later render asks again.
 */
export function getCachedSkillNames(
  api: SkillNamesSource,
): Promise<ReadonlySet<string>> {
  const entry = entryFor(api)
  if (entry.names) return Promise.resolve(entry.names)
  if (entry.pending) return entry.pending
  const request = api
    .listSkillNames()
    .then((names) => {
      entry.names = names
      return names
    })
    .finally(() => {
      entry.pending = undefined
    })
  entry.pending = request
  return request
}

/**
 * Skill names for rendering `<name>` chips; `undefined` until known. Nothing
 * is fetched unless `wanted`, i.e. the text has a bracketed candidate.
 */
export function useSkillNames(
  api: SkillNamesSource,
  wanted: boolean,
): ReadonlySet<string> | undefined {
  const [names, setNames] = useState(() => peekSkillNames(api))
  const known = peekSkillNames(api) ?? names
  useEffect(() => {
    if (!wanted || peekSkillNames(api)) return
    let active = true
    getCachedSkillNames(api).then(
      (fetched) => {
        if (active) setNames(fetched)
      },
      (error) => console.warn('Skill names unavailable', error),
    )
    return () => {
      active = false
    }
  }, [api, wanted])
  return wanted ? known : undefined
}
