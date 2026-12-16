/**
 * /admin/google-posts — the blog, shared to Kevin's Google Business Profile one
 * post a day.
 *
 * Kevin asked on 2026-12-16 for whatever is in the blog to go onto his Business
 * Profile one day at a time: newest first, each post once, by itself at 9 AM,
 * with a page to skip one or post one now. This is that page. The posting is the
 * `google-business-posts` edge function's; every word about a post comes from
 * it (googlePosts.ts), so what is shown here is what Google gets.
 *
 * TWO WAYS TO WORK, and the page is useful in both. Connected (three secrets
 * set, and Google has approved API access) the posts go by themselves and the
 * card offers Post now and Skip. Until then the card is for posting BY HAND:
 * copy the text and the link, open the profile, and press "I posted it", so the
 * line moves on. Google gives no time for its approval, and can say no; posting
 * by hand is the answer to both.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  Image as ImageIcon,
  ListOrdered,
  Loader2,
  Megaphone,
  PauseCircle,
  Plug,
  Wrench,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import AdminShell, { AdminCard } from '@/components/AdminShell';
import AdminList from '@/components/admin/AdminList';
import { ListError } from '@/components/admin/ListStates';
import { useToast } from '@/components/ui/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { pill } from '@/lib/pill';
import {
  howLabel,
  listGooglePosts,
  markPosted,
  postNow,
  shortDate,
  skipPost,
  stateLabel,
  unskipPost,
  type GooglePostsList,
  type NextPost,
} from '@/lib/googlePosts';

/** Where Kevin manages the profile, and where "Add update" is. */
const PROFILE_MANAGER = 'https://business.google.com/';

const SHOWN_UPCOMING = 10;

const Section = ({
  icon: Icon,
  title,
  aside,
  children,
}: {
  icon: LucideIcon;
  title: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) => (
  <AdminCard>
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-gray-100 px-4 py-4 sm:px-6">
      <div className="flex items-center gap-2">
        <Icon className="h-4 w-4 shrink-0 text-champagne-ink" aria-hidden />
        <h2 className="text-sm font-semibold uppercase tracking-[0.15em] text-ink">{title}</h2>
      </div>
      {aside && <p className="text-xs text-gray-500">{aside}</p>}
    </div>
    {children}
  </AdminCard>
);

const Quiet = ({ children }: { children: React.ReactNode }) => (
  <p className="px-4 py-5 text-sm leading-relaxed text-gray-600 sm:px-6">{children}</p>
);

const Figure = ({ label, value, note }: { label: string; value: string; note?: string }) => (
  <AdminCard>
    <div className="p-4 sm:p-5">
      <p className="text-[11px] font-semibold uppercase tracking-[0.15em] text-gray-500">{label}</p>
      <p className="numeral mt-1 text-xl font-semibold text-ink sm:text-3xl">{value}</p>
      {note && <p className="mt-1 text-xs text-gray-500">{note}</p>}
    </div>
  </AdminCard>
);

/* ---- where things stand -------------------------------------------------- */

const Status = ({ data }: { data: GooglePostsList }) => {
  const c = data.connection;
  const [Icon, tone, heading, detail] = (
    !data.configured
      ? [Plug, 'text-champagne-ink', 'Not connected to Google yet', 'Until it is, post by hand from the card below: it takes a minute. The one-time setup is at the foot of this page.']
      : c?.ok
        ? [CheckCircle2, 'text-champagne-ink', `Posting to ${c.title}`, `Every day at ${data.sendHour} AM, by itself. ${data.remainingLine}`]
        : c?.waiting
          ? [Clock, 'text-amber-700', 'Waiting for Google’s approval', c.message ?? '']
          : [AlertTriangle, 'text-red-700', 'Google posting needs you', c?.message ?? '']
  ) as [LucideIcon, string, string, string];

  return (
    <AdminCard>
      <div className="flex items-start gap-3 p-4 sm:gap-4 sm:p-6">
        <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${tone}`} aria-hidden />
        <div className="min-w-0">
          <p className="font-semibold text-ink">{heading}</p>
          <p className="mt-1 text-sm leading-relaxed text-gray-600">{detail}</p>
          {data.lastRun && (
            <p className={`mt-2 text-sm leading-relaxed ${data.lastRun.failed ? 'text-red-700' : 'text-gray-500'}`}>
              {data.lastRun.line}
            </p>
          )}
          {data.feedError && <p className="mt-2 text-sm text-red-700">{data.feedError}</p>}
        </div>
      </div>
    </AdminCard>
  );
};

const nextWhen = (data: GooglePostsList, live: boolean): { value: string; note: string } => {
  if (!data.next) return { value: 'Nothing', note: 'Waiting for a new post' };
  if (!live) return { value: 'By hand', note: 'Until Google is connected' };
  const today = data.beforeSend && !data.postedToday;
  return { value: `${today ? 'Today' : 'Tomorrow'}`, note: `at ${data.sendHour} AM` };
};

/* ---- the next post ------------------------------------------------------- */

const NextCard = ({
  next,
  live,
  busy,
  act,
}: {
  next: NextPost;
  live: boolean;
  busy: string | null;
  act: (key: string, run: () => Promise<unknown>, done: string) => void;
}) => {
  const { toast } = useToast();
  const [copied, setCopied] = useState<'text' | 'link' | null>(null);

  const copy = async (what: 'text' | 'link') => {
    try {
      await navigator.clipboard.writeText(what === 'text' ? next.text : next.link);
      setCopied(what);
      setTimeout(() => setCopied((c) => (c === what ? null : c)), 2000);
    } catch {
      // The words are on the page to select by hand, which always works.
      toast({ title: `Select the ${what} and copy it.` });
    }
  };

  const display = next.link.replace(/^https:\/\//, '').replace(/\?.*$/, '');

  return (
    <Section icon={Megaphone} title="Next up" aside={`Written ${shortDate(next.published)}`}>
      <div className="grid gap-5 p-4 sm:p-6 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:gap-8">
        <div>
          {next.photo ? (
            <img
              src={next.photo}
              alt=""
              className="aspect-[4/3] w-full rounded-lg border border-gray-100 object-cover"
              loading="lazy"
              decoding="async"
            />
          ) : (
            <div className="flex aspect-[4/3] w-full items-center justify-center rounded-lg bg-bone text-sm text-gray-500">
              No photo
            </div>
          )}
          <p className="mt-2 text-xs text-gray-500">The post’s own photo, as Google gets it.</p>
        </div>

        <div className="min-w-0">
          <h3 className="text-lg font-semibold leading-snug text-ink sm:text-xl">{next.title}</h3>

          <p className="mt-4 text-[11px] font-semibold uppercase tracking-[0.15em] text-gray-500">The post</p>
          <p className="mt-1.5 whitespace-pre-line rounded-lg bg-bone p-4 text-sm leading-relaxed text-gray-800">
            {next.text}
          </p>
          <p className="mt-3 flex flex-wrap items-baseline gap-x-2 text-sm text-gray-600">
            <span className="font-semibold text-ink">Learn more</span>
            <span aria-hidden>→</span>
            <a
              href={next.link}
              target="_blank"
              rel="noopener noreferrer"
              className="min-w-0 break-all text-champagne-ink underline decoration-champagne underline-offset-2 hover:text-ink"
            >
              {display}
            </a>
          </p>

          {next.problem && (
            <p className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>
                The text has {next.problem} in it, which Google removes posts for, so it will be set aside rather
                than sent. Skip it, or change the post’s summary on the blog.
              </span>
            </p>
          )}

          {live ? (
            <div className="mt-5 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => act('post', () => postNow(), 'Posted to your Business Profile.')}
                className={pill('ink')}
              >
                {busy === 'post' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                Post now
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => act('skip', () => skipPost(next.slug), 'Skipped. It won’t be posted.')}
                className={pill('outline')}
              >
                Skip this one
              </button>
            </div>
          ) : (
            <>
              <p className="mt-5 text-sm leading-relaxed text-gray-600">
                To post it yourself: open your profile, press <strong>Add update</strong>, paste the text, add the
                photo (save it from <strong>Photo</strong>), choose the <strong>Learn more</strong> button and paste
                the link. Then press <strong>I posted it</strong> here so the next one comes up.
              </p>
              {/* Two even columns on a phone, where a wrapping row left one button alone on a line. */}
              <div className="mt-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                <button type="button" onClick={() => copy('text')} className={pill('ink')}>
                  {copied === 'text' ? 'Copied' : 'Copy text'}
                </button>
                <button type="button" onClick={() => copy('link')} className={pill('outline')}>
                  {copied === 'link' ? 'Copied' : 'Copy link'}
                </button>
                {next.photo && (
                  <a href={next.photo} target="_blank" rel="noopener noreferrer" className={pill('outline')}>
                    <ImageIcon className="h-4 w-4" aria-hidden />
                    Photo
                  </a>
                )}
                <a href={PROFILE_MANAGER} target="_blank" rel="noopener noreferrer" className={pill('outline')}>
                  Your profile
                  <ExternalLink className="h-4 w-4" aria-hidden />
                </a>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => act('mark', () => markPosted(next.slug), 'Marked as posted. Here’s the next one.')}
                  className={pill('outline')}
                >
                  {busy === 'mark' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                  I posted it
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => act('skip', () => skipPost(next.slug), 'Skipped. It won’t be posted.')}
                  className={pill('outline')}
                >
                  Skip
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </Section>
  );
};

/* ---- the one-time setup -------------------------------------------------- */

const step = 'text-champagne-ink underline decoration-champagne underline-offset-2 hover:text-ink';

const Ext = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className={step}>
    {children}
  </a>
);

const Code = ({ children }: { children: React.ReactNode }) => (
  <code className="break-all rounded bg-bone px-1.5 py-0.5 text-[13px] text-ink">{children}</code>
);

const SETUP_STEPS = (
  <ol className="list-decimal space-y-4 pl-5 text-sm leading-relaxed text-gray-700 marker:font-semibold marker:text-champagne-ink">
    <li>
      Check that your profile at <Ext href={PROFILE_MANAGER}>business.google.com</Ext> is verified, and has been for
      at least 60 days. Google gives API access only to a profile that old.
    </li>
    <li>
      In Google Cloud, use the project you made for Website visitors, or{' '}
      <Ext href="https://console.cloud.google.com/projectcreate">create one</Ext>. With it selected, press{' '}
      <strong>Enable</strong> on all three:{' '}
      <Ext href="https://console.cloud.google.com/apis/library/mybusiness.googleapis.com">Google My Business API</Ext>,{' '}
      <Ext href="https://console.cloud.google.com/apis/library/mybusinessaccountmanagement.googleapis.com">
        My Business Account Management API
      </Ext>{' '}
      and{' '}
      <Ext href="https://console.cloud.google.com/apis/library/mybusinessbusinessinformation.googleapis.com">
        My Business Business Information API
      </Ext>
      .
    </li>
    <li>
      Apply for access on{' '}
      <Ext href="https://support.google.com/business/contact/api_default">Google’s Business Profile API form</Ext>,
      signed in as the account that owns the profile. Choose <strong>Application for Basic API Access</strong> and give
      the project number from the project’s{' '}
      <Ext href="https://console.cloud.google.com/home/dashboard">dashboard</Ext>. Google answers by email and gives no
      time for it. Keep posting by hand until then.
    </li>
    <li>
      Open <Ext href="https://console.cloud.google.com/auth/overview">Google Auth Platform</Ext> and set it up: app name
      &ldquo;Kevin Hoang website&rdquo;, your email, audience <strong>External</strong>. Then on{' '}
      <strong>Audience</strong> press <strong>Publish app</strong>, so it says <strong>In production</strong>. Left in
      Testing, the sign-in stops working after seven days.
    </li>
    <li>
      <Ext href="https://console.cloud.google.com/auth/clients/create">Create a client</Ext>: type{' '}
      <strong>Web application</strong>, name &ldquo;Google posts&rdquo;, and under Authorized redirect URIs add{' '}
      <Code>https://developers.google.com/oauthplayground</Code>. Copy the Client ID and the Client secret.
    </li>
    <li>
      Open the <Ext href="https://developers.google.com/oauthplayground">OAuth Playground</Ext>. Press the gear at the
      top right, tick <strong>Use your own OAuth credentials</strong> and paste the two. In Step 1 type{' '}
      <Code>https://www.googleapis.com/auth/business.manage</Code> in the box and press <strong>Authorize APIs</strong>.
      Sign in as the account that owns the profile (if Google warns the app is unverified, press Advanced and go on:
      it is your own). Press <strong>Exchange authorization code for tokens</strong> and copy the Refresh token.
    </li>
    <li>
      In your{' '}
      <Ext href="https://supabase.com/dashboard/project/zvipgykolpoxukyjgffx/functions/secrets">
        Supabase function secrets
      </Ext>
      , add <Code>GBP_CLIENT_ID</Code>, <Code>GBP_CLIENT_SECRET</Code> and <Code>GBP_REFRESH_TOKEN</Code>. Come back
      and refresh this page: it says which profile it will post to.
    </li>
  </ol>
);

const Setup = ({ open }: { open: boolean }) => (
  <AdminCard>
    <details open={open} className="group">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-4 py-4 sm:px-6 [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2">
          <Wrench className="h-4 w-4 shrink-0 text-champagne-ink" aria-hidden />
          <span className="text-sm font-semibold uppercase tracking-[0.15em] text-ink">One-time setup</span>
        </span>
        <span className="text-xs font-semibold text-champagne-ink group-open:hidden">Show</span>
        <span className="hidden text-xs font-semibold text-champagne-ink group-open:inline">Hide</span>
      </summary>
      <div className="border-t border-gray-100 px-4 pb-6 pt-5 sm:px-6">
        <p className="mb-5 text-sm leading-relaxed text-gray-600">
          For the posts to go by themselves, Google has to let this site post as you. It is free. Do it on a
          computer, signed in to Google as the account that owns your Business Profile.
        </p>
        {SETUP_STEPS}
      </div>
    </details>
  </AdminCard>
);

/* ---- the page ------------------------------------------------------------ */

export default function AdminGooglePosts() {
  const { isAdmin } = useAuth();
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const { data, error, isLoading, refetch } = useQuery({
    queryKey: ['google-business-posts'],
    queryFn: listGooglePosts,
    enabled: !!isAdmin,
    staleTime: 60 * 1000,
    retry: 1,
  });

  const act = async (key: string, run: () => Promise<unknown>, done: string) => {
    setBusy(key);
    try {
      await run();
      toast({ title: done });
    } catch (err) {
      toast({
        title: 'That didn’t work.',
        description: err instanceof Error ? err.message : undefined,
        variant: 'destructive',
      });
    } finally {
      await refetch();
      setBusy(null);
    }
  };

  const live = data?.connection?.ok === true;
  const when = data ? nextWhen(data, live) : null;
  const upcoming = data ? (showAll ? data.upcoming : data.upcoming.slice(0, SHOWN_UPCOMING)) : [];

  return (
    <AdminShell
      title="Google Business posts"
      description="Your blog posts, shared to your Google Business Profile one a day at 9 AM, newest first. Each goes once."
    >
      {isLoading || !isAdmin ? (
        <div className="flex min-h-[30vh] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-champagne-ink" aria-hidden />
        </div>
      ) : error ? (
        <ListError message={(error as Error).message} onRetry={() => refetch()} />
      ) : data ? (
        <div className="space-y-6">
          <Status data={data} />

          <div className="grid grid-cols-3 gap-3 sm:gap-4">
            <Figure label="Shared" value={String(data.posted.length)} note={data.posted.length === 1 ? 'post' : 'posts'} />
            <Figure label="To go" value={String(data.remaining)} note={data.remaining === 1 ? 'post' : 'posts'} />
            {when && <Figure label="Next" value={when.value} note={when.note} />}
          </div>

          {data.next ? (
            <NextCard next={data.next} live={live} busy={busy} act={act} />
          ) : (
            <Section icon={Megaphone} title="Next up">
              <Quiet>{data.remainingLine}</Quiet>
            </Section>
          )}

          {!data.configured && <Setup open />}

          {data.upcoming.length > 0 && (
            <Section icon={ListOrdered} title="Coming up" aside="Newest first, one a day">
              <AdminList
                label="Blog posts still to go"
                columns={[{ label: 'Post', primary: true }, { label: 'Written' }, { label: '', end: true }]}
                grid="md:grid-cols-[minmax(0,5fr)_minmax(0,1.2fr)_minmax(0,1fr)]"
                rows={upcoming.map((p) => ({
                  key: p.slug,
                  cells: [
                    <span key="t" className="font-medium text-ink">
                      {p.title}
                    </span>,
                    shortDate(p.published),
                    <button
                      key="s"
                      type="button"
                      disabled={busy !== null}
                      onClick={() => act(`skip:${p.slug}`, () => skipPost(p.slug), 'Skipped. It won’t be posted.')}
                      className={pill('outline', 'xs')}
                    >
                      Skip
                    </button>,
                  ],
                }))}
              />
              {data.upcoming.length > SHOWN_UPCOMING && (
                <div className="border-t border-gray-100 px-4 py-3 sm:px-6">
                  <button
                    type="button"
                    onClick={() => setShowAll((v) => !v)}
                    className="text-sm font-semibold text-champagne-ink hover:text-ink"
                  >
                    {showAll ? 'Show fewer' : `Show all ${data.upcoming.length}`}
                  </button>
                </div>
              )}
            </Section>
          )}

          <Section icon={History} title="Shared" aside="Newest first">
            {data.posted.length === 0 ? (
              <Quiet>Nothing has been shared yet. The first post is the one above.</Quiet>
            ) : (
              <AdminList
                label="Blog posts shared to Google"
                columns={[
                  { label: 'Post', primary: true },
                  { label: 'Shared' },
                  { label: 'How' },
                  { label: 'On Google' },
                  { label: '', end: true },
                ]}
                grid="md:grid-cols-[minmax(0,4fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,1.1fr)]"
                rows={data.posted.map((p) => ({
                  key: p.slug,
                  cells: [
                    <span key="t" className="font-medium text-ink">
                      {p.title}
                    </span>,
                    shortDate(p.day),
                    howLabel(p.how),
                    <span key="st" className={p.state === 'REJECTED' ? 'font-medium text-red-700' : undefined}>
                      {stateLabel(p.state, p.how)}
                    </span>,
                    p.searchUrl ? (
                      <a
                        key="v"
                        href={p.searchUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-sm font-semibold text-champagne-ink hover:text-ink"
                      >
                        View
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                      </a>
                    ) : null,
                  ],
                }))}
              />
            )}
          </Section>

          {data.setAside.length > 0 && (
            <Section icon={PauseCircle} title="Set aside" aside="Not in the line">
              <AdminList
                label="Blog posts skipped or refused"
                columns={[{ label: 'Post', primary: true }, { label: 'Why' }, { label: '', end: true }]}
                grid="md:grid-cols-[minmax(0,3.5fr)_minmax(0,3fr)_minmax(0,2fr)]"
                rows={data.setAside.map((p) => ({
                  key: p.slug,
                  cells: [
                    <span key="t" className="font-medium text-ink">
                      {p.title}
                    </span>,
                    <span key="w" className={p.status === 'skipped' ? 'text-gray-600' : 'text-red-700'}>
                      {p.status === 'skipped'
                        ? `You skipped it, ${shortDate(p.day)}`
                        : p.status === 'stuck'
                          ? 'Started and did not finish. Check your profile before trying again.'
                          : p.error ?? 'Google refused it.'}
                    </span>,
                    <span key="a" className="flex flex-wrap gap-2 md:justify-end">
                      {live && p.status !== 'skipped' && p.inBlog && (
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => act(`retry:${p.slug}`, () => postNow(p.slug), 'Posted to your Business Profile.')}
                          className={pill('ink', 'xs')}
                        >
                          Try again
                        </button>
                      )}
                      {p.inBlog && (
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => act(`back:${p.slug}`, () => unskipPost(p.slug), 'Back in the line.')}
                          className={pill('outline', 'xs')}
                        >
                          Put back
                        </button>
                      )}
                    </span>,
                  ],
                }))}
              />
            </Section>
          )}

          {data.configured && <Setup open={false} />}
        </div>
      ) : null}
    </AdminShell>
  );
}
