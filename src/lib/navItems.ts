/**
 * The site's navigation, in one place.
 *
 * The navbar used to hand-copy the same item markup twenty-three times — twelve
 * desktop, eleven mobile — which is why a fix to any one of them (real anchors,
 * the active state, the accent colour) had to be made twenty-three times or the
 * items diverged.
 */
export interface NavItem {
  to: string;
  /** i18n key, preferred. */
  labelKey?: string;
  /** Literal label, for the one item that has never been translated. */
  label?: string;
}

/**
 * The always-visible bar.
 *
 * /about is here rather than in the hamburger panel, and that is not a taste
 * call: the panel renders inside AnimatePresence and is closed by default, so
 * it does not exist in the prerendered HTML at all. An item there gains no
 * inbound link in the static graph and would still depend entirely on the
 * footer, which is where /about already was. /about also declares the #kevin
 * Person node referenced as `author` on every blog post, so it is the right
 * page to be one click from anywhere.
 */
export const PRIMARY_NAV: NavItem[] = [
  // The IDX search. It links to a noindex page, which is fine — the point of
  // the item is that a client can find it, not that a crawler can. It sits
  // before /properties because "search everything on the market" is what a
  // visitor arrives wanting; /properties is Kevin's own closed sales.
  { to: '/search', label: 'SEARCH' },
  { to: '/properties', label: 'PROPERTIES' },
  { to: '/about', labelKey: 'nav.about' },
  { to: '/faq', labelKey: 'nav.faq' },
  { to: '/contact', labelKey: 'nav.contact' },
];

/**
 * The hamburger panel's English pages, beside the translated ones the Navbar
 * adds. The Navbar sorts the panel A to Z by English name (Kevin, 2026-11-06), so
 * the order here does not decide anything; it is kept alphabetical to match.
 * "Vietnamese Services" is the page ABOUT Vietnamese-language help, written in
 * English — distinct from the /vi tree, which is the same site written IN
 * Vietnamese.
 */
export const SECONDARY_NAV: NavItem[] = [
  { to: '/blog', labelKey: 'nav.blog' },
  { to: '/buyer', labelKey: 'nav.buyer' },
  { to: '/calculator', labelKey: 'nav.calculator' },
  { to: '/market', labelKey: 'nav.market' },
  { to: '/relocation', labelKey: 'nav.relocation' },
  { to: '/neighborhoods', labelKey: 'nav.neighborhoods' },
  { to: '/seller', labelKey: 'nav.seller' },
  { to: '/testimonials', labelKey: 'nav.testimonials' },
  { to: '/vietnamese-speaking-real-estate-agent', labelKey: 'nav.vietnamese' },
];

/**
 * The always-visible bar on a /zh page, and a label for each item literally: i18n
 * is pinned to 'en' during generation, so t() here would prerender English.
 *
 * Not the five English items mapped across. /properties is Kevin's own closings,
 * which beside Maggie's number would read as her sales, and her page takes its
 * place.
 */
export const ZH_PRIMARY_NAV: NavItem[] = [
  { to: '/search', label: '搜索房源' },
  { to: '/zh/maggie-li', label: '认识 Maggie' },
  { to: '/zh/goufang', label: '购房' },
  { to: '/zh/shoufang', label: '售房' },
  { to: '/zh/changjian-wenti', label: '常见问题' },
  { to: '/zh/lianxi', label: '联系' },
];

/**
 * Routes whose hero is `ink-deep`, so the bar must start transparent over them
 * and turn white on scroll.
 *
 * Exact matches, not prefixes: `/blog` has a dark hero but `/blog/a-post` does
 * not, and the same goes for `/neighborhoods` and its town guides. Those detail
 * pages still use the older light chrome.
 */
const DARK_HERO_EXACT = new Set([
  '/',
  '/about',
  '/needham-real-estate-agent',
  '/home-valuation',
  '/vietnamese-speaking-real-estate-agent',
  '/chinese-speaking-real-estate-agent',
  '/maggie-li',
  '/relocation',
  '/faq',
  '/buyer',
  '/seller',
  '/blog',
  '/neighborhoods',
  '/testimonials',
  '/contact',
  '/calculator',
  '/first-time-buyers',
  // The IDX search and the rental portal both render a PageShell dark hero, and
  // neither was listed — so the bar stayed white over a near-black band on both
  // of them. Verified against the BUILT html rather than by eye: a script
  // compared `bg-ink-deep` in each prerendered page's <main> with what this
  // function claims, and these were the misses.
  '/search',
  '/rentals',
  '/saved',
  '/investments',
  // Confirming or stopping the market email. Not caught by the /market prefix,
  // which matches /market and /market/…, not /market-email.
  '/market-email',
  // The homes Kevin sent a client (/picks?k=…): a compact PageShell hero.
  '/picks',
]);

/**
 * `/vi` and every page under it is a ViPage, and they all have dark heroes, as
 * `/zh` and its ZhPages do.
 * `/admin` and `/crm` render AdminShell, whose header band is the same dark
 * photographic treatment, so the bar starts transparent over those too.
 *
 * `/properties` is a PREFIX and not an exact entry because each closing has had
 * its own page since 2026-08-31 and every one of them has the same dark hero —
 * listed exactly, all ten detail pages showed a white bar over it. `/apply`
 * likewise, since the page anyone actually opens is `/apply/<token>`, and
 * `/market`, whose town pages and monthly posts all sit on the PageShell hero.
 */
const DARK_HERO_PREFIX = ['/vi', '/zh', '/admin', '/crm', '/properties', '/apply', '/market'];

/**
 * Prefix-aware, so a detail route lights up its section.
 * `pathname === '/blog'` was false on /blog/some-post, so every post, town
 * guide and Vietnamese page showed no active state anywhere in the nav.
 *
 * A pure function of `location`, therefore identical on the server and the
 * client — no hydration surface.
 */
export const isActivePath = (pathname: string, to: string) =>
  to === '/' ? pathname === '/' : pathname === to || pathname.startsWith(`${to}/`);

export const hasDarkHero = (pathname: string) => {
  const path = pathname.length > 1 ? pathname.replace(/\/$/, '') : pathname;
  return (
    DARK_HERO_EXACT.has(path) ||
    DARK_HERO_PREFIX.some((p) => path === p || path.startsWith(`${p}/`))
  );
};
