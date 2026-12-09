import { formatPrice, formatSoldMonth } from '@/lib/listings';
import { propTypeLabel, statusLabel } from '@/lib/idxSearch';
import { CARD_STATUSES_VI, CARD_TYPES_VI } from './cardWordsVi.ts';

/**
 * The words on a listing card, in English or Vietnamese.
 *
 * Vietnamese exists for one page: a client's /picks page when Kevin wrote the
 * message in Vietnamese (2026-12-09). Everywhere else the card is English, as
 * /search is. The statuses mirror STATUS_LABELS_VI in
 * supabase/functions/_shared/listingEmail.ts, so the card and the text message
 * Kevin sent call a home the same thing; `node scripts/send-listings-check.ts`
 * compares the two (the tables are in cardWordsVi.ts, which imports nothing).
 */
export type CardLang = 'en' | 'vi';

export interface CardWords {
  type: (code: string | null) => string;
  status: (code: string | null) => string | null;
  price: (value: number | null) => string;
  perMonth: string;
  noPhoto: string;
  priceCut: string;
  priceRaised: string;
  sold: (iso: string | null) => string | null;
  bedrooms: string;
  baths: string;
  squareFeet: string;
  courtesyOf: string;
}

const soldMonthVi = (iso: string | null): string | null => {
  if (!iso) return null;
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  return `tháng ${date.getUTCMonth() + 1} năm ${date.getUTCFullYear()}`;
};

export const CARD_WORDS: Record<CardLang, CardWords> = {
  en: {
    type: propTypeLabel,
    status: statusLabel,
    price: formatPrice,
    perMonth: '/mo',
    noPhoto: 'No photo',
    priceCut: 'Price cut',
    priceRaised: 'Price raised',
    sold: (iso) => {
      const month = formatSoldMonth(iso);
      return month ? `Sold ${month}` : null;
    },
    bedrooms: 'bedrooms',
    baths: 'baths, full and half',
    squareFeet: 'square feet',
    courtesyOf: 'Courtesy of',
  },
  vi: {
    type: (code) => (code && CARD_TYPES_VI[code]) || propTypeLabel(code),
    status: (code) => (code ? CARD_STATUSES_VI[code.trim().toUpperCase()] ?? statusLabel(code) : null),
    price: (value) => (value === null ? 'Giá liên hệ' : formatPrice(value)),
    perMonth: '/tháng',
    noPhoto: 'Không có ảnh',
    priceCut: 'Giảm giá',
    priceRaised: 'Tăng giá',
    sold: (iso) => {
      const month = soldMonthVi(iso);
      return month ? `Đã bán ${month}` : null;
    },
    bedrooms: 'phòng ngủ',
    baths: 'phòng tắm, đủ và nửa',
    squareFeet: 'sq ft',
    courtesyOf: 'Niêm yết bởi',
  },
};
