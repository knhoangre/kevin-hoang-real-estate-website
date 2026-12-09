/**
 * A listing card's Vietnamese words for a type and a status, for cardWords.ts.
 * Pure and import-free so `node scripts/send-listings-check.ts` can hold the
 * statuses against STATUS_LABELS_VI in supabase/functions/_shared/listingEmail.ts:
 * the card on a client's page and the text Kevin sent must name a home's status
 * the same way.
 */
export const CARD_TYPES_VI: Record<string, string> = {
  SF: 'Nhà riêng',
  CC: 'Condo',
  MF: 'Nhà nhiều căn',
  RN: 'Cho thuê',
};

export const CARD_STATUSES_VI: Record<string, string> = {
  ACT: 'Đang rao',
  NEW: 'Mới rao',
  BOM: 'Rao lại',
  PCG: 'Đổi giá',
  EXT: 'Gia hạn',
  RAC: 'Rao lại',
  CSO: 'Sắp rao',
  CTG: 'Đã nhận lời mua, còn điều kiện',
  UAG: 'Đã ký hợp đồng mua bán',
  SLD: 'Đã bán',
  RNT: 'Đã cho thuê',
};
