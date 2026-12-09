/**
 * Google's map script, loaded once, in the browser only, for a client's /picks
 * page. Nothing here runs during the prerender: it is called from an effect.
 *
 * Google reports a key it will not accept (wrong site, API not enabled, billing
 * off) by calling `window.gm_authFailure` rather than by failing the script, and
 * it can do that after the map has drawn. Both kinds of failure end up in
 * `onGoogleMapsFailure`, so the page can fall back to its own map — and stop
 * showing Google's restaurants and travel times, which may only be shown on a
 * Google map.
 */

let loading: Promise<typeof google> | null = null;
let failed = false;
const listeners = new Set<() => void>();

const fail = () => {
  failed = true;
  for (const listener of listeners) listener();
};

/** Calls back once if Google's map cannot be used, now or later. Returns an unsubscribe. */
export const onGoogleMapsFailure = (listener: () => void): (() => void) => {
  if (failed) {
    listener();
    return () => undefined;
  }
  listeners.add(listener);
  return () => listeners.delete(listener);
};

interface GoogleWindow {
  google?: typeof google;
  gm_authFailure?: () => void;
  __khGoogleMapsReady?: () => void;
}

/**
 * The `google` namespace with the maps library ready. `language` sets the words
 * on the map itself (Vietnamese labels where Google has them; street names stay
 * as they are signed).
 */
export const loadGoogleMaps = (apiKey: string, language: 'en' | 'vi'): Promise<typeof google> => {
  if (loading) return loading;
  const w = window as unknown as GoogleWindow;
  loading = new Promise<typeof google>((resolve, reject) => {
    if (w.google?.maps?.importLibrary) {
      resolve(w.google);
      return;
    }
    const callback = '__khGoogleMapsReady';
    w.__khGoogleMapsReady = () => (w.google ? resolve(w.google) : reject(new Error('Google Maps did not start.')));
    w.gm_authFailure = fail;
    const params = new URLSearchParams({
      key: apiKey,
      v: 'weekly',
      loading: 'async',
      callback,
      language,
      region: 'US',
    });
    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?${params}`;
    script.async = true;
    script.onerror = () => reject(new Error('Google Maps could not be loaded.'));
    document.head.appendChild(script);
  }).catch((err) => {
    fail();
    throw err;
  });
  return loading;
};
