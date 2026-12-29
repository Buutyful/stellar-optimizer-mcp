import type { TFunction } from 'i18next'
import { failureAdvice, failureTitle } from '../TeamOptimize/failureText'
import type { RunFailure } from '../TeamOptimize/runFailure'

/** The page's own words, in English */
const english = ((_key: string, text: string) => text) as TFunction

/** What stopped a run and what to do about it, in one text */
export function failureMessage(failure: RunFailure) {
  if (failure.type === 'settings') return failure.message
  return [
    `${failureTitle(failure, english)}.`,
    failureAdvice(failure, english),
    failure.type === 'broken' && failure.detail && `(${failure.detail})`,
  ]
    .filter(Boolean)
    .join(' ')
}

/** The minimums a run found no build for: of the members it searched, and of those it kept as they are */
export const unmetMinimums = (failure: RunFailure) =>
  failure.type === 'requirements'
    ? { ...failure.kept, ...failure.shortfalls }
    : undefined
