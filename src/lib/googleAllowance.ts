/**
 * Google's free allowance this month, in Kevin's words, for the foot of
 * /admin/send-listings (Kevin, 2026-12-09: "I want to make sure that I don't
 * pay"). The database's counter decides (google_take() in
 * 20261211100000_google_usage); this only reads google_usage_now() back. PURE,
 * so `node scripts/picks-check.ts` runs it.
 */

// The counter in the database also has 'places_text', Google's restaurant count,
// which the page stopped using on 2026-12-10 (its restaurants are stored on the
// site now); it is left out here, so it is not shown.
export type AllowanceSku = 'maps' | 'matrix_pro' | 'matrix_essentials';

/** A row of google_usage_now(). */
export interface AllowanceRow {
  sku: string;
  used_month: number;
  used_today: number;
  month_cap: number;
  day_cap: number;
  free_month: number;
  resets_on: string;
}

/** In the order the page lists them. */
export const ALLOWANCE_LABELS: Record<AllowanceSku, { label: string; what: string }> = {
  maps: { label: 'Map loads', what: 'Each time a client’s page shows Google’s map.' },
  matrix_pro: { label: 'Drive times', what: 'One for each home and place, with rush-hour traffic.' },
  matrix_essentials: { label: 'Transit times', what: 'One for each home and place, by the T and buses.' },
};

const n = (x: number) => x.toLocaleString('en-US');

export interface AllowanceLine {
  sku: AllowanceSku;
  label: string;
  what: string;
  /** "12 of 9,000 this month" */
  month: string;
  /** "3 of 2,250 today" */
  today: string;
  /** How far through the month's limit, 0 to 100, for a bar. */
  percent: number;
  /** Nothing more of this kind until the month or the day starts again. */
  stopped: 'month' | 'day' | null;
}

/** One line per kind the page knows, in its order; anything else is ignored. */
export const allowanceLines = (rows: AllowanceRow[]): AllowanceLine[] =>
  (Object.keys(ALLOWANCE_LABELS) as AllowanceSku[]).flatMap((sku) => {
    const r = rows.find((row) => row.sku === sku);
    if (!r || r.month_cap <= 0) return [];
    return [
      {
        sku,
        ...ALLOWANCE_LABELS[sku],
        month: `${n(r.used_month)} of ${n(r.month_cap)} this month`,
        today: `${n(r.used_today)} of ${n(r.day_cap)} today`,
        percent: Math.min(100, Math.round((r.used_month / r.month_cap) * 100)),
        stopped: r.used_month >= r.month_cap ? 'month' : r.used_today >= r.day_cap ? 'day' : null,
      },
    ];
  });

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** "Starts again January 1." — the date as written, never moved by a time zone. */
export const resetLine = (resetsOn: string): string | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(resetsOn);
  if (!m) return null;
  return `Starts again ${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, at midnight Pacific time, when Google’s own month starts.`;
};

/** What the limits are, in one sentence, for the top of the section. */
export const ALLOWANCE_RULE =
  'The site stops itself at 90% of Google’s free amount each month, and at a quarter of that in one day, so nothing is charged. When a limit is reached, clients see the free map and straight-line distances until it starts again.';

/** What a stopped line says. */
export const stoppedText = (stopped: AllowanceLine['stopped']): string | null =>
  stopped === 'month'
    ? 'Used up for this month: pages use the free version.'
    : stopped === 'day'
      ? 'Used up for today: back tomorrow.'
      : null;
