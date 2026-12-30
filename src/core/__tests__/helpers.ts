import { createSession, finishSession, setArrowAt } from '../scoring'
import type { Arrow, Session, SessionConfig } from '../types'

export function makeConfig(overrides: Partial<SessionConfig> = {}): SessionConfig {
  return {
    name: '测试训练',
    bowType: 'recurve',
    distanceM: 70,
    faceId: 'wa122',
    arrowsPerEnd: 3,
    endsCount: 2,
    ...overrides,
  }
}

export function fillSession(
  session: Session,
  keys: (string | Arrow | null)[],
  now: Date = new Date('2026-12-27T09:00:00.000Z'),
): Session {
  let next = session
  let cursor = 0
  for (let endIndex = 0; endIndex < session.config.endsCount; endIndex += 1) {
    for (let arrowIndex = 0; arrowIndex < session.config.arrowsPerEnd; arrowIndex += 1) {
      const key = keys[cursor]
      cursor += 1
      if (key === null || key === undefined) continue
      let arrow: Arrow
      if (typeof key === 'string') {
        if (key === 'X') arrow = { value: 10, isX: true }
        else if (key === 'M') arrow = { value: 0, isX: false }
        else arrow = { value: Number(key), isX: false }
      } else {
        arrow = key
      }
      next = setArrowAt(next, endIndex, arrowIndex, arrow, now)
    }
  }
  return next
}

export function makeFinishedSession(
  id: string,
  config: Partial<SessionConfig>,
  keys: (string | Arrow | null)[],
  startIso: string,
  endIso: string,
): Session {
  const session = createSession(makeConfig(config), startIso, id)
  const filled = fillSession(session, keys, new Date(endIso))
  return finishSession(filled, endIso)
}
