/**
 * Homes a client may be interested in, written out — as a text and as an email.
 *
 * PURE — no network, no Deno, no npm — so `node scripts/send-listings-check.ts`
 * runs it. The edge function `send-listings` does the reading and the sending,
 * and decides nothing about what the message says.
 *
 * ONE RENDERER FOR BOTH, on the server, for the reason the showing schedule has
 * one: a text and an email built apart are how one client gets two prices.
 *
 * THE TEXT IS JUST THE HOMES, AT KEVIN'S REQUEST (2026-10-30): the address, the
 * facts and the link. No signature, no listing office and no MLS number line. It
 * goes from his own phone to somebody who has his number, so they know who it is
 * from, and on a phone every line is one more to scroll past. The number is still
 * at the end of the link. The email is a different thing, sent from this site's
 * address: it keeps the number and the listing office on each card, and LPT Realty
 * in the signature.
 */
import {
  escapeHtml,
  formatPrice,
  listingAddressLine,
  listingCardHtml,
  listingFactsLine,
  listingUrl,
  statusLabel,
  type EmailListing,
} from './listingEmail.ts';
import { SIGNATURE_STYLE, signatureHtml, signatureText } from './emailSignature.ts';
import { greetingFor } from './showingReminders.ts';

/** Fixed, never from a request. Becomes utm_source, so GA4 can count who came back. */
const SOURCE = 'send-listings';

/**
 * A home that cannot be walked into as things stand. Everything else in the feed
 * (Active, New, Price changed, Back on market…) is simply for sale and says
 * nothing in a text, where every word is on screen. Measured 2026-10-30: these
 * four are the only such statuses in either feed.
 */
const NOT_AVAILABLE = new Set(['CTG', 'UAG', 'SLD', 'RNT']);

export const availabilityNote = (status: string | null): string | null => {
  const code = (status ?? '').trim().toUpperCase();
  return NOT_AVAILABLE.has(code) ? statusLabel(code) : null;
};

/* -------------------------------------------------------------------------- */
/* Saying it                                                                   */
/* -------------------------------------------------------------------------- */

/** "here are 3 homes you may be interested in" — Kevin's own words for these. */
const offer = (count: number): string =>
  count === 1
    ? 'here is a home you may be interested in'
    : `here are ${count} homes you may be interested in`;

const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** "Hi Tammy and Matthew" — or just "Hi", with nobody named, for pasting anywhere. */
const hello = (names: string[]): string => {
  const greeting = greetingFor(names);
  return greeting ? `Hi ${greeting}` : 'Hi';
};

const closing = (count: number): string =>
  count === 1
    ? 'Let me know if you would like to see it.'
    : 'Let me know if you would like to see any of them.';

/** A one-home subject names the home, which is what makes it worth opening. */
export const subjectFor = (homes: EmailListing[]): string =>
  homes.length === 1
    ? `A home you may be interested in: ${[homes[0].address, homes[0].town].filter(Boolean).join(', ')}`
    : `${homes.length} homes you may be interested in`;

/* -------------------------------------------------------------------------- */
/* The text message                                                            */
/* -------------------------------------------------------------------------- */

/**
 * How the text gives the homes: 'page' is a short line per home and ONE link to
 * the client's own page (/picks), which has the map; 'homes' is the original, a
 * full link per home. Kevin chose the page as the default on 2026-12-09, because
 * a text of five homes was five URLs; the other stays behind a switch.
 */
export type TextStyle = 'page' | 'homes';

export const isTextStyle = (value: unknown): value is TextStyle => value === 'page' || value === 'homes';

/** "12 Elm St, Newton · $1,250,000 · Under agreement" — one line, no link. */
export const shortHomeLine = (home: EmailListing): string => {
  const unavailable = availabilityNote(home.status);
  return [
    [home.address, home.town].filter(Boolean).join(', ') || `MLS ${home.mls_number}`,
    `${formatPrice(home.list_price)}${home.prop_type === 'RN' ? '/mo' : ''}`,
    unavailable,
  ]
    .filter(Boolean)
    .join(' · ');
};

/** The line above the page's link: Kevin's words, approved with the format. */
const pageLead = (count: number): string =>
  count === 1
    ? "It's on its own page, with a map of the T, buses and highways:"
    : "They're all on one page, with a map of the T, buses and highways:";

/** The email's way to the page, above the cards. */
const pageButton = (count: number): string =>
  count === 1 ? 'See it on a map' : 'See them all on a map';

/**
 * Plain text, with no tracking on any link: a text is read on a phone, and every
 * character of it is visible.
 *
 * With `pageLink`, the homes are one line each and the link is the client's own
 * page. Without it, each home gets its facts and its own link, as it always did.
 */
export const renderText = (
  names: string[],
  note: string | null,
  homes: EmailListing[],
  pageLink: string | null = null
): string => {
  const lines: string[] = [`${hello(names)}, ${offer(homes.length)}:`];
  if (note) lines.push('', note);

  if (pageLink) {
    lines.push('', ...homes.map(shortHomeLine), '', pageLead(homes.length), pageLink);
    lines.push('', closing(homes.length));
    return lines.join('\n');
  }

  for (const home of homes) {
    const unavailable = availabilityNote(home.status);
    lines.push(
      '',
      listingAddressLine(home),
      `${listingFactsLine(home)}${unavailable ? ` · ${unavailable}` : ''}`,
      listingUrl(home)
    );
  }

  lines.push('', closing(homes.length));
  return lines.join('\n');
};

/**
 * The email's plain-text part, for a mail client that will not show the HTML. It
 * has to say what the HTML says, so the office and the signature come back.
 */
export const renderEmailText = (
  names: string[],
  note: string | null,
  homes: EmailListing[],
  pageLink: string | null = null
): string => {
  const lines: string[] = [`${hello(names)}, ${offer(homes.length)}:`];
  if (note) lines.push('', note);
  if (pageLink) lines.push('', `${pageButton(homes.length)}, with the T, buses and highways:`, pageLink);

  for (const home of homes) {
    const unavailable = availabilityNote(home.status);
    lines.push(
      '',
      listingAddressLine(home),
      `${listingFactsLine(home)}${unavailable ? ` · ${unavailable}` : ''}`,
      `MLS ${home.mls_number}${home.office_name ? ` · Listing courtesy of ${home.office_name}` : ''}`,
      listingUrl(home, SOURCE)
    );
  }

  lines.push('', closing(homes.length), '', 'Cheers,', signatureText());
  return lines.join('\n');
};

/* -------------------------------------------------------------------------- */
/* The email                                                                   */
/* -------------------------------------------------------------------------- */

const P = 'font-family:Inter,Arial,Helvetica,sans-serif;font-size:15px;line-height:1.65;color:#1a1a1a;';

/**
 * The client's own page, as a champagne button above the cards — champagne on
 * ink, like the site's dark buttons, so it does not read as one more card's
 * "View this home".
 */
const pageButtonHtml = (pageLink: string, count: number): string =>
  `<tr><td style="padding:0 0 26px 0;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
                <td bgcolor="#c5a572" style="background-color:#c5a572;">
                  <a href="${escapeHtml(pageLink)}" style="display:inline-block;padding:13px 24px;font-family:Inter,Arial,Helvetica,sans-serif;font-size:13px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#0d0d0f;text-decoration:none;">${escapeHtml(pageButton(count))}</a>
                </td>
              </tr></table>
              <div style="padding:8px 0 0 0;font-family:Inter,Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5;color:#666666;">With the T, buses, restaurants and highways nearby.</div>
            </td></tr>`;

export const renderHtml = (
  names: string[],
  note: string | null,
  homes: EmailListing[],
  pageLink: string | null = null
): string => {
  const cards = homes
    .map(
      (home) =>
        `<tr><td style="padding:0 0 22px 0;">${listingCardHtml(home, {
          source: SOURCE,
          cta: 'View this home',
        })}</td></tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${homes.length === 1 ? 'A home' : 'Homes'} you may be interested in</title>
  <style>@media only screen and (max-width:480px){.pad{padding:24px !important;}}${SIGNATURE_STYLE}</style>
</head>
<body style="margin:0;padding:0;background-color:#ffffff;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#ffffff;">
    <tr><td align="center" style="padding:24px 12px;">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;border:1px solid #2d2d2d;background-color:#ffffff;">
        <tr><td class="pad" style="padding:40px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
            <tr><td style="padding:0 0 26px 0;font-family:'Playfair Display',Georgia,'Times New Roman',serif;font-size:28px;line-height:1.25;color:#1a1a1a;text-align:center;">
              ${homes.length === 1 ? 'A home' : 'Homes'} you may be interested in
            </td></tr>
            <tr><td style="padding:0 0 22px 0;${P}">
              ${escapeHtml(hello(names))},<br /><br />
              ${escapeHtml(capitalised(offer(homes.length)))}. ${
                homes.length === 1 ? 'It links' : 'Each one links'
              } to its page on my site, with every photo and all the details.
            </td></tr>
            ${note ? `<tr><td style="padding:0 0 22px 0;${P}">${escapeHtml(note)}</td></tr>` : ''}
            ${pageLink ? pageButtonHtml(pageLink, homes.length) : ''}
            ${cards}
            <tr><td style="padding:0 0 20px 0;${P}">
              ${escapeHtml(closing(homes.length))}<br /><br />
              Cheers,
            </td></tr>
            <tr><td style="padding:0;">${signatureHtml()}</td></tr>
            <tr><td style="padding:24px 0 0 0;font-family:Inter,Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#888888;">
              If you would rather not get listings from me, reply and tell me and I will stop.
            </td></tr>
          </table>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
};

/* -------------------------------------------------------------------------- */
/* What the row holds                                                          */
/* -------------------------------------------------------------------------- */

export interface StoredPerson {
  name: string;
  email: string | null;
}

/** `clients` is jsonb, so it arrives untyped. The trigger guarantees its shape. */
export const peopleOf = (raw: unknown): StoredPerson[] =>
  (Array.isArray(raw) ? raw : []).flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const { name, email } = entry as Record<string, unknown>;
    if (typeof name !== 'string' || !name.trim()) return [];
    return [
      { name: name.trim(), email: typeof email === 'string' && email.trim() ? email.trim() : null },
    ];
  });

/** Each home's number, in Kevin's order, once each. Anything else is not a home. */
export const numbersOf = (raw: unknown): string[] => [
  ...new Set(
    (Array.isArray(raw) ? raw : []).flatMap((entry) => {
      const mls = (entry as { mlsNumber?: unknown } | null)?.mlsNumber;
      return typeof mls === 'string' && /^\d{5,12}$/.test(mls) ? [mls] : [];
    })
  ),
];

/** The address saved for a number, for naming a home that has left the feed. */
export const savedAddress = (raw: unknown, mls: string): string => {
  const home = (Array.isArray(raw) ? raw : []).find(
    (entry) => (entry as { mlsNumber?: unknown } | null)?.mlsNumber === mls
  ) as { address?: unknown } | undefined;
  return typeof home?.address === 'string' && home.address.trim() ? home.address.trim() : `MLS ${mls}`;
};

/** What the page tells Kevin about homes the message could not include. */
export const leftOutNotice = (addresses: string[]): string | null => {
  if (addresses.length === 0) return null;
  const list =
    addresses.length === 1
      ? addresses[0]
      : `${addresses.slice(0, -1).join(', ')} and ${addresses[addresses.length - 1]}`;
  return `${list} ${addresses.length === 1 ? 'is' : 'are'} no longer in the MLS feed, so ${
    addresses.length === 1 ? 'it is' : 'they are'
  } not in this message.`;
};
