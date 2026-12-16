import { useId, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { matchTowns, resolveTown, townKey, type TownMatch } from '@/lib/townSearch';

/**
 * The towns on Send listings' search: each one a chip in the field, and only
 * real Massachusetts towns (Kevin, 2026-12-15). Typing "newto" offers Newton;
 * Enter takes the highlighted row, which is the first until the arrows move it.
 * The old field was a browser datalist beside an Add button, and anything typed
 * went into the search as typed, so "Newto" searched a town that does not exist
 * and found nothing.
 *
 * Not SuggestInput, deliberately. That field asks a server, slowly, and so it
 * must never let Enter take a row nobody highlighted. This list is 352 names in
 * the page: it answers on the keystroke, and taking the top row on Enter is the
 * point. The keyboard and ARIA wiring follow SuggestInput's (arrows, Escape,
 * aria-activedescendant, mousedown so a click lands before blur), and so does
 * its rule that the list is for somebody typing: it never opens on focus alone.
 *
 * Several towns pasted at once ("Newton, Needham, Wellesley") are added
 * together; what does not resolve to one town stays in the field to fix.
 */

interface Props {
  id: string;
  towns: string[];
  onChange: (towns: string[]) => void;
  /** What is typed and not yet a chip. The parent reads it at Search. */
  text: string;
  onText: (text: string) => void;
  /** Kevin's towns, offered first. */
  prefer: readonly string[];
  max?: number;
  describedBy?: string;
}

/** The typed part of a name, in bold, when the name starts with it. */
const Marked = ({ name, typed }: { name: string; typed: string }) => {
  const n = townKey(typed).length;
  if (n === 0 || !townKey(name).startsWith(townKey(typed))) return <>{name}</>;
  // The key drops punctuation, so count letters through the name rather than slice.
  let seen = 0;
  let cut = 0;
  while (cut < name.length && seen < n) {
    if (/[a-z0-9 ]/i.test(name[cut])) seen += 1;
    cut += 1;
  }
  return (
    <>
      <span className="font-semibold text-ink">{name.slice(0, cut)}</span>
      {name.slice(cut)}
    </>
  );
};

const TownPicker = ({ id, towns, onChange, text, onText, prefer, max = 20, describedBy }: Props) => {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const preferred = useMemo(() => new Set(prefer), [prefer]);

  const matches: TownMatch[] = useMemo(
    () => (text.trim() ? matchTowns(text, { prefer, exclude: towns }) : []),
    [text, prefer, towns]
  );
  // Nothing left to offer because the town is already a chip, not because it is not one.
  const already = useMemo(
    () => (text.trim() && matches.length === 0 ? matchTowns(text, { limit: 3 }).filter((m) => m.tier <= 2 && towns.includes(m.town)) : []),
    [text, matches.length, towns]
  );
  const full = towns.length >= max;
  const showList = open && text.trim().length > 0;

  const add = (names: string[]) => {
    const next = [...towns];
    for (const name of names) if (!next.includes(name) && next.length < max) next.push(name);
    onChange(next);
  };

  const choose = (m: TownMatch) => {
    add([m.town]);
    onText('');
    setActive(0);
    setNote(null);
    input.current?.focus();
  };

  const remove = (town: string) => {
    onChange(towns.filter((t) => t !== town));
    input.current?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const typed = text.trim();
    if (e.key === 'Backspace' && text === '' && towns.length > 0) {
      e.preventDefault();
      onChange(towns.slice(0, -1));
      return;
    }
    if (e.key === 'Escape') {
      if (showList) {
        e.preventDefault();
        setOpen(false);
      }
      return;
    }
    if (!typed) return; // Enter in an empty field searches, as it always did.
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      if (matches.length > 0) {
        setActive((i) => (e.key === 'ArrowDown' ? (i + 1) % matches.length : (i - 1 + matches.length) % matches.length));
      }
    } else if (e.key === 'Enter' || e.key === ',' || e.key === 'Tab') {
      if (e.key === 'Tab' && !showList) return;
      // Typed text is never searched as it stands: it becomes a town, or stays.
      if (matches.length > 0) {
        e.preventDefault();
        choose(matches[Math.min(active, matches.length - 1)]);
      } else if (e.key !== 'Tab') {
        e.preventDefault();
        setOpen(true);
      }
    }
  };

  const onPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text');
    if (!/[,;\n]/.test(pasted)) return;
    e.preventDefault();
    const parts = pasted.split(/[,;\n]+/).map((p) => p.trim()).filter(Boolean);
    const found: string[] = [];
    const missed: string[] = [];
    for (const part of parts) {
      const town = resolveTown(part);
      if (town) found.push(town);
      else missed.push(part);
    }
    add(found);
    onText(missed.join(', '));
    setNote(missed.length > 0 ? `Not a Massachusetts town, or more than one: ${missed.join(', ')}.` : null);
  };

  const optionId = (i: number) => `${listId}-opt-${i}`;

  return (
    <div className="relative">
      {/* The box is the field: a tap anywhere in it types. */}
      <div
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault();
            input.current?.focus();
          }
        }}
        className="flex min-h-11 w-full cursor-text flex-wrap items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-2 py-1.5 transition-colors focus-within:border-ink-deep focus-within:ring-1 focus-within:ring-ink-deep"
      >
        {towns.map((t) => (
          <span key={t} className="inline-flex items-center gap-1 rounded-full bg-ink-deep py-1 pl-3 pr-1 text-sm font-medium text-white">
            {t}
            <button
              type="button"
              onClick={() => remove(t)}
              aria-label={`Remove ${t}`}
              className="flex h-5 w-5 items-center justify-center rounded-full text-white/70 hover:bg-white/20 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-champagne"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </span>
        ))}
        <input
          ref={input}
          id={id}
          value={text}
          disabled={full}
          onChange={(e) => {
            onText(e.target.value);
            setActive(0);
            setOpen(true);
            setNote(null);
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onFocus={() => {
            if (text.trim()) setOpen(true);
          }}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          placeholder={full ? `${max} towns at most` : towns.length > 0 ? 'Add a town' : 'All of Massachusetts, or type a town'}
          autoComplete="off"
          autoCapitalize="words"
          spellCheck={false}
          enterKeyHint="done"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showList}
          aria-controls={listId}
          aria-activedescendant={showList && matches.length > 0 ? optionId(Math.min(active, matches.length - 1)) : undefined}
          aria-describedby={describedBy}
          className="h-8 min-w-[9rem] flex-1 bg-transparent px-1.5 text-base text-ink outline-none placeholder:text-gray-400 disabled:cursor-not-allowed md:text-sm"
        />
      </div>

      {showList && (
        <div className="absolute left-0 right-0 top-full z-30 mt-1.5 overflow-hidden rounded-lg border border-gray-200 bg-white text-left shadow-lg">
          {matches.length > 0 ? (
            <ul id={listId} role="listbox" aria-label="Massachusetts towns" className="max-h-72 overflow-y-auto py-1">
              {matches.map((m, i) => {
                const on = i === Math.min(active, matches.length - 1);
                return (
                  <li
                    key={m.town}
                    id={optionId(i)}
                    role="option"
                    aria-selected={on}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      choose(m);
                    }}
                    onMouseEnter={() => setActive(i)}
                    className={`flex cursor-pointer items-baseline justify-between gap-3 px-3 py-2.5 text-sm text-gray-700 ${on ? 'bg-bone' : ''}`}
                  >
                    <span className="min-w-0">
                      {m.via ? (
                        <>
                          <span className="font-semibold text-ink">{m.town}</span>
                          <span className="text-gray-500">
                            {m.town === 'Boston' ? ' · includes ' : ' · the MLS name for '}
                            <Marked name={m.via} typed={text} />
                          </span>
                        </>
                      ) : m.tier === 3 ? (
                        <>
                          <span className="font-semibold text-ink">{m.town}</span>
                          <span className="text-gray-500"> · did you mean?</span>
                        </>
                      ) : (
                        <Marked name={m.town} typed={text} />
                      )}
                    </span>
                    {preferred.has(m.town) && <span className="shrink-0 text-[11px] text-gray-400">your area</span>}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p id={listId} role="status" className="px-3 py-2.5 text-sm text-gray-600">
              {already.length > 0
                ? `${already.map((m) => m.town).join(' and ')} ${already.length === 1 ? 'is' : 'are'} already in the search.`
                : `No Massachusetts town starts with “${text.trim()}”.`}
            </p>
          )}
          <p className="border-t border-gray-100 px-3 py-1.5 text-[11px] text-gray-400">
            Enter adds the highlighted town · ↑ ↓ to choose
          </p>
        </div>
      )}

      {note && (
        <p role="alert" className="mt-1.5 text-xs text-amber-800">
          {note}
        </p>
      )}
    </div>
  );
};

export default TownPicker;
