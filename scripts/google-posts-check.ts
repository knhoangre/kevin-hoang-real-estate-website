/**
 * Assertions for supabase/functions/_shared/googleBusinessPosts.ts — which blog
 * post goes to the Google Business Profile next, what it says, and what each of
 * Google's refusals means in words.
 *
 *   node scripts/google-posts-check.ts
 *
 * Node runs the TypeScript directly (type stripping, Node 23+), so this imports
 * the module the edge function runs, and reads the real blog through
 * src/data/blogFeed.ts, the same list the build publishes. Every post on the
 * site is turned into its Google post here and held to Google's rules.
 */
import {
  MAX_TEXT,
  PROFILE_TITLE,
  SEND_HOUR,
  SIGN_OFF,
  SITE_URL,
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
  trimAtWord,
  type FeedPost,
} from '../supabase/functions/_shared/googleBusinessPosts.ts';
import { AGENT, clockAt } from '../supabase/functions/_shared/showingReminders.ts';
import { blogFeed } from '../src/data/blogFeed.ts';
import { blogPosts } from '../src/data/blogData.ts';
import { SITE } from '../src/lib/siteConfig.ts';

let failures = 0;
const is = (actual: unknown, expected: unknown, label: string) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    console.log(`ok   ${label}`);
  } else {
    console.error(`FAIL ${label} (got ${a}, expected ${e})`);
    failures += 1;
  }
};

/* ---- mirrors ----------------------------------------------------------- */

is(SITE_URL, SITE.origin, 'SITE_URL is SITE.origin');
is(PROFILE_TITLE, SITE.name, 'the profile name is SITE.name, character for character');
is(AGENT.brokerage, SITE.brokerage, 'the brokerage on every post is SITE.brokerage');
is(SIGN_OFF, `${SITE.agentName} · ${SITE.brokerage}`, 'every post signs off with Kevin and the brokerage');

/* ---- the published list ------------------------------------------------ */

// Through JSON, exactly as the edge function receives it from the site.
const feed = readFeed(JSON.parse(JSON.stringify(blogFeed())));
is(feed?.length, blogPosts.length, 'every blog post is in the published list, and survives reading');
is(
  feed?.every((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.published)),
  true,
  'every post has a date the queue can sort'
);
is(readFeed({ nope: [] }), null, 'something that is not the list is refused whole');
is(
  readFeed({
    posts: [
      { slug: 'a', title: 'A', excerpt: 'x', image: '', published: '2026-01-01' },
      { slug: 'a', title: 'A again', excerpt: 'x', image: '', published: '2026-01-02' },
      { slug: 'b', title: '', excerpt: 'x', image: '', published: '2026-01-01' },
      { slug: 'c', title: 'C', excerpt: 'x', image: '', published: 'January 1, 2026' },
    ],
  })?.map((p) => p.slug),
  ['a'],
  'an entry missing a field, or a slug seen twice, is left out'
);

/* ---- every real post, as Google would get it --------------------------- */

const posts = feed ?? [];
const problems = posts.flatMap((p) => {
  const text = postText(p);
  const wrong: string[] = [];
  if (text.length > MAX_TEXT) wrong.push(`${text.length} characters`);
  if (!text.startsWith(p.title.trim())) wrong.push('does not start with its title');
  if (!text.endsWith(SIGN_OFF)) wrong.push('does not end with the brokerage line');
  const contact = contactProblem(text);
  if (contact) wrong.push(`holds ${contact}`);
  const photo = photoUrl(p.image);
  if (!photo || !photo.includes('fm=jpg') || photo.includes('auto=') || !photo.includes('w=1200') || !photo.includes('h=900')) {
    wrong.push(`photo ${photo}`);
  }
  return wrong.length ? [`${p.slug}: ${wrong.join(', ')}`] : [];
});
is(problems, [], `all ${posts.length} posts: within ${MAX_TEXT} characters, title first, brokerage last, no contact details, a JPEG photo`);

const sample = posts.find((p) => p.slug === 'connecticut-vs-massachusetts-taxes') as FeedPost;
const body = localPost(sample, true);
is(body.topicType, 'STANDARD', 'a post is a standard update');
is(body.callToAction, { actionType: 'LEARN_MORE', url: `${SITE.origin}/blog/connecticut-vs-massachusetts-taxes?utm_source=google-business&utm_medium=post` }, 'its button is Learn more, to the full post, tagged for the visitors page');
is(body.media?.[0]?.mediaFormat, 'PHOTO', 'with the post’s photo');
is('media' in localPost(sample, false), false, 'and none when asked to post without it');
is(postText(sample).split('\n\n').length, 3, 'title, excerpt and brokerage line, each its own paragraph');

/* ---- the photo --------------------------------------------------------- */

const shapes = [
  'https://images.unsplash.com/photo-1?auto=format&fit=crop&w=800&h=500&q=70',
  'https://images.unsplash.com/photo-1?auto=format&fit=crop&w=800&h=500',
  'https://images.unsplash.com/photo-1?auto=format&fit=crop&w=400&q=80',
];
is(
  shapes.map(photoUrl),
  shapes.map(() => 'https://images.unsplash.com/photo-1?fm=jpg&fit=crop&w=1200&h=900&q=80'),
  'all three Unsplash shapes in the blog come out as one 1200x900 JPEG'
);
is(photoUrl('/og-image.jpg'), `${SITE.origin}/og-image.jpg`, 'a picture on the site is given with its address');
is(photoUrl('http://example.com/a.jpg'), null, 'a picture not on https is not offered');
is(photoUrl(''), null, 'nor is no picture');

/* ---- what counts as contact details ------------------------------------ */

is(contactProblem('Call (860) 682-2251 today'), 'a phone number', 'a phone number is caught');
is(contactProblem('Call 860-682-2251'), 'a phone number', 'with dashes too');
is(contactProblem('Write to kevin@example.com'), 'an email address', 'an email address is caught');
is(contactProblem('Follow @knhoangre'), 'a social media handle', 'a handle is caught');
is(contactProblem('See mass.gov for the rule'), 'a web address', 'a web address is caught');
is(contactProblem('Between 2025 and 2026, rates of 6.5% and a $1,250,000 sale'), null, 'years, rates and prices are not phone numbers');
is(contactProblem('A 1031 exchange, Chapter 40B and Title 5'), null, 'nor are the numbers a real estate post is full of');

/* ---- trimming ---------------------------------------------------------- */

is(trimAtWord('one two three four', 100), 'one two three four', 'text that fits is left alone');
is(trimAtWord('one two three four', 12), 'one two…', 'text that does not is cut at a word');
const long = postText({ title: 'T', excerpt: 'word '.repeat(600) });
is(long.length <= MAX_TEXT && long.endsWith(SIGN_OFF), true, 'a very long excerpt is cut, and the brokerage line survives');

/* ---- the queue --------------------------------------------------------- */

const f = (slug: string, published: string): FeedPost => ({ slug, title: slug, excerpt: 'x', image: '', published });
const mini = [f('b', '2026-11-06'), f('c', '2026-11-06'), f('a', '2026-11-05'), f('old', '2024-01-01')];

is(queue(mini, []).map((p) => p.slug), ['b', 'c', 'a', 'old'], 'newest first, and posts of one date in the blog’s order');
is(queue(mini, [{ slug: 'b' }, { slug: 'a' }]).map((p) => p.slug), ['c', 'old'], 'anything with a row, posted, skipped or refused, is out of the line');
is(
  queue([f('new', '2026-12-20'), ...mini], [{ slug: 'b' }]).map((p) => p.slug)[0],
  'new',
  'a post published later jumps to the front'
);
is(queue(mini, mini.map((p) => ({ slug: p.slug }))), [], 'when everything is shared, nothing is next');
is(queue(posts, [])[0]?.slug, blogPosts[0].slug, 'on the real blog, the first post to go is its newest');

is(postedOn([{ status: 'posted', day: '2026-12-17' }], '2026-12-17'), true, 'a post that went out today counts, however it went');
is(postedOn([{ status: 'skipped', day: '2026-12-17' }, { status: 'failed', day: '2026-12-17' }], '2026-12-17'), false, 'a skip or a refusal does not');
is(postedOn([{ status: 'posted', day: '2026-12-16' }], '2026-12-17'), false, 'nor does yesterday’s');

const t = Date.parse('2026-12-17T14:30:00Z');
is(isStuck({ status: 'posting', updated_at: '2026-12-17T14:00:00Z' }, t), true, 'a post started half an hour ago and never settled is stuck');
is(isStuck({ status: 'posting', updated_at: '2026-12-17T14:25:00Z' }, t), false, 'one started five minutes ago is still going');
is(canRetry({ status: 'failed', updated_at: '2026-12-17T14:29:00Z' }, t), true, 'a refused post may be tried again');
is(canRetry({ status: 'posted', updated_at: '2026-12-01T14:00:00Z' }, t), false, 'a posted one may not, ever');
is(canRetry({ status: 'skipped', updated_at: '2026-12-01T14:00:00Z' }, t), false, 'nor a skipped one, until it is put back');

/* ---- 9 AM in Boston ---------------------------------------------------- */

is(SEND_HOUR, 9, 'the post goes at 9');
is(clockAt(Date.parse('2026-07-15T13:00:00Z')).hour, 9, 'in summer the 13:00 UTC run is 9 AM in Boston');
is(clockAt(Date.parse('2026-07-15T14:00:00Z')).hour, 10, 'and the 14:00 run does nothing');
is(clockAt(Date.parse('2026-12-17T14:00:00Z')).hour, 9, 'in winter the 14:00 UTC run is 9 AM');
is(clockAt(Date.parse('2026-12-17T13:00:00Z')).hour, 8, 'and the 13:00 run does nothing');

/* ---- which profile ----------------------------------------------------- */

const loc = (n: number, title: string) => ({ account: 'accounts/1', location: `locations/${n}`, title });
is(pickLocation([loc(5, 'Anything')]), { path: 'accounts/1/locations/5', title: 'Anything' }, 'one profile is the profile');
is(pickLocation([loc(5, 'Other'), loc(6, SITE.name)]), { path: 'accounts/1/locations/6', title: SITE.name }, 'of several, the one with the site’s name');
is('problem' in pickLocation([loc(5, 'A'), loc(6, 'B')]), true, 'of several with no such name, none is guessed');
is(pickLocation([loc(5, 'A'), loc(6, 'B')], 'locations/5'), { path: 'accounts/1/locations/5', title: 'A' }, 'GBP_LOCATION chooses');
is(pickLocation([loc(5, 'A'), loc(6, 'B')], '6'), { path: 'accounts/1/locations/6', title: 'B' }, 'by its number alone too');
is('problem' in pickLocation([loc(5, 'A')], '9'), true, 'and naming one that is not there is an error, not the other one');
is('problem' in pickLocation([]), true, 'an account with no profile says so');

/* ---- Google's refusals, in words --------------------------------------- */

const kind = (status: number, body: unknown, during: 'post' | 'setup' = 'setup') => {
  const p = explainGoogleError(status, body, during);
  return [p.kind, p.tellKevin];
};
is(kind(400, { error: 'invalid_grant' }), ['connection', true], 'a revoked or expired sign-in needs Kevin');
is(kind(401, { error: 'invalid_client' }), ['connection', true], 'so does a wrong client ID');
is(
  kind(429, {
    error: {
      code: 429,
      status: 'RESOURCE_EXHAUSTED',
      message: "Quota exceeded for quota metric 'Requests' and limit 'Requests per minute'",
      details: [{ reason: 'RATE_LIMIT_EXCEEDED', metadata: { quota_limit_value: '0' } }],
    },
  }),
  ['waiting', false],
  'a quota of zero is Google not having approved access yet, and no email'
);
is(kind(429, { error: { status: 'RESOURCE_EXHAUSTED' } }), ['waiting', false], 'a 429 that does not say its limit is read the same way');
is(kind(429, { error: { details: [{ reason: 'RATE_LIMIT_EXCEEDED', metadata: { quota_limit_value: '300' } }] } }), ['temporary', false], 'a real limit is a bad moment');
const disabled = explainGoogleError(
  403,
  { error: { status: 'PERMISSION_DENIED', details: [{ reason: 'SERVICE_DISABLED', metadata: { service: 'mybusinessbusinessinformation.googleapis.com' } }] } },
  'setup'
);
is([disabled.kind, disabled.message.includes('My Business Business Information API')], ['connection', true], 'an API switched off is named');
is(kind(403, { error: { status: 'PERMISSION_DENIED', message: 'The caller does not have permission' } }), ['connection', true], 'a sign-in that may not manage the profile needs Kevin');
is(kind(503, null), ['temporary', false], 'Google having a bad moment is tried again tomorrow, quietly');
is(kind(0, null), ['temporary', false], 'so is no answer at all');
is(kind(400, { error: { message: 'Invalid argument' } }, 'post'), ['post', true], 'a 400 to the post itself is about the post');
is(kind(400, { error: { message: 'Invalid argument' } }, 'setup'), ['connection', true], 'a 400 anywhere else is not');
is(
  explainGoogleError(400, { error: { message: 'Request contains an invalid argument.' } }, 'post').message,
  'Google refused this post: Request contains an invalid argument.',
  'and says what Google said'
);

/* ---- the page's sentences ---------------------------------------------- */

is(remainingLine(127), '127 posts to go: about 4 months at one a day.', 'the backlog in months');
is(remainingLine(12), '12 posts to go: 12 days at one a day.', 'a short line in days');
is(remainingLine(1), '1 post to go.', 'one left');
is(remainingLine(0).startsWith('Every blog post has been shared'), true, 'none left');

const run = (outcome: string, extra: Record<string, unknown> = {}) =>
  ({ day: '2026-12-17', outcome, slug: 'mold', error: null, ran_at: '2026-12-17T14:00:05Z', ...extra }) as Parameters<typeof runLine>[0];
is(runLine(run('posted'), 'Mold in Massachusetts Homes', '2026-12-17', '2026-12-16'), 'This morning: posted “Mold in Massachusetts Homes”.', 'a post that went');
is(runLine(run('posted'), null, '2026-12-18', '2026-12-17'), 'Yesterday morning: posted “mold”.', 'yesterday’s, by its slug when it has left the blog');
is(runLine(run('waiting'), null, '2026-12-20', '2026-12-19'), 'On Dec 17: not posted, because Google has not approved API access yet.', 'an older morning by its date');
is(
  runLine(run('failed', { error: 'Google did not accept the sign-in.' }), null, '2026-12-17', '2026-12-16'),
  'This morning: not posted. Google did not accept the sign-in.',
  'a failure says why'
);
for (const outcome of ['running', 'posted', 'already_posted', 'nothing_new', 'waiting', 'failed']) {
  const line = runLine(run(outcome), null, '2026-12-17', '2026-12-16');
  is(/undefined|null|NaN/.test(line), false, `the ${outcome} sentence has no gaps`);
}

const email = noticeEmail('Today’s Google Business post did not go out', ['A <b>reason</b> & more.']);
is(email.html.includes('A &lt;b&gt;reason&lt;/b&gt; &amp; more.'), true, 'the email escapes what it is given');
is(email.text.includes('/admin/google-posts'), true, 'and sends Kevin to the page');
is(postLink('a-post'), `${SITE.origin}/blog/a-post?utm_source=google-business&utm_medium=post`, 'every link is tagged the same way');

if (failures > 0) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log('\nAll checks passed.');
