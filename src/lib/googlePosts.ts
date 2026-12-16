/**
 * /admin/google-posts' side of the `google-business-posts` edge function, which
 * shares one blog post a day to Kevin's Google Business Profile.
 *
 * Every sentence the page shows about the posts themselves (the next post's
 * words, the last run, how long the line is) is written by the function, from
 * supabase/functions/_shared/googleBusinessPosts.ts, so the page cannot describe
 * a post differently from the one Google gets.
 */
import { supabase } from '@/integrations/supabase/client';
import { functionMessage } from '@/lib/showingTours';

export type PostHow = 'auto' | 'now' | 'by hand';

export interface NextPost {
  slug: string;
  title: string;
  published: string;
  /** Exactly what Google gets as the post's text. */
  text: string;
  /** The Learn more button's link. */
  link: string;
  photo: string | null;
  /** Contact details Google would remove the post for, or null. */
  problem: string | null;
}

export interface PostedItem {
  slug: string;
  title: string;
  day: string;
  how: PostHow | null;
  /** Google's state: LIVE, PROCESSING, REJECTED, or null when it never said. */
  state: string | null;
  searchUrl: string | null;
}

export interface SetAsideItem {
  slug: string;
  title: string;
  day: string;
  /** stuck: started and never finished. */
  status: 'skipped' | 'failed' | 'stuck';
  error: string | null;
  inBlog: boolean;
}

/**
 * Signed in and found the profile (`title`), or not (`message`, and `waiting`
 * when it is only Google's approval). One flat shape rather than a union: the
 * app compiles without strictNullChecks, where a union on `ok` does not narrow.
 */
export interface Connection {
  ok: boolean;
  title?: string;
  waiting?: boolean;
  message?: string;
}

export interface GooglePostsList {
  /** The three secrets are set. Without them posts can only go by hand. */
  configured: boolean;
  connection: Connection | null;
  sendHour: number;
  today: string;
  /** Before 9 AM in Boston. */
  beforeSend: boolean;
  postedToday: boolean;
  feedError: string | null;
  lastRun: { line: string; failed: boolean } | null;
  remaining: number;
  remainingLine: string;
  next: NextPost | null;
  upcoming: { slug: string; title: string; published: string }[];
  posted: PostedItem[];
  setAside: SetAsideItem[];
}

const call = async <T>(body: Record<string, unknown>, fallback: string): Promise<T> => {
  const { data, error } = await supabase.functions.invoke('google-business-posts', { body });
  if (error) throw new Error(await functionMessage(error, fallback));
  return data as T;
};

export const listGooglePosts = () => call<GooglePostsList>({ action: 'list' }, 'Could not read the posts.');

/** Post now: the next post, or with a slug, one Google refused before. */
export const postNow = (slug?: string) =>
  call<{ posted: true; title: string; searchUrl: string | null }>({ action: 'post', slug }, 'That post did not go out.');

export const skipPost = (slug: string) => call<{ ok: true }>({ action: 'skip', slug }, 'Could not skip that post.');

export const unskipPost = (slug: string) => call<{ ok: true }>({ action: 'unskip', slug }, 'Could not put that post back.');

/** Kevin posted it himself. */
export const markPosted = (slug: string) => call<{ ok: true }>({ action: 'mark', slug }, 'Could not mark that post.');

/** "Dec 16", from "2026-12-16", in UTC so it is never the 15th. */
export const shortDate = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, d))
  );
};

/** Google's word for where a post stands, in Kevin's. */
export const stateLabel = (state: string | null, how: PostHow | null): string => {
  if (how === 'by hand') return 'You posted it';
  switch (state) {
    case 'LIVE':
      return 'Live';
    case 'PROCESSING':
      return 'Google is checking it';
    case 'REJECTED':
      return 'Google turned it down';
    case 'SCHEDULED':
      return 'Scheduled';
    default:
      return 'Sent';
  }
};

export const howLabel = (how: PostHow | null): string =>
  how === 'auto' ? 'At 9 AM' : how === 'now' ? 'Post now' : how === 'by hand' ? 'By hand' : '';
