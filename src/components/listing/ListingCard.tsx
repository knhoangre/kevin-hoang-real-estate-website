import { Link } from 'react-router-dom';
import { Bed, Bath, Square, TrendingDown, TrendingUp } from 'lucide-react';
import { formatBathsShort } from '@/lib/listings';
import SaveButton from '@/components/listing/SaveButton';
import { useOfficeName } from '@/hooks/useOfficeName';
import { headlinePrice, photoUrl, priceChange, isAvailable, type CardListing } from '@/lib/idxSearch';
import { listingPath } from '@/lib/listingUrl';
import { CARD_WORDS, type CardLang } from '@/lib/cardWords';

/**
 * One listing, as a card.
 *
 * Lifted out of Search.tsx when /search/<mls> grew a "similar listings" block
 * at the bottom. It was module-private there, and the alternative — copying
 * this markup into the second surface — is how the site ended up with three
 * private formatPrice implementations that had already drifted over their own
 * fallback string. One card, so a fix to the badge, the alt text or the price
 * line reaches the grid and the similar-listings row together.
 *
 * Importing it from the page module rather than moving it would have worked and
 * been worse: every route that shows a card would then pull the whole /search
 * page — its filter state, its town dropdown, its pager — into its chunk.
 */

/**
 * Takes only the columns it reads (CARD_COLUMNS), so a lighter query — the
 * investment screener's — can feed it. A full IdxListing is one of those too.
 *
 * Names the listing office under the specs, as IdxDisclosure says every
 * listing from another firm is marked. The name arrives a moment after the
 * card; it is batched across the grid in offices.ts.
 *
 * `lang` is English everywhere but a client's /picks page written in
 * Vietnamese (cardWords.ts).
 */
const ListingCard = ({ listing, lang = 'en' }: { listing: CardListing; lang?: CardLang }) => {
  const hasPhoto = (listing.photo_count ?? 0) > 0;
  const office = useOfficeName(listing.list_office_id);
  const w = CARD_WORDS[lang];
  const status = w.status(listing.status);
  const sold = listing.feed === 'sold' ? w.sold(listing.settled_date) : null;

  return (
    /*
      A wrapper, so the heart can sit over the photograph as a SIBLING of the
      link rather than inside it. A <button> inside an <a> is invalid nesting —
      interactive content in interactive content — and this site has already
      learned what the parser does with that from the nested-<a> hydration
      failures. `group` moved up here with it, so hovering the heart still
      zooms the photo underneath.
    */
    <div className="group relative h-full">
    <Link
      to={listingPath(listing)}
      className="block h-full overflow-hidden rounded-xl border border-gray-200 transition-colors hover:border-champagne focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-champagne-ink"
    >
      <div className="relative aspect-[4/3] overflow-hidden bg-gray-100">
        {hasPhoto ? (
          <img
            src={photoUrl(listing.mls_number, 0, 'card')}
            /*
              The address, not a description of the photograph. Nobody recorded
              what this image shows and inventing it would be the same
              fabrication the copy rules forbid — the same reasoning as the
              positional alt text on the sold listing pages.
            */
            alt={`${listing.address ?? 'Listing'}, ${listing.town ?? ''}`}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
            loading="lazy"
            decoding="async"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-gray-400">
            {w.noPhoto}
          </div>
        )}
        {/* Uppercase, matching the badges on /properties. */}
        <span className="absolute left-3 top-3 rounded-full bg-white/90 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-ink backdrop-blur-sm">
          {w.type(listing.prop_type)}
        </span>
        {/*
          EVERY status, top right, in one badge.
          It used to be shown only when the listing was not plainly available,
          on the reasoning that badging 14,000 "Active" listings is noise. The
          reasoning was half right: what is noise is the WORD, not the position.
          A card with a badge and a card without one differ in a way the reader
          has to learn, and "no badge" is the one state that never says what it
          means — so a scan of a grid could not tell an active listing from one
          whose status simply had no label. Now the corner always answers the
          only question a buyer is asking, and the colour carries the urgency:
          available is quiet, everything else is dark.
        */}
        {status && (
          <span
            className={`absolute right-3 top-3 rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-wide backdrop-blur-sm ${
              // The Vietnamese for Contingent is five words: let it wrap, clear of the type.
              lang === 'vi' ? 'max-w-[60%] text-right leading-tight ' : ''
            }${
              isAvailable(listing.status)
                ? 'bg-white/90 text-ink'
                : 'bg-ink-deep/85 text-white'
            }`}
          >
            {status}
          </span>
        )}
      </div>

      <div className="p-4">
        <p className="numeral text-xl font-bold text-ink">
          {/* A sold listing's headline is what it CLOSED at, not what it asked. */}
          {w.price(headlinePrice(listing))}
          {listing.prop_type === 'RN' && (
            <span className="text-sm font-medium text-gray-500"> {w.perMonth}</span>
          )}
        </p>
        {/*
          A price cut, stated as both numbers. The old price struck through is
          what makes it read as a change rather than as a second price, and the
          percentage is what makes it comparable across a $600k condo and a $3M
          house. Shown only where we actually watched the price move — see
          priceChange().
        */}
        {(() => {
          const change = priceChange(listing);
          if (!change) return null;
          const Icon = change.direction === 'down' ? TrendingDown : TrendingUp;
          return (
            <p className="numeral mt-1 flex flex-wrap items-center gap-x-2 text-sm">
              <span className="text-gray-400 line-through">{w.price(change.from)}</span>
              <span
                className={
                  change.direction === 'down'
                    ? 'inline-flex items-center gap-1 font-semibold text-emerald-700'
                    : 'inline-flex items-center gap-1 font-semibold text-red-700'
                }
              >
                <Icon className="h-4 w-4" aria-hidden />
                {change.direction === 'down' ? w.priceCut : w.priceRaised} {change.percent}%
              </span>
            </p>
          );
        })()}
        {sold && (
          <p className="numeral mt-0.5 text-xs font-semibold uppercase tracking-wide text-champagne-ink">
            {sold}
          </p>
        )}
        <p className="mt-1 text-sm text-gray-600">
          {listing.address}
          {listing.town ? `, ${listing.town}` : ''}
          {listing.zip ? ` ${listing.zip}` : ''}
        </p>
        <div className="numeral mt-3 flex items-center gap-4 border-t pt-3 text-sm text-gray-500">
          {listing.bedrooms !== null && (
            <span className="flex items-center gap-1">
              <Bed className="h-4 w-4" aria-hidden />
              {listing.bedrooms}
              <span className="sr-only"> {w.bedrooms}</span>
            </span>
          )}
          {listing.full_baths !== null && (
            <span className="flex items-center gap-1">
              <Bath className="h-4 w-4" aria-hidden />
              {formatBathsShort(listing.full_baths, listing.half_baths)}
              <span className="sr-only"> {w.baths}</span>
            </span>
          )}
          {listing.living_area !== null && (
            <span className="flex items-center gap-1">
              <Square className="h-4 w-4" aria-hidden />
              {listing.living_area.toLocaleString()}
              <span className="sr-only"> {w.squareFeet}</span>
            </span>
          )}
        </div>
        {office && (
          <p className="mt-2 truncate text-xs text-gray-500">
            {w.courtesyOf} {office}
          </p>
        )}
      </div>
    </Link>
      {/* The same 4:3 box as the photograph, laid over it and transparent to
          the pointer, so the heart can be placed against the photo's bottom
          edge without knowing the card's width. Top-left is the type badge and
          top-right the status; this corner was free. Sold listings carry it
          too, since 2026-10-09 — see SaveButton. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 aspect-[4/3]">
        <SaveButton
          mls={listing.mls_number}
          address={listing.address}
          className="pointer-events-auto absolute bottom-3 right-3"
        />
      </div>
    </div>
  );
};

export default ListingCard;
