/**
 * Blog posts shared to Kevin's Google Business Profile, one a day.
 *
 * Kevin asked on 2026-12-16 for whatever is in the blog to go onto his Business
 * Profile one day at a time, and chose: NEWEST FIRST (a post published later
 * jumps to the front), each post ONCE and never repeated, automatically at 9 AM
 * Boston time, with a page to skip one or post one now.
 *
 * PURE — no network, no Deno, no npm — so `node scripts/google-posts-check.ts`
 * runs it over every real blog post. The edge function `google-business-posts`
 * signs in to Google, posts and records, and decides nothing.
 *
 * WHAT A POST SAYS. The post's title, its excerpt, and "Kevin Hoang · LPT
 * Realty": a post on a Business Profile is advertising, and 254 CMR 3.09 wants
 * the broker's name on all of it. The link to the full post is the post's
 * "Learn more" button, never the text: Google "may remove posts with unverified
 * contact information", meaning phone numbers, email addresses and social
 * handles, so a text that holds any of them, or a web address, is refused here
 * and never sent (`contactProblem`). No excerpt holds one today; the check
 * proves it over all of them.
 *
 * THE PHOTO is the post's own picture, an Unsplash photo, asked for as a
 * 1200x900 JPEG. `auto=format` is dropped: it hands WebP or AVIF to whatever
 * asks, and Google's fetcher must get a JPEG.
 */
import { escapeHtml } from './listingEmail.ts';
import { AGENT } from './showingReminders.ts';

/** The post goes out at 9 in the morning, Boston time. */
export const SEND_HOUR = 9;

/** A deliberate mirror of SITE.origin in src/lib/siteConfig.ts; the check compares them. */
export const SITE_URL = 'https://kevinhoang.co';

/**
 * The Business Profile's name, which is SITE.name character for character (NAP).
 * Used only to choose between profiles when the Google account manages more
 * than one. The check compares the two.
 */
export const PROFILE_TITLE = 'Kevin Hoang | Greater Boston Realtor';

export const FEED_URL = `${SITE_URL}/data/blog-posts.json`;
export const ADMIN_URL = `${SITE_URL}/admin/google-posts`;

/** Google's limit on a post's text. */
export const MAX_TEXT = 1500;

/** A post claimed this long ago and never settled was cut off mid-way. */
export const STALE_POSTING_MS = 15 * 60 * 1000;

export const SIGN_OFF = `${AGENT.name} · ${AGENT.brokerage}`;

/* -------------------------------------------------------------------------- */
/* The blog, as the site publishes it                                          */
/* -------------------------------------------------------------------------- */

/** One entry of /data/blog-posts.json. The other side is src/data/blogFeed.ts. */
export interface FeedPost {
  slug: string;
  title: string;
  excerpt: string;
  image: string;
  /** "2026-11-06" */
  published: string;
}

const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The posts in /data/blog-posts.json, in its order, or null when it is not that
 * file at all. An entry missing a field is left out rather than posted with a
 * gap, and a slug seen twice is kept once.
 */
export const readFeed = (raw: unknown): FeedPost[] | null => {
  const posts = (raw as { posts?: unknown } | null)?.posts;
  if (!Array.isArray(posts)) return null;
  const seen = new Set<string>();
  const out: FeedPost[] = [];
  for (const p of posts as Record<string, unknown>[]) {
    if (!p || typeof p !== 'object') continue;
    const { slug, title, excerpt, image, published } = p;
    if (typeof slug !== 'string' || !SLUG.test(slug) || seen.has(slug)) continue;
    if (typeof title !== 'string' || !title.trim()) continue;
    if (typeof excerpt !== 'string' || typeof image !== 'string') continue;
    if (typeof published !== 'string' || !ISO_DAY.test(published)) continue;
    seen.add(slug);
    out.push({ slug, title, excerpt, image, published });
  }
  return out;
};

/* -------------------------------------------------------------------------- */
/* What has been done, and what is next                                        */
/* -------------------------------------------------------------------------- */

export type PostStatus = 'posting' | 'posted' | 'skipped' | 'failed';
export type PostHow = 'auto' | 'now' | 'by hand';

/** A row of `gbp_posts`. */
export interface PostRow {
  slug: string;
  status: PostStatus;
  how: PostHow | null;
  day: string;
  google_name: string | null;
  google_state: string | null;
  search_url: string | null;
  error: string | null;
  attempts: number;
  updated_at: string;
}

/**
 * The posts still to go, next first: newest by date, and posts of one date in
 * the blog's own order. A post with ANY row is out of the line — posted,
 * skipped, refused, or being posted right now — which is what makes each post
 * go once. A new blog post has the newest date, so it is next the morning after
 * it is published.
 */
export const queue = (feed: FeedPost[], rows: Pick<PostRow, 'slug'>[]): FeedPost[] => {
  const handled = new Set(rows.map((r) => r.slug));
  return feed
    .map((post, i) => ({ post, i }))
    .filter(({ post }) => !handled.has(post.slug))
    .sort((a, b) => b.post.published.localeCompare(a.post.published) || a.i - b.i)
    .map(({ post }) => post);
};

/** Whether a post already went out on this Boston day, however it went. */
export const postedOn = (rows: Pick<PostRow, 'status' | 'day'>[], day: string): boolean =>
  rows.some((r) => r.status === 'posted' && r.day === day);

/** A post that was started and never finished: the function was cut off. */
export const isStuck = (row: Pick<PostRow, 'status' | 'updated_at'>, now: number): boolean =>
  row.status === 'posting' && now - Date.parse(row.updated_at) > STALE_POSTING_MS;

/** Whether Post now may try this one again: Google refused it, or it never finished. */
export const canRetry = (row: Pick<PostRow, 'status' | 'updated_at'>, now: number): boolean =>
  row.status === 'failed' || isStuck(row, now);

/* -------------------------------------------------------------------------- */
/* The post                                                                    */
/* -------------------------------------------------------------------------- */

const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Cut to `max` characters at a word, with an ellipsis. */
export const trimAtWord = (text: string, max: number): string => {
  if (text.length <= max) return text;
  const cut = text.slice(0, Math.max(0, max - 1));
  const space = cut.lastIndexOf(' ');
  return `${(space > 0 ? cut.slice(0, space) : cut).replace(/[\s,;:.\-–—]+$/, '')}…`;
};

/** The post's words: title, excerpt, and the brokerage line, within Google's limit. */
export const postText = (post: Pick<FeedPost, 'title' | 'excerpt'>): string => {
  const title = tidy(post.title);
  const room = MAX_TEXT - `${title}\n\n\n\n${SIGN_OFF}`.length;
  const excerpt = trimAtWord(tidy(post.excerpt), room);
  return [title, excerpt, SIGN_OFF].filter(Boolean).join('\n\n');
};

const PHONE = /\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}\b|\b\d{10}\b/;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const HANDLE = /(?:^|\s)@[A-Za-z0-9_.]{2,}/;
const WEB = /\bhttps?:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:com|co|org|net|gov|edu|io|us|info|biz|ly)\b/i;

/**
 * What in a post's text Google would take for contact information, or null.
 * Such a post is not sent: Google removes them, and the link belongs in the
 * post's button.
 */
export const contactProblem = (text: string): string | null => {
  if (EMAIL.test(text)) return 'an email address';
  if (HANDLE.test(text)) return 'a social media handle';
  if (WEB.test(text)) return 'a web address';
  if (PHONE.test(text)) return 'a phone number';
  return null;
};

/** The full post on the site, tagged so /admin/visitors can name where the visit came from. */
export const postLink = (slug: string): string =>
  `${SITE_URL}/blog/${slug}?utm_source=google-business&utm_medium=post`;

/** The post's picture as Google should fetch it, or null when there is none to give. */
export const photoUrl = (image: string): string | null => {
  const src = image.trim();
  if (!src) return null;
  if (src.startsWith('/')) return `${SITE_URL}${src}`;
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.hostname === 'images.unsplash.com') {
    // Rebuilt rather than edited, so every shape in the blog asks for the same
    // picture: one has no height, and `auto=format` must not survive.
    url.search = new URLSearchParams({ fm: 'jpg', fit: 'crop', w: '1200', h: '900', q: '80' }).toString();
  }
  return url.toString();
};

/** The body of Google's localPosts.create. */
export const localPost = (post: FeedPost, withPhoto: boolean) => {
  const photo = withPhoto ? photoUrl(post.image) : null;
  return {
    languageCode: 'en-US',
    topicType: 'STANDARD',
    summary: postText(post),
    callToAction: { actionType: 'LEARN_MORE', url: postLink(post.slug) },
    ...(photo ? { media: [{ mediaFormat: 'PHOTO', sourceUrl: photo }] } : {}),
  };
};

/* -------------------------------------------------------------------------- */
/* Which Business Profile                                                      */
/* -------------------------------------------------------------------------- */

export interface FoundLocation {
  /** "accounts/123" */
  account: string;
  /** "locations/456" */
  location: string;
  title: string;
}

/**
 * The profile to post to: the one GBP_LOCATION names, else the only one, else
 * the one with the site's name. Never a guess between two.
 */
export const pickLocation = (
  found: FoundLocation[],
  wanted?: string | null
): { path: string; title: string } | { problem: string } => {
  const pathOf = (f: FoundLocation) => ({ path: `${f.account}/${f.location}`, title: f.title || 'your Business Profile' });
  const titles = found.map((f) => `"${f.title || f.location}"`).join(', ');
  if (found.length === 0) {
    return {
      problem:
        'This Google account manages no Business Profile. Sign in again with the Google account that owns yours (step 6 on the page).',
    };
  }
  const want = wanted?.trim();
  if (want) {
    const id = want.replace(/^.*locations\//, '');
    const hit = found.find((f) => f.location === `locations/${id}` || f.title === want);
    return hit
      ? pathOf(hit)
      : { problem: `GBP_LOCATION is "${want}", and none of the profiles this account manages is that: ${titles}.` };
  }
  if (found.length === 1) return pathOf(found[0]);
  const named = found.filter((f) => f.title === PROFILE_TITLE);
  if (named.length === 1) return pathOf(named[0]);
  return {
    problem: `This Google account manages ${found.length} Business Profiles (${titles}). Set GBP_LOCATION to the one to post to.`,
  };
};

/* -------------------------------------------------------------------------- */
/* When Google says no                                                         */
/* -------------------------------------------------------------------------- */

/**
 * waiting     Google has not approved API access yet. Expected after applying.
 * connection  Something Kevin has to put right: the sign-in, an API switched off.
 * temporary   Google had a bad moment. Tomorrow tries the same post again.
 * post        Google refused this one post.
 */
export type ProblemKind = 'waiting' | 'connection' | 'temporary' | 'post';

export interface GoogleProblem {
  kind: ProblemKind;
  message: string;
  /** Worth an email to Kevin. Waiting and a bad moment are not. */
  tellKevin: boolean;
}

const API_NAMES: Record<string, string> = {
  'mybusiness.googleapis.com': 'Google My Business API',
  'mybusinessaccountmanagement.googleapis.com': 'My Business Account Management API',
  'mybusinessbusinessinformation.googleapis.com': 'My Business Business Information API',
};

interface ApiErrorBody {
  error?:
    | string
    | {
        message?: unknown;
        status?: unknown;
        details?: { reason?: unknown; metadata?: Record<string, unknown> }[];
      };
}

/**
 * A sentence for a refusal from Google: from its sign-in (`{error: 'invalid_grant'}`)
 * or from an API (`{error: {code, message, status, details}}`). `during` says
 * whether the request was the post itself, since only then is a 400 about the post.
 */
export const explainGoogleError = (status: number, body: unknown, during: 'post' | 'setup'): GoogleProblem => {
  const err = (body as ApiErrorBody | null)?.error;

  if (typeof err === 'string') {
    if (err === 'invalid_grant') {
      return {
        kind: 'connection',
        message:
          'Google no longer accepts the sign-in this uses. It was revoked, or it expired because the Google Cloud app is still in Testing. Sign in again (step 6 on the page) and replace GBP_REFRESH_TOKEN.',
        tellKevin: true,
      };
    }
    if (err === 'invalid_client' || err === 'unauthorized_client') {
      return {
        kind: 'connection',
        message: 'Google does not recognise the client ID and secret. Check GBP_CLIENT_ID and GBP_CLIENT_SECRET.',
        tellKevin: true,
      };
    }
    return { kind: 'connection', message: `Google would not sign in (${err}).`, tellKevin: true };
  }

  const info = err?.details?.find((d) => d && typeof d.reason === 'string');
  const reason = typeof info?.reason === 'string' ? info.reason : '';
  const meta = info?.metadata ?? {};
  const said = typeof err?.message === 'string' ? err.message.trim() : '';

  if (status === 0 || status >= 500) {
    return {
      kind: 'temporary',
      message: 'Google did not answer properly. The same post will be tried again tomorrow.',
      tellKevin: false,
    };
  }
  if (status === 429) {
    // This asks Google a handful of times a day. A limit it can hit is the zero
    // a project has until Google approves it.
    const limit = meta.quota_limit_value;
    if (limit === undefined || limit === '0') {
      return {
        kind: 'waiting',
        message: 'Google has not approved API access for this project yet. Until it does, post by hand from this page.',
        tellKevin: false,
      };
    }
    return {
      kind: 'temporary',
      message: 'Google asked to slow down. The same post will be tried again tomorrow.',
      tellKevin: false,
    };
  }
  if (status === 403 && (reason === 'SERVICE_DISABLED' || reason === 'ACCESS_NOT_CONFIGURED' || /has not been used|is disabled/i.test(said))) {
    const service = typeof meta.service === 'string' ? meta.service : '';
    const api = API_NAMES[service] ?? 'one of the Business Profile APIs';
    return {
      kind: 'connection',
      message: `The ${api} is switched off in the Google Cloud project. Switch it on (step 2 on the page).`,
      tellKevin: true,
    };
  }
  if (status === 401) {
    return {
      kind: 'connection',
      message: 'Google did not accept the sign-in. Sign in again (step 6 on the page) and replace GBP_REFRESH_TOKEN.',
      tellKevin: true,
    };
  }
  if (status === 403) {
    return {
      kind: 'connection',
      message:
        'Google says this sign-in may not manage the Business Profile. Sign in again with the Google account that owns the profile (step 6 on the page).',
      tellKevin: true,
    };
  }
  if (status === 404) {
    return {
      kind: 'connection',
      message: 'Google could not find the Business Profile. If it was moved to another Google account, sign in again with that one.',
      tellKevin: true,
    };
  }
  if (status === 400 && during === 'post') {
    return { kind: 'post', message: `Google refused this post${said ? `: ${said}` : '.'}`, tellKevin: true };
  }
  return { kind: 'connection', message: `Google answered ${status}${said ? `: ${said}` : '.'}`, tellKevin: true };
};

/* -------------------------------------------------------------------------- */
/* What the page says                                                          */
/* -------------------------------------------------------------------------- */

/** How long the line is, in the time it takes at one a day. */
export const remainingLine = (n: number): string => {
  if (n <= 0) return 'Every blog post has been shared. A new one goes out at 9 AM the morning after it is published.';
  if (n === 1) return '1 post to go.';
  if (n < 45) return `${n} posts to go: ${n} days at one a day.`;
  return `${n} posts to go: about ${Math.round(n / 30.4)} months at one a day.`;
};

export type RunOutcome = 'running' | 'posted' | 'already_posted' | 'nothing_new' | 'waiting' | 'failed';

/** A row of `gbp_post_runs`. */
export interface RunRow {
  day: string;
  outcome: RunOutcome;
  slug: string | null;
  error: string | null;
  ran_at: string;
}

/** "Dec 14", from "2026-12-14", in UTC so it is never the 13th. */
export const shortDay = (day: string): string => {
  const [y, m, d] = day.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, d))
  );
};

/** One sentence about the last morning run, for the top of the page. */
export const runLine = (run: RunRow, title: string | null, today: string, yesterday: string): string => {
  const when = run.day === today ? 'This morning' : run.day === yesterday ? 'Yesterday morning' : `On ${shortDay(run.day)}`;
  const name = title ?? run.slug ?? 'a post';
  switch (run.outcome) {
    case 'posted':
      return `${when}: posted “${name}”.`;
    case 'already_posted':
      return `${when}: a post had already gone out that day, so nothing more went.`;
    case 'nothing_new':
      return `${when}: nothing to post. Every blog post has been shared.`;
    case 'waiting':
      return `${when}: not posted, because Google has not approved API access yet.`;
    case 'failed':
      return `${when}: not posted. ${run.error ?? ''}`.trim();
    default:
      return `${when}: started and did not finish. Check your profile before pressing Post now.`;
  }
};

/* -------------------------------------------------------------------------- */
/* Telling Kevin                                                               */
/* -------------------------------------------------------------------------- */

const P = 'font-family:Inter,Arial,Helvetica,sans-serif;font-size:15px;line-height:1.65;color:#1a1a1a;';

/** The email Kevin gets when a morning's post needs him. Sent to him alone. */
export const noticeEmail = (subject: string, paragraphs: string[]): { subject: string; text: string; html: string } => {
  const text = ['Hi Kevin,', ...paragraphs, `The details, and Post now: ${ADMIN_URL}`].join('\n\n');
  const rows = ['Hi Kevin,', ...paragraphs]
    .map((p) => `<tr><td style="padding:0 0 14px 0;${P}">${escapeHtml(p)}</td></tr>`)
    .join('\n');
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#ffffff;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#ffffff;">
    <tr><td align="center" style="padding:24px 12px;">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;border:1px solid #2d2d2d;background-color:#ffffff;">
        <tr><td style="padding:36px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
            <tr><td style="padding:0 0 18px 0;font-family:Inter,Arial,Helvetica,sans-serif;font-size:12px;letter-spacing:0.2em;text-transform:uppercase;color:#8c6b35;">
              Google Business posts
            </td></tr>
            ${rows}
            <tr><td style="padding:8px 0 0 0;">
              <a href="${ADMIN_URL}" style="display:inline-block;padding:12px 24px;border-radius:999px;background-color:#0d0d0f;color:#ffffff;font-family:Inter,Arial,Helvetica,sans-serif;font-size:14px;font-weight:600;text-decoration:none;">Open the page</a>
            </td></tr>
          </table>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
  return { subject, text, html };
};
