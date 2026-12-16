/**
 * Assertions for Send listings: what the text and the email say about a home, and
 * what the page does with whatever gets pasted into its field.
 *
 *   node scripts/send-listings-check.ts
 *
 * Node runs the TypeScript directly (type stripping, Node 23+), so this imports
 * the modules the page and the edge function run rather than copies of them.
 */
import { pageUrl } from '../supabase/functions/_shared/listingPage.ts';
import {
  availabilityNote,
  isTextStyle,
  leftOutNotice,
  numbersOf,
  peopleOf,
  renderEmailText,
  renderHtml,
  renderText,
  savedAddress,
  subjectFor,
} from '../supabase/functions/_shared/listingSend.ts';
import type { EmailListing } from '../supabase/functions/_shared/listingEmail.ts';
import {
  BLANK_CRITERIA,
  codesFor,
  criteriaFrom,
  criteriaLine,
  featureFilter,
  featureLine,
  isBlankCriteria,
  parseAmount,
  shortMoney,
  STYLE_CHOICES,
  typesFor,
} from '../src/lib/listingFinder.ts';
import { IDX_CODES } from '../src/lib/idx-codes.ts';
import { MA_TOWNS } from '../src/lib/maTowns.ts';
import { isMaTown, matchTowns, resolveTown, TOWN_ALIASES } from '../src/lib/townSearch.ts';
import { SITE } from '../src/lib/siteConfig.ts';
import {
  MAX_HOMES,
  NOT_AVAILABLE,
  NO_CLIENT,
  clientContact,
  clientName,
  clientsFrom,
  draftKey,
  draftProblem,
  feedIsStale,
  homesFrom,
  mlsNumbersIn,
  nextPeople,
  openedLine,
  placesLine,
  withHomes,
  type GroupableSend,
  type SendHome,
  type StoredPerson,
} from '../src/lib/listingSend.ts';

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
const has = (text: string, part: string, label: string) => is(text.includes(part), true, label);
const lacks = (text: string, part: string, label: string) => is(text.includes(part), false, label);

const home = (over: Partial<EmailListing> = {}): EmailListing => ({
  mls_number: '73568135',
  address: '170 Gore St Unit 417',
  town: 'Cambridge',
  state: 'MA',
  zip: '02141',
  status: 'ACT',
  prop_type: 'CC',
  list_price: 799000,
  bedrooms: 2,
  full_baths: 1,
  half_baths: 0,
  living_area: 900,
  photo_count: 12,
  office_name: 'Compass',
  ...over,
});

/* ---- The text ----------------------------------------------------------- */

const one = renderText(['Tammy Nguyen'], null, [home()]);
is(
  one.split('\n'),
  [
    'Hi Tammy, here is a home you may be interested in:',
    '',
    '170 Gore St Unit 417, Cambridge, MA 02141',
    '$799,000 · 2 bed · 1 full bath · 900 sq ft',
    'https://www.kevinhoang.co/search/170-Gore-St-Unit-417-Cambridge-MA-02141-73568135',
    '',
    'Let me know if you would like to see it.',
  ],
  'one home, one person: the whole text, address, number and link'
);
lacks(one, 'utm_', 'a text carries no tracking, since every character is on screen');
lacks(one, 'Listed by', 'a text does not name the listing office (Kevin, 2026-10-30)');
lacks(one, 'MLS ', 'or carry an MLS number line (the same day)');
lacks(one, 'LPT Realty', 'and has no signature, since it comes from his own phone');

const two = renderText(
  ['Tammy Nguyen', 'Matthew Nguyen'],
  'These just came on.',
  [home(), home({ mls_number: '73111111', address: '9 Oak Ave', town: 'Newton', zip: '02458' })]
);
has(two, 'Hi Tammy and Matthew, here are 2 homes you may be interested in:\n\nThese just came on.', 'a couple is greeted by first names, the note under it');
is(two.indexOf('170 Gore St') < two.indexOf('9 Oak Ave'), true, 'the homes stay in the order Kevin added them');
has(two, 'Let me know if you would like to see any of them.', 'the closing counts the homes');

is(
  renderText([], null, [home()]).split('\n')[0],
  'Hi, here is a home you may be interested in:',
  'with nobody on it the text still opens properly, for pasting into a chat'
);

const rental = renderText(['Sam Lee'], null, [home({ prop_type: 'RN', list_price: 3200 })]);
has(rental, '$3,200/mo', 'a rental reads as a monthly rent');

const plain = renderEmailText(['Sam Lee'], null, [home()]);
has(plain, 'MLS 73568135 · Listing courtesy of Compass', "an email's plain-text part keeps the office, like its card");
has(plain, 'Cheers,\nKevin Hoang\nRealtor®, LPT Realty\n(860) 682-2251', 'and the signature');
has(plain, 'utm_source=send-listings', 'and is tracked like the HTML');
has(
  renderEmailText(['Sam Lee'], null, [home({ office_name: null })]),
  '\nMLS 73568135\n',
  'an unknown office is left out, not printed blank'
);

const sparse = renderText(['Sam Lee'], null, [
  home({ bedrooms: null, full_baths: null, living_area: null, list_price: null }),
]);
has(sparse, '\nPrice on request\n', 'what the feed does not have is left out');

/* ---- A home that cannot be walked into ----------------------------------- */

is(availabilityNote('ACT'), null, 'an active listing says nothing extra');
is(availabilityNote('PCG'), null, 'nor does a price change');
is(availabilityNote('uag '), 'Under agreement', 'under agreement is said');
is(availabilityNote('CTG'), 'Contingent', 'contingent is said');
is(availabilityNote('SLD'), 'Sold', 'sold is said');
is(availabilityNote('RNT'), 'Rented', 'rented is said');
is(availabilityNote(null), null, 'no status says nothing');
has(
  renderText(['Sam Lee'], null, [home({ status: 'UAG' })]),
  '900 sq ft · Under agreement',
  'the text says so beside the facts'
);
is(
  ['CTG', 'UAG', 'SLD', 'RNT', 'ACT', 'NEW'].every(
    (code) => NOT_AVAILABLE.has(code) === (availabilityNote(code) !== null)
  ),
  true,
  'the page and the function agree about which statuses those are'
);

/* ---- The subject and the email ------------------------------------------- */

is(
  subjectFor([home()]),
  'A home you may be interested in: 170 Gore St Unit 417, Cambridge',
  'a one-home subject names the home'
);
is(subjectFor([home(), home()]), '2 homes you may be interested in', 'several are counted');

const email = renderHtml(['Tammy Nguyen'], 'Near <the> park & school', [home()]);
has(email, 'Hi Tammy,', 'the email greets by first name');
has(email, 'Near &lt;the&gt; park &amp; school', 'the note is escaped');
lacks(email, 'Near <the>', 'and not interpolated raw');
has(email, 'utm_source=send-listings', 'the email is tracked, so GA4 can count who came back');
has(email, 'Listing courtesy of Compass', 'the card names the listing office');
has(email, 'LPT Realty', 'the brokerage is named, as 254 CMR 3.00 asks');
has(email, 'https://www.kevinhoang.co/email/kevin-hoang.jpg', 'the signature has his photo');
has(email, 'alt="Kevin Hoang"', 'and a name for it when images are blocked');
has(email, '(860) 682-2251', 'the phone, as SITE has it');
has(email, 'tel:+18606822251', 'tappable');
has(email, 'knhoangre@gmail.com', 'the email');
has(email, 'https://www.facebook.com/knhoangre/', 'and the profiles');
has(email, 'https://www.kevinhoang.co/email/icon-phone.png', 'with an icon beside each line');
has(email, 'alt="Google"', 'and names for the profile icons when images are blocked');
has(email, '.sig-photo', 'and a smaller photo for the narrowest phones');
has(email, 'Cheers,', 'it signs off the way he does');
lacks(email, 'Reply to this email or text me', 'and no longer asks them to reply or text (Kevin, 2026-10-30)');
has(email, 'Here is a home you may be interested in.', 'the sentence starts with a capital');
has(email, 'If you would rather not get listings from me', 'there is a way to say stop');
has(renderHtml([], null, [home(), home()]), 'Hi,<br />', 'nobody named in an email still reads properly');

/* ---- One link to the client's own page (Kevin, 2026-12-09) ---------------- */

const PAGE = pageUrl('Ab12Cd34Ef56Gh78');
is(PAGE, 'https://www.kevinhoang.co/picks?k=Ab12Cd34Ef56Gh78', "the page's address is /picks with the key, and nothing else");

const paged = renderText(
  ['Tammy Nguyen'],
  'These just came on.',
  [
    home(),
    home({ mls_number: '73111111', address: '9 Oak Ave', town: 'Newton', zip: '02458', status: 'UAG', list_price: 985000 }),
    home({ mls_number: '73222222', address: '4 Elm St', town: 'Waltham', prop_type: 'RN', list_price: 3200 }),
  ],
  PAGE
);
is(
  paged.split('\n'),
  [
    'Hi Tammy, here are 3 homes you may be interested in:',
    '',
    'These just came on.',
    '',
    '170 Gore St Unit 417, Cambridge · $799,000',
    '9 Oak Ave, Newton · $985,000 · Under agreement',
    '4 Elm St, Waltham · $3,200/mo',
    '',
    "They're all on one page, with a map of the T, buses and highways:",
    'https://www.kevinhoang.co/picks?k=Ab12Cd34Ef56Gh78',
    '',
    'Let me know if you would like to see any of them.',
  ],
  'the page text: a line per home, then one link, in the order Kevin approved'
);
is((paged.match(/https:\/\//g) ?? []).length, 1, 'one link, however many homes');
lacks(paged, 'utm_', 'and no tracking on it either');
lacks(paged, '/search/', "the homes' own links are left to the page");
has(
  renderText([], null, [home()], PAGE),
  "\nIt's on its own page, with a map of the T, buses and highways:\n",
  'one home says so in the singular'
);
is(
  renderText(['Tammy Nguyen'], null, [home()]),
  one,
  'without a page link the text is exactly what it always was'
);

const pagedEmail = renderHtml(['Tammy Nguyen'], null, [home(), home()], PAGE);
has(pagedEmail, 'href="https://www.kevinhoang.co/picks?k=Ab12Cd34Ef56Gh78"', 'the email links to the page');
has(pagedEmail, 'See them all on a map', 'with a button that says what it is');
is(
  pagedEmail.indexOf('See them all on a map') < pagedEmail.indexOf('View this home'),
  true,
  'above the cards, which stay'
);
lacks(renderHtml(['Tammy Nguyen'], null, [home()]), '/picks', 'an email with no page link has no button');
has(
  renderEmailText(['Tammy Nguyen'], null, [home()], PAGE),
  'See it on a map, with the T, buses and highways:\nhttps://www.kevinhoang.co/picks?k=Ab12Cd34Ef56Gh78',
  "the email's plain-text part carries the link too"
);
is(isTextStyle('page') && isTextStyle('homes'), true, 'the two text styles are accepted');
is(isTextStyle('all') || isTextStyle(undefined), false, 'and nothing else is');

/* ---- What a stored row holds --------------------------------------------- */

is(
  numbersOf([{ mlsNumber: '73568135' }, { mlsNumber: 'x' }, null, { mlsNumber: '73568135' }, { mlsNumber: '73111111' }]),
  ['73568135', '73111111'],
  'only real numbers, once each, in order'
);
is(numbersOf({ mlsNumber: '73568135' }), [], 'a row that is not a list gives nothing rather than throwing');
is(
  peopleOf([{ name: ' Sam ', email: ' ' }, { name: '' }, 'x']),
  [{ name: 'Sam', email: null }],
  'people are read defensively'
);
is(savedAddress([{ mlsNumber: '1', address: '12 Elm St' }], '1'), '12 Elm St', 'the saved address names a home');
is(savedAddress([], '73568135'), 'MLS 73568135', 'or its number, when there is none');
is(leftOutNotice([]), null, 'nothing left out, nothing said');
is(
  leftOutNotice(['12 Elm St']),
  '12 Elm St is no longer in the MLS feed, so it is not in this message.',
  'one home left out'
);
is(
  leftOutNotice(['12 Elm St', '9 Oak Ave', '3 Pine Rd']),
  '12 Elm St, 9 Oak Ave and 3 Pine Rd are no longer in the MLS feed, so they are not in this message.',
  'several left out'
);

/* ---- What gets pasted ---------------------------------------------------- */

is(mlsNumbersIn('73568135'), ['73568135'], 'a number');
is(mlsNumbersIn('73568135, 73111111\n73222222\t73333333'), ['73568135', '73111111', '73222222', '73333333'], 'any separator');
is(mlsNumbersIn('73568135 73568135'), ['73568135'], 'the same number twice is one');
is(mlsNumbersIn('MLS# 73568135'), ['73568135'], 'copied out of an email');
is(
  mlsNumbersIn('https://www.kevinhoang.co/search/170-Gore-St-Unit-417-Cambridge-MA-02141-73568135?utm_source=email'),
  ['73568135'],
  "one of this site's own links gives its number, not its ZIP"
);
is(mlsNumbersIn('170 Gore St Unit 417, Cambridge, MA 02141'), [], 'an address has no number in it, so it is treated as typing');
is(mlsNumbersIn('860-682-2251'), [], 'a phone number with its dashes is not one');
is(mlsNumbersIn(''), [], 'nothing');

/* ---- Adding homes -------------------------------------------------------- */

const sendHome = (mlsNumber: string, address: string | null = '12 Elm St', town: string | null = 'Newton'): SendHome => ({
  mlsNumber,
  address,
  town,
  state: 'MA',
  zip: '02458',
  listPrice: 500000,
  status: 'ACT',
  propType: 'SF',
});

is(
  withHomes([sendHome('1')], [sendHome('1'), sendHome('2')]).homes.map((h) => h.mlsNumber),
  ['1', '2'],
  'a home already there is not added twice'
);
const full = Array.from({ length: MAX_HOMES }, (_, i) => sendHome(String(i)));
is(withHomes(full, [sendHome('new')]).dropped.map((h) => h.mlsNumber), ['new'], 'past the ceiling is reported, not silently lost');

is(
  homesFrom([{ mlsNumber: '73568135', address: ' 12 Elm St ', listPrice: 500000 }, { address: 'no number' }, null, 'x']),
  [{ mlsNumber: '73568135', address: '12 Elm St', town: null, state: null, zip: null, listPrice: 500000, status: null, propType: null }],
  'a stored home is read defensively, and one with no number is not a home'
);
is(homesFrom({ mlsNumber: '1' }), [], 'a column that is not a list gives nothing rather than throwing');

/* ---- Whether the feed can be trusted ------------------------------------- */

const NOW = Date.parse('2026-10-30T22:00:00Z');
is(feedIsStale('2026-10-30T20:00:00Z', NOW), false, 'a feed that loaded two hours ago is fine');
is(feedIsStale('2026-10-19T12:50:00Z', NOW), true, 'a feed last good eleven days ago says so');

/* ---- Each client's own ---------------------------------------------------- */

const who = (id: string, name: string, more: Partial<StoredPerson> = {}): StoredPerson => ({
  id,
  name,
  email: null,
  phone: null,
  contactId: null,
  ...more,
});
let day = 0;
const sent = (id: string, people: StoredPerson[], homes = ['1']): GroupableSend => {
  day += 1;
  return {
    id,
    people,
    homes: homes.map((n) => sendHome(n)),
    createdAt: `2026-10-${String(day).padStart(2, '0')}T12:00:00Z`,
    sentAt: null,
  };
};
const ids = (client: { sends: GroupableSend[] }) => client.sends.map((s) => s.id);

const tammy = { email: 'tammy@example.com' };
let grouped = clientsFrom([
  sent('a', [who('p1', 'Tammy Nguyen', tammy)]),
  sent('b', [who('p2', 'Tammy Nguyen', { email: 'TAMMY@example.com ' })]),
]);
is(grouped.length, 1, 'two messages to one email are one client');
is(ids(grouped[0]), ['b', 'a'], 'with the newest message first');
is(grouped[0].key, 'p1', 'keyed on the first person on the oldest message');

grouped = clientsFrom([
  sent('a', [who('p1', 'Sam Lee', { contactId: 5, email: 'old@example.com' })]),
  sent('b', [who('p2', 'Sam Lee', { contactId: 5, email: 'new@example.com' })]),
]);
is(grouped.length, 1, 'a corrected email stays one client through their CRM contact');
is(grouped[0].emails, ['new@example.com', 'old@example.com'], 'and both addresses are shown, newest first');

grouped = clientsFrom([
  sent('a', [who('p1', 'Sam Lee', { phone: '617-555-0100' })]),
  sent('b', [who('p2', 'Sam Lee', { phone: '(617) 555-0100' })]),
  sent('c', [who('p3', 'Sam Lee', { phone: '+1 617 555 0100' })]),
]);
is(grouped.length, 1, 'one phone number written three ways is one client');
is(grouped[0].phones.length, 1, 'and shows once');

grouped = clientsFrom([
  sent('a', [who('p1', 'Tammy Nguyen', tammy), who('p2', 'Matthew Nguyen', { phone: '617-555-0142' })]),
  sent('b', [who('p3', 'Matthew Nguyen', { phone: '617-555-0142' })]),
  sent('c', [who('p4', 'Tammy Nguyen', tammy)]),
]);
is(grouped.length, 1, 'a couple is one client, whichever of them a later message is for');
is(clientName(grouped[0]), 'Tammy Nguyen & Matthew Nguyen', 'named together');
is(clientContact(grouped[0]), 'tammy@example.com · 617-555-0142', 'with everything that reaches them');

grouped = clientsFrom([
  sent('a', [who('p1', 'Tammy Nguyen', tammy)]),
  sent('b', [who('p2', 'Sam Lee', { email: 'sam@example.com' })]),
]);
is(grouped.length, 2, 'two different people are two clients');
is(grouped[0].names, ['Sam Lee'], 'whoever had something happen last comes first');

grouped = clientsFrom([
  sent('a', [who('p1', 'Linh Tran', { email: 'family@example.com' })]),
  sent('b', [who('p2', 'David Tran', { email: 'family@example.com' })]),
]);
is(grouped.length, 1, 'two people sharing an email are one client');
is(clientName(grouped[0]), 'David Tran & Linh Tran', 'and neither name is lost');

grouped = clientsFrom([
  sent('a', [who('p1', 'Marcus')]),
  sent('b', [who('p2', 'marcus ')]),
]);
is(grouped.length, 1, 'a Zillow client with only a name is matched by it');

grouped = clientsFrom([
  sent('a', [who('p1', 'Sam Lee')]),
  sent('b', [who('p2', 'Sam Lee', { email: 'sam@example.com' })]),
]);
is(grouped.length, 1, 'a name alone joins somebody with details of that name');

grouped = clientsFrom([
  sent('a', [who('p1', 'Sam Lee', { email: 'one@example.com' })]),
  sent('b', [who('p2', 'Sam Lee', { email: 'two@example.com' })]),
]);
is(grouped.length, 2, 'two people with one name and different details stay apart');

grouped = clientsFrom([
  sent('a', [who('p1', 'Tammy', tammy)]),
  sent('b', [who('p2', 'Tammy Nguyen', tammy)]),
]);
is(grouped[0].names, ['Tammy Nguyen'], 'a first name is not a second person once the full one is known');

grouped = clientsFrom([
  sent('a', []),
  sent('b', [who('p1', 'Tammy Nguyen', tammy)]),
  sent('c', []),
]);
is(grouped.map((c) => c.key), ['p1', NO_CLIENT], 'messages with nobody on them are together, and last');
is(clientName(grouped[1]), 'No client named', 'and say so');
is(clientContact(grouped[1]), '', 'with nothing to reach');
is(nextPeople(grouped[1]), [], 'and nobody to start the next one with');

grouped = clientsFrom([
  sent('a', [who('p1', 'Tammy Nguyen', tammy), who('p2', 'Matthew Nguyen')], ['1', '2']),
  sent('b', [who('p3', 'Tammy Nguyen', tammy)], ['2', '3']),
]);
is(nextPeople(grouped[0]).map((p) => p.id), ['p3'], 'the next message starts with whoever was on the last');
is(grouped[0].homeCount, 3, 'a home sent twice counts once');

const early = { ...sent('a', [who('p1', 'Tammy Nguyen', tammy)]), sentAt: '2026-12-25T12:00:00Z' };
const late = sent('b', [who('p2', 'Sam Lee', { email: 'sam@example.com' })]);
grouped = clientsFrom([early, late]);
is(grouped[0].names, ['Tammy Nguyen'], 'an email going counts as something happening');
is(grouped[0].lastAt, '2026-12-25T12:00:00Z', 'and is what the list shows');
is(clientsFrom([]), [], 'no messages, no clients');

/* ---- Whether it can be saved, and whether it has changed ------------------ */

const person = (name: string, email = '', phone = '') => ({ id: 'a', name, email, phone });

is(draftProblem([], []), 'Add at least one home.', 'a home is the one thing required');
is(draftProblem([], [sendHome('1')]), null, 'nobody on it is fine');
is(draftProblem([person('')], [sendHome('1')]), null, 'nor does a blank row count as somebody');
is(draftProblem([person('', 'a@b.co')], [sendHome('1')]), 'Everyone on the message needs a name.', 'an address with no name');
is(draftProblem([person('Sam', 'not-an-email')], [sendHome('1')]), 'Check the email address for Sam.', 'a mistyped email is caught here, not by a bounced send');
is(draftProblem([person('Sam', 'sam@example.com')], [sendHome('1')]), null, 'a good one passes');

const key = draftKey([person('Sam', 'Sam@Example.com')], [sendHome('1')], 'Hello');
is(draftKey([person(' Sam ', ' sam@example.com ')], [sendHome('1')], ' Hello '), key, 'what the database tidies is not a change');
is(draftKey([person('Sam', 'sam@example.com'), { ...person(''), id: 'b' }], [sendHome('1')], 'Hello'), key, 'nor is a spare blank row');
is(draftKey([person('Sam', 'sam@example.com')], [sendHome('2')], 'Hello') === key, false, 'a different home is');
is(draftKey([person('Sam', 'sam@example.com')], [sendHome('1')], 'Hi') === key, false, 'and so is a different note');

/* ---- What Kevin sees about their page ---- */

const stamp = (iso: string) => `at ${iso.slice(11, 16)}`;
is(openedLine(0, null, stamp), 'Not opened yet', 'a page nobody has opened');
is(openedLine(0, '2026-12-09T19:42:00Z', stamp), 'Not opened yet', 'a time with no count is not an open');
is(openedLine(1, '2026-12-09T19:42:00Z', stamp), 'Opened once, at 19:42', 'once');
is(openedLine(3, '2026-12-09T19:42:00Z', stamp), 'Opened 3 times · last at 19:42', 'three times, and the last of them');
is(placesLine([]), null, 'no places, no line');
is(
  placesLine([
    { label: 'Work', address: '55 Fruit St, Boston, MA 02114' },
    { label: ' ', address: '1 Main St, Newton' },
  ]),
  'Work: 55 Fruit St, Boston, MA 02114 · 1 Main St, Newton',
  'places as the client named them, and the address alone when they did not'
);

/* ---- In Vietnamese ------------------------------------------------------- */

const viPage = renderText(
  ['Tammy Nguyen', 'Matthew'],
  null,
  [home(), home({ mls_number: '1234567', status: 'CTG', list_price: null })],
  'https://kevinhoang.co/picks?k=abc',
  'vi'
).split('\n');
is(viPage[0], 'Chào Tammy và Matthew, đây là 2 căn nhà anh/chị có thể quan tâm:', 'the text greets both, by first name, as anh/chị');
is(viPage[3], '170 Gore St Unit 417, Cambridge · Giá liên hệ · Đã nhận lời mua, còn điều kiện', 'no price and a contingent status, in Vietnamese');
is(viPage[viPage.length - 1], 'Anh/chị muốn đi xem căn nào thì cứ báo nhé.', 'and it ends asking which to see');
lacks(viPage.join('\n'), 'tôi', 'no first-person pronoun: Kevin is named instead');
const viRental = renderText(['Tammy'], null, [home({ prop_type: 'RN', list_price: 3200, half_baths: 1 })], null, 'vi');
has(viRental, 'Chào Tammy, đây là một căn nhà anh/chị có thể quan tâm:', 'one home is "một căn nhà"');
has(viRental, '$3,200/tháng · 2 phòng ngủ · 1 phòng tắm, 1 phòng vệ sinh · 900 sq ft', 'a rent is per tháng, and a half bath is a phòng vệ sinh');
is(renderText([], null, [home()], null, 'vi').split('\n')[0], 'Chào anh/chị, đây là một căn nhà anh/chị có thể quan tâm:', 'nobody named is anh/chị');
const viEmail = renderEmailText([], null, [home()], 'https://kevinhoang.co/picks?k=abc', 'vi');
has(viEmail, 'MLS 73568135 · Niêm yết bởi Compass', 'the email still names the listing office, in Vietnamese');
has(viEmail, 'Thân mến,', 'and signs off');
is(subjectFor([home()], 'vi'), 'Một căn nhà anh/chị có thể quan tâm: 170 Gore St Unit 417, Cambridge', 'a one-home subject in Vietnamese');
is(subjectFor([home(), home()], 'vi'), '2 căn nhà anh/chị có thể quan tâm', 'and several');
const viHtml = renderHtml(['Tammy'], '<b>x</b>', [home()], 'https://kevinhoang.co/picks?k=abc', 'vi');
has(viHtml, '<html lang="vi">', 'the email says it is Vietnamese');
has(viHtml, '&lt;b&gt;x&lt;/b&gt;', 'and still escapes the note');
has(viHtml, 'Xem căn nhà này', "the card's button is in Vietnamese");
lacks(viHtml, 'View this home', 'and nothing of the English is left');
is(availabilityNote('UAG', 'vi'), 'Đã ký hợp đồng mua bán', 'under agreement');
is(availabilityNote('ACT', 'vi'), null, 'an available home needs no note in either language');
is(renderText(['Sam'], null, [home()], null, 'en'), renderText(['Sam'], null, [home()]), 'English is what it always was');

const draftPerson = [person('Sam Lee', 'sam@example.com')];
is(draftKey(draftPerson, [sendHome('1')], 'x'), draftKey(draftPerson, [sendHome('1')], 'x', 'en'), 'a draft is English unless it says otherwise');
is(
  draftKey(draftPerson, [sendHome('1')], 'x') === draftKey(draftPerson, [sendHome('1')], 'x', 'vi'),
  false,
  'and switching the language is a change to save'
);

/* ---- Kevin's search ------------------------------------------------------- */

is(typesFor(BLANK_CRITERIA), ['SF', 'CC', 'MF'], 'for sale with no type picked is every kind of home');
is(typesFor({ ...BLANK_CRITERIA, kind: 'rent', types: ['SF'] }), ['RN'], 'for rent is rentals, whatever was picked for sale');
is(codesFor('HEATING', 'SF', ['Gas']).length > 0, true, 'gas heat has a code on a single-family');
is(codesFor('COOLING', 'RN', ['Central Air']), [], 'and a rental has no A/C codes at all');
is(featureFilter(BLANK_CRITERIA), { or: null, impossible: false }, 'nothing asked, no filter');
is(
  featureFilter({ ...BLANK_CRITERIA, types: ['SF'], ac: 'central', heat: ['gas'] }).or,
  'and(prop_type.eq.SF,cooling.match."(^|,)(A)(,|$)",heating.match."(^|,)(N)(,|$)")',
  'central air and gas on a single-family are its own codes, matched whole within the list'
);
is(
  featureFilter({ ...BLANK_CRITERIA, ac: 'central' }).or?.split('),and(').length,
  3,
  'with no type picked, one branch per kind, since each kind has its own codes'
);
is(
  featureFilter({ ...BLANK_CRITERIA, kind: 'rent', ac: 'central', heat: ['gas'] }).or,
  'and(prop_type.eq.RN,heating.match."(^|,)(C)(,|$)")',
  'a rental search ignores A/C, which rentals do not record, and keeps the heat'
);
is(featureLine({ prop_type: 'SF', cooling: 'A', heating: 'N', garage_spaces: 2 }), 'Central air · Gas heat · 2-car garage', "a home's features read back in words");
is(featureLine({ prop_type: 'CC', cooling: 'A', heating: 'I', garage_spaces: 1 }), 'Central air · Gas heat · 1-car garage', "a condo's codes are a condo's (gas is I there, N on a house)");
is(featureLine({ prop_type: 'RN', cooling: 'A', heating: 'C' }), 'Gas heat', 'and a rental says nothing about A/C');
is(
  criteriaLine({ ...BLANK_CRITERIA, types: ['SF', 'CC'], towns: ['Newton'], minPrice: 800000, maxPrice: 1200000, beds: 3, ac: 'central', heat: ['gas'] }),
  'Single family or Condo · Newton · $800k–$1.2M · 3+ bed · Central air · Gas heat',
  'a search in one line'
);
is(criteriaLine({ ...BLANK_CRITERIA, kind: 'rent', maxPrice: 3500, ac: 'central' }), 'For rent · up to $3,500/mo', 'a rent is written out, and A/C is not claimed for it');
is([shortMoney(3500), shortMoney(850000), shortMoney(1250000)], ['$3,500', '$850k', '$1.25M'], 'money, short');
is(
  criteriaFrom({ kind: 'lease', types: ['SF', 'XX', 'SF'], towns: [' Newton ', 'Newton', 5], minPrice: '$800,000', beds: -1, ac: 'yes', heat: ['gas', 'coal'], garage: 'true', sort: 'random' }),
  { ...BLANK_CRITERIA, types: ['SF'], towns: ['Newton'], minPrice: 800000, heat: ['gas'] },
  'a saved search is read back defensively: anything it does not recognise is dropped, never thrown'
);
is(criteriaFrom('nonsense'), BLANK_CRITERIA, 'and something that is not a search at all is a blank one');
is(isBlankCriteria({ ...BLANK_CRITERIA, sort: 'newest' }), true, 'a sort alone asks nothing');
is(isBlankCriteria({ ...BLANK_CRITERIA, garage: true }), false, 'a garage does');

/* ---- Single-family styles (2026-12-15) ------------------------------------ */

const sfStyles = Object.values(IDX_CODES.STYLE?.SF ?? {});
is(
  [...STYLE_CHOICES.map((s) => s.label)].sort(),
  [...sfStyles].sort(),
  "every single-family style in MLS PIN's codebook is offered, once"
);
is(STYLE_CHOICES.filter((s) => s.common).length, 16, 'sixteen are offered first, the rest under "more styles"');
is(
  featureFilter({ ...BLANK_CRITERIA, types: ['SF'], styles: ['Colonial', 'Cape'] }).or,
  'and(prop_type.eq.SF,style.match."(^|,)(A|C)(,|$)")',
  "Colonial or Cape are a single family's codes A and C, matched whole within its list of styles"
);
is(
  featureFilter({ ...BLANK_CRITERIA, types: ['SF', 'CC'], styles: ['Colonial'] }).or,
  'and(prop_type.eq.SF,style.match."(^|,)(A)(,|$)"),prop_type.eq.CC',
  'with condos picked too, the style narrows the houses and every condo still comes'
);
is(
  featureFilter({ ...BLANK_CRITERIA, types: ['CC'], styles: ['Colonial'] }),
  { or: null, impossible: false },
  'with single family not picked, a style asks nothing (A is "Detached" on a condo)'
);
is(
  featureFilter({ ...BLANK_CRITERIA, types: ['SF'], styles: ['Victorian'], heat: ['gas'] }).or,
  'and(prop_type.eq.SF,style.match."(^|,)(H)(,|$)",heating.match."(^|,)(N)(,|$)")',
  'a style and a heat fuel on one house'
);
is(
  criteriaLine({ ...BLANK_CRITERIA, types: ['SF', 'CC'], styles: ['Colonial', 'Gambrel/Dutch'], towns: ['Newton'] }),
  'Single family (Colonial, Gambrel) or Condo · Newton',
  'the styles are named beside single family'
);
is(
  criteriaLine({ ...BLANK_CRITERIA, types: ['SF'], styles: ['Colonial', 'Cape', 'Ranch', 'Tudor'] }),
  'Single family (4 styles)',
  'and counted when there are many'
);
is(
  criteriaFrom({ types: ['CC'], styles: ['Colonial'] }).styles,
  [],
  'a saved style without single family is not kept'
);
is(
  criteriaFrom({ types: ['SF'], styles: ['Colonial', 'Igloo', 'Colonial', 'A'] }).styles,
  ['Colonial'],
  'and only real style names are, once'
);
is(featureLine({ prop_type: 'SF', style: 'A,K', cooling: 'A' }), 'Colonial, Antique · Central air', "a house's row names its styles");
is(featureLine({ prop_type: 'SF', style: 'P' }), '', '"Other (See Remarks)" says nothing worth a line');
is(featureLine({ prop_type: 'CC', style: 'A' }), '', 'and a condo\'s style code is not read as a house\'s');

/* ---- Amounts as an agent types them ---------------------------------------- */

is(
  ['850k', '1.2m', '1.2', '850', '850,000', '$1,250,000', '.5m', '2mm'].map((t) => parseAmount(t)),
  [850_000, 1_200_000, 1_200_000, 850_000, 850_000, 1_250_000, 500_000, 2_000_000],
  'a price: k and m, and a bare small number read as agents say it (1.2 is $1.2M, 850 is $850k)'
);
is(['3500', '3.5k', '850'].map((t) => parseAmount(t, 'rent')), [3500, 3500, 850], 'a rent is taken as written');
is(['abc', '', '1.2.3', '-5'].map((t) => parseAmount(t)), [null, null, null, null], 'and what is not an amount is nothing');
is(
  [criteriaFrom({ minPrice: 1_200_000, maxPrice: 800_000 }).minPrice, criteriaFrom({ minSqft: 3000, maxSqft: 1500 }).maxSqft],
  [800_000, 3000],
  'low and high typed the wrong way round are put the right way round'
);

/* ---- Massachusetts towns (2026-12-15) -------------------------------------- */

is(MA_TOWNS.length >= 351, true, "MLS PIN's Massachusetts list has every city and town (351, and Devens)");
is(MA_TOWNS.includes('Other') || MA_TOWNS.includes('Out of Town'), false, 'and not its placeholders');
is(
  SITE.areaServed.filter((t) => !MA_TOWNS.includes(t.name)).map((t) => t.name),
  [],
  "every town Kevin serves is spelled as MLS PIN spells it"
);
is(
  Object.entries(TOWN_ALIASES).filter(([, town]) => !MA_TOWNS.includes(town)),
  [],
  'every other name leads to a real town'
);
const prefer = SITE.areaServed.map((t) => t.name);
const first = (text: string) => matchTowns(text, { prefer })[0]?.town ?? null;
is([first('Newto'), first('Quin'), first('newton'), first('  QUINCY ')], ['Newton', 'Quincy', 'Newton', 'Quincy'], 'the start of a name is the town (Kevin: "Newto or Quin")');
is(first('n and'), 'North Andover', 'each word can be started: "n and" is North Andover');
is(matchTowns('spring').map((m) => m.town), ['Springfield', 'West Springfield'], 'a word inside a name is offered after names that start with it');
is(matchTowns('w', { prefer }).slice(0, 4).map((m) => m.town), ['Waltham', 'Wellesley', 'Weston', 'Winchester'], "Kevin's own towns come first");
is(
  matchTowns('n', { prefer }).every((m) => m.via === null),
  true,
  "a town's own name comes before a neighbourhood's"
);
is([first('Foxborough'), first('dorch'), first('JP'), first('mt wash')], ['Foxboro', 'Boston', 'Boston', 'Mount Washington'], 'other names lead to the town MLS PIN files them under');
is([first('wellsley'), first('quincey')], ['Wellesley', 'Quincy'], 'a typo finds the town');
is(matchTowns('xyzzy'), [], 'and nothing is nothing');
is(matchTowns('newt', { exclude: ['Newton'] }).map((m) => m.town), [], 'a town already picked is not offered again');
is(
  [resolveTown('Newto'), resolveTown('newton'), resolveTown('Dorchester'), resolveTown('N'), resolveTown('Spring'), resolveTown('Dover NH')],
  ['Newton', 'Newton', 'Boston', null, null, null],
  'one town or none: "N" and "Spring" could be several, so they are not guessed'
);
is([isMaTown('Newton'), isMaTown('newton'), isMaTown('Newto')], [true, false, false], 'a town is a town as MLS PIN spells it');
is(
  criteriaFrom({ towns: ['Newto', 'quin', 'N', 'Newton', 'Atlantis'] }).towns,
  ['Newton', 'Quincy'],
  'a saved search with a typed-in "Newto" reads back as Newton; a non-town is dropped'
);

if (failures > 0) {
  console.error(`\n${failures} failed`);
  process.exit(1);
}
console.log('\nAll passed.');
