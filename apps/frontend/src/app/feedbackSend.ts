import type { ArtCharDatabase } from '@genshin-optimizer/gi/db'
import { currentRelease } from '@genshin-optimizer/gi/ui'
import { countUse } from '@genshin-optimizer/gi/usage'
import type { FeedbackCrash, pageView } from './feedbackContext'
import { dataSnapshot, feedbackContext } from './feedbackContext'
import { currentBuild } from './updateCheck'

/**
 * Where feedback goes: the stellar-feedback Worker (tools/feedback-worker), which keeps it where only
 * the site's owner can read it (tools/site/feedback-viewer.mjs), served at
 * stellaroptimizer.com/api/feedback. On a local page, the local Worker (`npx wrangler@4 dev` there).
 */
const FEEDBACK_URL = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(
  globalThis.location?.host ?? ''
)
  ? 'http://127.0.0.1:8787/feedback'
  : 'https://stellaroptimizer.com/api/feedback'

export type FeedbackKind = 'bug' | 'idea' | 'other'

export interface FeedbackPost {
  kind: FeedbackKind
  message: string
  contact?: string
  /** Screenshots, as data URLs made small on the page */
  images?: string[]
  /** With the page's details and a copy of the sender's data */
  details: boolean
  database: ArtCharDatabase
  pathname: string
  language?: string
  gender?: string
  /** What was open on the page before the feedback panel opened */
  view?: ReturnType<typeof pageView>
  crash?: FeedbackCrash
}

/** Sends a message (with its details when asked): how it went */
export async function sendFeedback(
  post: FeedbackPost
): Promise<'sent' | 'limited' | 'error'> {
  const { database, pathname, details } = post
  const [context, data] = details
    ? await Promise.all([
        feedbackContext(database, pathname, {
          language: post.language,
          gender: post.gender,
          view: post.view,
          crash: post.crash,
        }).catch((e) => ({
          contextError: String((e as Error)?.message ?? e),
        })),
        dataSnapshot(database).catch(() => undefined),
      ])
    : [undefined, undefined]
  try {
    const response = await fetch(FEEDBACK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: post.kind,
        message: post.message,
        contact: post.contact,
        page: pathname,
        version: currentRelease.version,
        build: currentBuild,
        site: globalThis.location?.host,
        images: post.images ?? [],
        // (what the page shows and how it is set up, and the sender's data, for finding the problem)
        context,
        data,
        crash: post.crash ? true : undefined,
        // (left empty: a field only bots fill in)
        website: '',
      }),
    })
    if (response.status === 429) return 'limited'
    if (!response.ok) return 'error'
    countUse(post.crash ? 'crash-report' : 'feedback-sent')
    return 'sent'
  } catch {
    return 'error'
  }
}
