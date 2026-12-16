/**
 * Blog posts to Kevin's Google Business Profile, one a day.
 *
 * Every rule — which post is next, what it says, its photo, what Google's
 * refusals mean — is in _shared/googleBusinessPosts.ts, which is pure and
 * checked by `node scripts/google-posts-check.ts`. This file signs in to
 * Google, posts and records.
 *
 *   run     From pg_cron, at 13:00 and 14:00 UTC (20261216100000). SERVICE ROLE
 *           ONLY. Goes ahead only when it is 9 AM in Boston. Claims the day in
 *           `gbp_post_runs`, then posts the newest blog post not yet dealt with,
 *           unless one already went out today. If Google refuses that one post,
 *           the next is tried. A problem Kevin has to fix is emailed to him;
 *           waiting for Google's approval is not. `dryRun` says what it would
 *           post and where, and posts nothing; `force` skips the hour and the
 *           claim.
 *
 *   list    From /admin/google-posts. ADMIN ONLY. The connection, the last run,
 *           the next post exactly as Google will get it, the line, and what went.
 *           Works with Google not connected at all, so Kevin can post by hand.
 *
 *   post    ADMIN ONLY. Post now: the next post, or one Google refused before.
 *   skip    ADMIN ONLY. Take a post out of the line.
 *   unskip  ADMIN ONLY. Put a skipped or refused post back in the line.
 *   mark    ADMIN ONLY. Kevin posted this one himself.
 *
 * SIGNING IN. The Business Profile APIs do not take a service account: the
 * request is made as Kevin, with a refresh token he made once in Google's OAuth
 * Playground (the steps are on the page). GBP_CLIENT_ID, GBP_CLIENT_SECRET and
 * GBP_REFRESH_TOKEN are function secrets and none of them is ever logged or
 * returned. Without all three every action still answers, with
 * `configured: false`, and nothing is sent to Google.
 *
 * WHICH PROFILE. Found each time from what the account manages, not stored:
 * GBP_LOCATION if set, else the only one, else the one with the site's name.
 */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { Resend } from 'npm:resend@3.1.0';
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.38.4';
import { AGENT, addDays, clockAt } from '../_shared/showingReminders.ts';
import {
  FEED_URL,
  SEND_HOUR,
  canRetry,
  contactProblem,
  explainGoogleError,
  isStuck,
  localPost,
  noticeEmail,
  photoUrl,
  pickLocation,
  postLink,
  postText,
  postedOn,
  queue,
  readFeed,
  remainingLine,
  runLine,
  type FeedPost,
  type FoundLocation,
  type GoogleProblem,
  type PostHow,
  type PostRow,
  type RunOutcome,
  type RunRow,
} from '../_shared/googleBusinessPosts.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    status,
  });

type Db = SupabaseClient;

/** The role in the caller's JWT, which the gateway has already verified. */
const callerRole = (req: Request): string | null => {
  try {
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const payload = token.split('.')[1];
    if (!payload) return null;
    const claims = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof claims.role === 'string' ? claims.role : null;
  } catch {
    return null;
  }
};

/** A refusal for anyone but the admin, or null. Resolved from the JWT, never the body. */
const refuseNonAdmin = async (db: Db, req: Request): Promise<Response | null> => {
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: auth, error: authError } = jwt ? await db.auth.getUser(jwt) : { data: null, error: null };
  const user = authError ? null : auth?.user ?? null;
  if (!user) return json({ error: 'Not signed in' }, 401);
  if (user.app_metadata?.is_admin !== true) {
    console.warn('Non-admin called google-business-posts:', user.id);
    return json({ error: 'Not allowed' }, 403);
  }
  return null;
};

/* -------------------------------------------------------------------------- */
/* Google                                                                      */
/* -------------------------------------------------------------------------- */

interface Credentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

const credentials = (): Credentials | null => {
  const clientId = Deno.env.get('GBP_CLIENT_ID')?.trim();
  const clientSecret = Deno.env.get('GBP_CLIENT_SECRET')?.trim();
  const refreshToken = Deno.env.get('GBP_REFRESH_TOKEN')?.trim();
  return clientId && clientSecret && refreshToken ? { clientId, clientSecret, refreshToken } : null;
};

class GoogleError extends Error {
  constructor(readonly problem: GoogleProblem) {
    super(problem.message);
  }
}

const bodyOf = (res: Response) => res.json().catch(() => null);

const accessToken = async (c: Credentials): Promise<string> => {
  let res: Response;
  try {
    res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: c.clientId,
        client_secret: c.clientSecret,
        refresh_token: c.refreshToken,
        grant_type: 'refresh_token',
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new GoogleError(explainGoogleError(0, null, 'setup'));
  }
  const body = await bodyOf(res);
  if (!res.ok || typeof body?.access_token !== 'string') {
    // The error code only: the response never carries the token on failure,
    // but nothing from this exchange is logged beyond what names the problem.
    console.error('Google sign-in refused:', res.status, typeof body?.error === 'string' ? body.error : '');
    throw new GoogleError(explainGoogleError(res.status, body, 'setup'));
  }
  return body.access_token;
};

// deno-lint-ignore no-explicit-any
type Json = any;

const google = async (
  token: string,
  url: string,
  options: { method?: 'GET' | 'POST'; body?: unknown; during?: 'post' | 'setup' } = {}
): Promise<Json> => {
  const during = options.during ?? 'setup';
  let res: Response;
  try {
    res = await fetch(url, {
      method: options.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new GoogleError(explainGoogleError(0, null, during));
  }
  const body = await bodyOf(res);
  if (!res.ok) {
    console.error('Google answered', res.status, 'from', new URL(url).hostname, body?.error?.status ?? '');
    throw new GoogleError(explainGoogleError(res.status, body, during));
  }
  return body;
};

interface Connection {
  token: string;
  /** "accounts/1/locations/2" */
  path: string;
  title: string;
}

/** Signs in and finds the profile to post to. Throws a GoogleError with a sentence. */
const connect = async (c: Credentials): Promise<Connection> => {
  const token = await accessToken(c);
  const accounts = await google(token, 'https://mybusinessaccountmanagement.googleapis.com/v1/accounts?pageSize=20');
  const found: FoundLocation[] = [];
  for (const account of accounts?.accounts ?? []) {
    if (typeof account?.name !== 'string') continue;
    const listed = await google(
      token,
      `https://mybusinessbusinessinformation.googleapis.com/v1/${account.name}/locations?readMask=name,title&pageSize=100`
    );
    for (const l of listed?.locations ?? []) {
      if (typeof l?.name === 'string') {
        found.push({ account: account.name, location: l.name, title: typeof l.title === 'string' ? l.title : '' });
      }
    }
  }
  const picked = pickLocation(found, Deno.env.get('GBP_LOCATION'));
  if ('problem' in picked) throw new GoogleError({ kind: 'connection', message: picked.problem, tellKevin: true });
  return { token, ...picked };
};

const problemOf = (err: unknown): GoogleProblem =>
  err instanceof GoogleError
    ? err.problem
    : { kind: 'temporary', message: 'Something went wrong talking to Google.', tellKevin: false };

/* -------------------------------------------------------------------------- */
/* The site and the tables                                                     */
/* -------------------------------------------------------------------------- */

const readSiteFeed = async (): Promise<FeedPost[]> => {
  const res = await fetch(FEED_URL, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`blog-posts.json answered ${res.status}`);
  const feed = readFeed(await res.json().catch(() => null));
  if (!feed || feed.length === 0) throw new Error('blog-posts.json held no posts');
  return feed;
};

const FEED_PROBLEM = 'The list of blog posts could not be read from kevinhoang.co.';

const ROW_COLUMNS = 'slug, status, how, day, google_name, google_state, search_url, error, attempts, updated_at';

const readRows = async (db: Db): Promise<PostRow[]> => {
  const { data, error } = await db.from('gbp_posts').select(ROW_COLUMNS);
  if (error) throw new Error(`gbp_posts: ${error.message}`);
  return (data ?? []) as PostRow[];
};

const nowIso = () => new Date().toISOString();

type Published =
  | { posted: true; slug: string; title: string; searchUrl: string | null }
  | { posted: false; problem: GoogleProblem };

/**
 * Posts one blog post. The slug is claimed in `gbp_posts` first, so it can go
 * once whatever else is pressed at the same moment; a post Google refused, or
 * one cut off mid-way, is claimed again only by `retry`.
 *
 * A refusal of the post with its photo is tried once more without it: the
 * photo is the part of a post most likely to be what Google objects to, and a
 * post without one is still the post. A connection problem puts the post back
 * as it was, so it is next again tomorrow.
 */
const publish = async (
  db: Db,
  conn: Connection,
  post: FeedPost,
  how: PostHow,
  day: string,
  retry: boolean
): Promise<Published> => {
  let attempts = 1;
  let restore: (() => PromiseLike<unknown>) | null = null;

  if (retry) {
    const { data: row } = await db.from('gbp_posts').select(ROW_COLUMNS).eq('slug', post.slug).maybeSingle();
    if (!row || !canRetry(row as PostRow, Date.now())) {
      return { posted: false, problem: { kind: 'post', message: 'That post has already been dealt with.', tellKevin: false } };
    }
    const before = row as PostRow;
    const { data: claimed } = await db
      .from('gbp_posts')
      .update({ status: 'posting', how, day, error: null, updated_at: nowIso() })
      .eq('slug', post.slug)
      .eq('updated_at', before.updated_at)
      .select('slug');
    if (!claimed?.length) {
      return { posted: false, problem: { kind: 'post', message: 'That post is being posted already.', tellKevin: false } };
    }
    attempts = before.attempts + 1;
    restore = () =>
      db
        .from('gbp_posts')
        .update({ status: 'failed', error: before.error, updated_at: nowIso() })
        .eq('slug', post.slug);
  } else {
    const { error } = await db.from('gbp_posts').insert({ slug: post.slug, status: 'posting', how, day });
    if (error) {
      if (error.code !== '23505') console.error('Could not claim a post:', error.message);
      return { posted: false, problem: { kind: 'post', message: 'That post has already been dealt with.', tellKevin: false } };
    }
    restore = () => db.from('gbp_posts').delete().eq('slug', post.slug).eq('status', 'posting');
  }

  const refuse = async (message: string): Promise<Published> => {
    await db
      .from('gbp_posts')
      .update({ status: 'failed', error: message, attempts, updated_at: nowIso() })
      .eq('slug', post.slug);
    return { posted: false, problem: { kind: 'post', message, tellKevin: true } };
  };

  const contact = contactProblem(postText(post));
  if (contact) return refuse(`Not sent: the text has ${contact} in it, and Google removes posts that do.`);

  let result: Json = null;
  let failure: GoogleProblem | null = null;
  for (const withPhoto of photoUrl(post.image) ? [true, false] : [false]) {
    try {
      result = await google(conn.token, `https://mybusiness.googleapis.com/v4/${conn.path}/localPosts`, {
        method: 'POST',
        body: localPost(post, withPhoto),
        during: 'post',
      });
      failure = null;
      break;
    } catch (err) {
      failure = problemOf(err);
      if (failure.kind !== 'post') break;
    }
  }

  if (failure) {
    if (failure.kind === 'post') return refuse(failure.message);
    await restore?.();
    return { posted: false, problem: failure };
  }

  const searchUrl = typeof result?.searchUrl === 'string' ? result.searchUrl : null;
  const { error: stampError } = await db
    .from('gbp_posts')
    .update({
      status: 'posted',
      google_name: typeof result?.name === 'string' ? result.name : null,
      google_state: typeof result?.state === 'string' ? result.state : null,
      search_url: searchUrl,
      error: null,
      attempts,
      day,
      updated_at: nowIso(),
    })
    .eq('slug', post.slug);
  // The post is on Google either way; a failed stamp is only logged.
  if (stampError) console.error('Could not record a post:', stampError.message);
  return { posted: true, slug: post.slug, title: post.title, searchUrl };
};

/**
 * Google can accept a post as PROCESSING and turn it down afterwards. The page
 * asks again about recent ones that are not LIVE yet, a few at a time.
 */
const refreshStates = async (db: Db, token: string, rows: PostRow[]) => {
  const since = Date.now() - 14 * 24 * 60 * 60 * 1000;
  const pending = rows
    .filter((r) => r.status === 'posted' && r.google_name && r.google_state !== 'LIVE' && Date.parse(r.updated_at) > since)
    .slice(0, 5);
  await Promise.all(
    pending.map(async (r) => {
      try {
        const post = await google(token, `https://mybusiness.googleapis.com/v4/${r.google_name}`);
        const state = typeof post?.state === 'string' ? post.state : r.google_state;
        const searchUrl = typeof post?.searchUrl === 'string' ? post.searchUrl : r.search_url;
        if (state !== r.google_state || searchUrl !== r.search_url) {
          await db.from('gbp_posts').update({ google_state: state, search_url: searchUrl }).eq('slug', r.slug);
          r.google_state = state;
          r.search_url = searchUrl;
        }
      } catch {
        // The page shows what it last knew.
      }
    })
  );
};

const tellKevin = async (subject: string, paragraphs: string[]) => {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) {
    console.error('Missing RESEND_API_KEY: Kevin was not told about a Google Business post.');
    return;
  }
  const email = noticeEmail(subject, paragraphs);
  const result = await new Resend(key).emails.send({
    from: 'Kevin Hoang <contact@kevinhoang.co>',
    to: [AGENT.email],
    subject: email.subject,
    html: email.html,
    text: email.text,
  });
  if (result?.error) console.error('Resend refused the notice:', result.error);
};

/* -------------------------------------------------------------------------- */
/* Handler                                                                     */
/* -------------------------------------------------------------------------- */

const ACTIONS = ['run', 'list', 'post', 'skip', 'unskip', 'mark'] as const;
const SLUG = /^[a-z0-9][a-z0-9-]{0,200}$/;

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });

  try {
    const body = await req.json().catch(() => ({}));
    const action = body?.action;
    if (!(ACTIONS as readonly unknown[]).includes(action)) return json({ error: 'Unknown action' }, 400);

    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !serviceKey) {
      console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
      return json({ error: 'Server configuration error' }, 500);
    }
    const db = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const now = clockAt(Date.now());
    const creds = credentials();

    // ---- run --------------------------------------------------------------
    if (action === 'run') {
      if (callerRole(req) !== 'service_role') return json({ error: 'Not allowed' }, 403);
      if (!body?.force && now.hour !== SEND_HOUR) {
        // The other of the two daily runs, an hour off by daylight saving.
        return json({ skipped: true, hour: now.hour });
      }

      if (body?.dryRun) {
        const [feed, rows] = await Promise.all([readSiteFeed(), readRows(db)]);
        const next = queue(feed, rows)[0] ?? null;
        let profile: string | null = null;
        let problem: string | null = null;
        if (creds) {
          try {
            profile = (await connect(creds)).title;
          } catch (err) {
            problem = problemOf(err).message;
          }
        }
        return json({
          dryRun: true,
          configured: Boolean(creds),
          profile,
          problem,
          postedToday: postedOn(rows, now.day),
          next: next && { slug: next.slug, post: localPost(next, true) },
        });
      }

      if (!creds) return json({ configured: false });

      // Claim the morning. A forced run takes it over; anything else that finds
      // it claimed has nothing to do.
      const { error: claimError } = await db.from('gbp_post_runs').insert({ day: now.day, outcome: 'running' });
      if (claimError) {
        if (claimError.code !== '23505') {
          console.error('Could not claim the morning:', claimError.message);
          return json({ error: 'Could not start.' }, 500);
        }
        if (!body?.force) return json({ skipped: true, reason: 'This morning has already run.' });
        await db
          .from('gbp_post_runs')
          .update({ outcome: 'running', slug: null, error: null, ran_at: nowIso() })
          .eq('day', now.day);
      }
      const finish = async (outcome: RunOutcome, slug: string | null = null, error: string | null = null) => {
        await db.from('gbp_post_runs').update({ outcome, slug, error, ran_at: nowIso() }).eq('day', now.day);
        return json({ day: now.day, outcome, slug, error });
      };

      let feed: FeedPost[];
      let rows: PostRow[];
      try {
        [feed, rows] = await Promise.all([readSiteFeed(), readRows(db)]);
      } catch (err) {
        console.error('Could not read the blog or the log:', err instanceof Error ? err.message : err);
        await tellKevin('Today’s Google Business post did not go out', [
          FEED_PROBLEM,
          'Nothing was posted. Tomorrow morning tries again.',
        ]);
        return finish('failed', null, FEED_PROBLEM);
      }

      if (postedOn(rows, now.day)) return finish('already_posted');
      const line = queue(feed, rows);
      if (line.length === 0) return finish('nothing_new');

      let conn: Connection;
      try {
        conn = await connect(creds);
      } catch (err) {
        const problem = problemOf(err);
        if (problem.tellKevin) {
          await tellKevin('Today’s Google Business post did not go out', [
            problem.message,
            `Nothing was posted. Tomorrow morning tries again with the same post, “${line[0].title}”.`,
          ]);
        }
        return finish(problem.kind === 'waiting' ? 'waiting' : 'failed', null, problem.message);
      }

      // If Google refuses a post, the next is tried; two refusals in a row is
      // not a problem with one post, and the morning stops there.
      const refused: string[] = [];
      for (const post of line.slice(0, 2)) {
        const result = await publish(db, conn, post, 'auto', now.day, false);
        if (result.posted) {
          if (refused.length) {
            await tellKevin('Google refused one of your blog posts', [
              ...refused,
              `It is set aside on the page. “${post.title}” went out instead.`,
            ]);
          }
          return finish('posted', post.slug);
        }
        if (result.problem.kind !== 'post') {
          if (result.problem.tellKevin) {
            await tellKevin('Today’s Google Business post did not go out', [
              result.problem.message,
              `Nothing was posted. Tomorrow morning tries again with “${post.title}”.`,
            ]);
          }
          return finish(result.problem.kind === 'waiting' ? 'waiting' : 'failed', null, result.problem.message);
        }
        refused.push(`“${post.title}”: ${result.problem.message}`);
      }
      await tellKevin('Google refused today’s blog posts', [
        ...refused,
        'They are set aside on the page, and tomorrow morning tries the next one.',
      ]);
      return finish('failed', null, refused.join(' '));
    }

    // Everything below is the page's, and the admin's alone.
    const refusal = await refuseNonAdmin(db, req);
    if (refusal) return refusal;

    // ---- list -------------------------------------------------------------
    if (action === 'list') {
      const [feedResult, rows, runResult] = await Promise.all([
        readSiteFeed().then(
          (feed) => ({ feed, error: null as string | null }),
          (err) => {
            console.error('Could not read the blog:', err instanceof Error ? err.message : err);
            return { feed: [] as FeedPost[], error: FEED_PROBLEM };
          }
        ),
        readRows(db),
        db.from('gbp_post_runs').select('day, outcome, slug, error, ran_at').order('day', { ascending: false }).limit(1),
      ]);
      const { feed } = feedResult;

      let connection: { ok: true; title: string } | { ok: false; waiting: boolean; message: string } | null = null;
      if (creds) {
        try {
          const conn = await connect(creds);
          connection = { ok: true, title: conn.title };
          await refreshStates(db, conn.token, rows);
        } catch (err) {
          const problem = problemOf(err);
          connection = { ok: false, waiting: problem.kind === 'waiting', message: problem.message };
        }
      }

      const titles = new Map(feed.map((p) => [p.slug, p.title]));
      const titleOf = (slug: string) => titles.get(slug) ?? slug;
      const line = queue(feed, rows);
      const next = line[0] ?? null;
      const lastRun = (runResult.data?.[0] ?? null) as RunRow | null;
      const t = Date.now();

      return json({
        configured: Boolean(creds),
        connection,
        sendHour: SEND_HOUR,
        today: now.day,
        beforeSend: now.hour < SEND_HOUR,
        postedToday: postedOn(rows, now.day),
        feedError: feedResult.error,
        lastRun: lastRun && {
          line: runLine(lastRun, lastRun.slug ? titles.get(lastRun.slug) ?? null : null, now.day, addDays(now.day, -1)),
          failed: lastRun.outcome === 'failed',
        },
        remaining: line.length,
        remainingLine: remainingLine(line.length),
        next: next && {
          slug: next.slug,
          title: next.title,
          published: next.published,
          text: postText(next),
          link: postLink(next.slug),
          photo: photoUrl(next.image),
          problem: contactProblem(postText(next)),
        },
        upcoming: line.slice(1).map((p) => ({ slug: p.slug, title: p.title, published: p.published })),
        posted: rows
          .filter((r) => r.status === 'posted')
          .sort((a, b) => b.day.localeCompare(a.day) || b.updated_at.localeCompare(a.updated_at))
          .map((r) => ({
            slug: r.slug,
            title: titleOf(r.slug),
            day: r.day,
            how: r.how,
            state: r.google_state,
            searchUrl: r.search_url,
          })),
        setAside: rows
          .filter((r) => r.status === 'skipped' || r.status === 'failed' || isStuck(r, t))
          .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
          .map((r) => ({
            slug: r.slug,
            title: titleOf(r.slug),
            day: r.day,
            status: r.status === 'posting' ? 'stuck' : r.status,
            error: r.error,
            inBlog: titles.has(r.slug),
          })),
      });
    }

    const slug = typeof body?.slug === 'string' && SLUG.test(body.slug) ? body.slug : null;

    // ---- post -------------------------------------------------------------
    if (action === 'post') {
      if (!creds) return json({ error: 'Google is not connected yet, so posts can only go by hand for now.' }, 400);
      const [feed, rows] = await Promise.all([readSiteFeed(), readRows(db)]);
      const post = slug ? feed.find((p) => p.slug === slug) : queue(feed, rows)[0];
      if (!post) return json({ error: slug ? 'That post is no longer on the blog.' : 'Every blog post has been shared.' }, 404);
      const row = rows.find((r) => r.slug === post.slug);
      if (row && !canRetry(row, Date.now())) {
        return json(
          { error: row.status === 'posted' ? 'That post is already on your profile.' : 'Put that post back in line first.' },
          409
        );
      }

      let conn: Connection;
      try {
        conn = await connect(creds);
      } catch (err) {
        return json({ error: problemOf(err).message }, 502);
      }
      const result = await publish(db, conn, post, 'now', now.day, Boolean(row));
      if (!result.posted) return json({ error: result.problem.message }, result.problem.kind === 'post' ? 422 : 502);
      return json({ posted: true, title: result.title, searchUrl: result.searchUrl });
    }

    if (!slug) return json({ error: 'That post could not be read.' }, 400);
    const { data: existing } = await db.from('gbp_posts').select(ROW_COLUMNS).eq('slug', slug).maybeSingle();
    const row = existing as PostRow | null;

    // ---- skip -------------------------------------------------------------
    if (action === 'skip') {
      if (row?.status === 'posted') return json({ error: 'That post is already on your profile.' }, 409);
      if (row?.status === 'skipped') return json({ ok: true });
      if (row && !canRetry(row, Date.now())) return json({ error: 'That post is being posted right now.' }, 409);
      const { error } = row
        ? await db
            .from('gbp_posts')
            .update({ status: 'skipped', how: null, day: now.day, error: null, updated_at: nowIso() })
            .eq('slug', slug)
        : await db.from('gbp_posts').insert({ slug, status: 'skipped', day: now.day });
      if (error) {
        console.error('Could not skip a post:', error.message);
        return json({ error: 'Could not save that.' }, 500);
      }
      return json({ ok: true });
    }

    // ---- unskip -----------------------------------------------------------
    if (action === 'unskip') {
      if (!row) return json({ ok: true });
      if (row.status !== 'skipped' && !canRetry(row, Date.now())) {
        return json({ error: row.status === 'posted' ? 'That post is already on your profile.' : 'That post is being posted right now.' }, 409);
      }
      const { error } = await db.from('gbp_posts').delete().eq('slug', slug).eq('updated_at', row.updated_at);
      if (error) {
        console.error('Could not put a post back:', error.message);
        return json({ error: 'Could not save that.' }, 500);
      }
      return json({ ok: true });
    }

    // ---- mark -------------------------------------------------------------
    if (row?.status === 'posted') return json({ error: 'That post is already marked as posted.' }, 409);
    if (row && row.status === 'posting' && !isStuck(row, Date.now())) {
      return json({ error: 'That post is being posted right now.' }, 409);
    }
    const marked = { status: 'posted', how: 'by hand', day: now.day, error: null, updated_at: nowIso() };
    const { error } = row
      ? await db.from('gbp_posts').update(marked).eq('slug', slug)
      : await db.from('gbp_posts').insert({ slug, ...marked });
    if (error) {
      console.error('Could not mark a post:', error.message);
      return json({ error: 'Could not save that.' }, 500);
    }
    return json({ ok: true });
  } catch (err) {
    console.error('google-business-posts failed:', err);
    return json({ error: 'Internal server error' }, 500);
  }
});
