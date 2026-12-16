# CLAUDE.md

Guidance for Claude Code (claude.ai/code) when working in this repository.

## Commands

```bash
npm run dev        # Vite dev server on :8080 (host), but see the Docker note below
npm run typecheck  # tsc -b --noEmit
npm run build      # typecheck, prerender every route, write sitemap.xml + llms.txt
npm run build:spa  # plain vite build — NOT what ships; skips prerendering
npm run preview    # serve the built bundle
npm run lint       # eslint

docker compose up app   # same dev server in a container — but on :5174, NOT :8080

node scripts/generate-icons.mjs          # regenerate favicons + og-image.jpg + og-about.jpg
node scripts/generate-blog-redirects.mjs # rewrite the blog 301s in vercel.json
node scripts/sync-listings.mjs           # refresh src/data/soldListings.ts from Supabase
node scripts/geocode-listings.ts         # backfill idx_geocodes from the US Census geocoder
node scripts/sync-market.ts              # this month's market reports into src/data/market (a GitHub Action runs it on the 3rd)
docker run --rm -v "$PWD":/w -w /w python:3.12-slim sh -c "pip install -q duckdb==1.1.3 && python -I scripts/sync-places.py"
                                         # restaurants for /picks from Overture into public/data/places (an Action runs it on the 25th)
docker run --rm -v "$PWD":/w -w /w python:3.12-slim sh -c "pip install -q duckdb==1.1.3 && python -I scripts/sync-roads.py"
                                         # Massachusetts' roads for /picks' road miles, into public/data/roads (an Action runs it quarterly)
```

Two things here are checks rather than generators, and both exit non-zero on failure:

```bash
node scripts/valuation-check.ts   # assertions for the comp estimator (no deps, no network)
node scripts/massgis-check.ts     # the address-suggestion parser; add --live to hit MassGIS
node scripts/recommendations-check.ts  # the taste profile behind "Recommended for you"
node scripts/listing-url-check.ts      # a listing's URL: old number-only links, and the email copy of the slug
node scripts/phone-check.ts            # the phone formatter: a pasted "+1 (203) 379-8682" is 203-379-8682
node scripts/marketing-check.ts        # the booklets and sheets: what MLS fills in, the crop, the total, the page breaks
node scripts/applications-check.ts     # how /admin/applications files things: a corrected address joins its property
node scripts/investment-check.ts       # /investments: the strategy math, leased rents and parcel matching; --live hits MassGIS
node scripts/market-check.ts           # the market reports: windows, medians, supply, bands, rents, and every committed report's sentences
node scripts/market-email-check.ts     # the monthly market email: sign-ups, who is due, what it says over the real public/data/market-latest.json
node scripts/valuation-request-check.ts # the /home-valuation request: what it must carry, its CRM source, escaping
node scripts/contact-email-check.ts    # the contact forms' email to Kevin: where it came from, its buttons, escaping; --html out.html renders one
node scripts/showing-reminders-check.ts # the morning showing reminders: which calendar events count, who is emailed, the message
node scripts/send-listings-check.ts    # Send listings: what the text and email say about a home (in English and Vietnamese), what a paste adds, the search's codes, styles, amounts and towns
node scripts/picks-check.ts            # a client's /picks page: each home's lines, the T's lines, what the server lets in and out, the road router and the stored roads
node scripts/search-filters-check.ts   # /search's buttons: old links, which ones combine, every market status reachable, the index predicates
node scripts/site-visitors-check.ts    # /admin/visitors' labels and sentences, and who GA4 never counts (localhost, automated browsers, Kevin's devices)
node scripts/google-posts-check.ts     # the blog on the Google Business Profile: which post is next, every real post's words against Google's rules, the photo, Google's refusals in words
node scripts/zh-check.mjs              # the BUILT Chinese pages (after npm run build): language tags, Maggie's name, number and address, both brokerages, nothing saying Kevin speaks Chinese
sh supabase/tests/run.sh          # the IDX comp migrations, the saved-homes RLS, saved investment analyses, the people on a showing tour and on a sent message, a sent message's page for the client and the routes kept for it, the Google allowance counter, the marketing documents, the showing reminders, the market email's subscribers, the Google Business posts' two claims AND who can read the CRM (needs Docker)
sh cockroach/tests/run.sh         # the sold database: its writer and its read endpoint (needs Docker)
```

`.ts` rather than `.mjs` for the three newest: Node runs TypeScript directly
(type stripping, stable since Node 23), so they import from `src/lib` instead of
re-implementing it. `geocode-listings.ts` importing `addressKey()` is the point —
it removes a mirror rather than documenting one.

**The two dev servers listen on different ports, and the config does not say so.**
`vite.config.ts` sets `server.port: 8080`, which is what a host `npm run dev` uses —
but the container overrides it and `docker-compose.yml` publishes `5174:5173` (host 5174, since 5173 collided with another local project), so
the Docker path is **http://localhost:5174**. Curling :8080 against a running
container gets nothing and looks like a broken app.

**On a Mac the Docker path is usually the only one that works.** `node_modules` is
mounted as an anonymous volume so the install inside the container is a *Linux*
one; a host `npm run dev` or `npm run build` then fails on a missing platform
binary (`Cannot find module '@rollup/rollup-darwin-arm64'`). Build through Docker
instead — no Node toolchain needed on the host:
`docker run --rm -v "$PWD":/app -w /app node:20-alpine npm run build`.

The `.ts` check scripts are the exception: they run on the HOST with plain `node`,
because they import nothing from `node_modules`. They do need Node 23+ for type
stripping, which is why they are not part of the Node 20 build.

There is no test framework configured. The closest thing to one is the SEO auditor from the
`seo-web` skill, which checks the *built* output and exits non-zero on failure:

```bash
docker run --rm -v "$PWD":/app -v "$HOME/.claude/skills/seo-web/scripts":/skill:ro -w /app \
  node:20-alpine node /skill/seo-audit.mjs ./dist --origin https://kevinhoang.co \
  --private auth,admin,crm,profile,complete-profile,open-house,events,apply,rentals,saved,search,investments,market-email,picks
```

The `--private` list must match `PRIVATE_PREFIXES` in [scripts/routes.mjs](scripts/routes.mjs).
`/apply`, `/rentals`, `/saved` and `/search` are `noindex` and out of the sitemap by design,
so an auditor that has not been told they are private reports all four as public pages that
are noindexed and orphaned.

Run it after any change that touches routes, head tags, schema, or navigation. It has already
caught a defect that passed source review here (82 pages referencing a JSON-LD `@id` that was
only declared on the homepage).

## Architecture

Vite + React 18 + TypeScript for a Needham, MA real estate agent, deployed to
**Vercel**. Supabase provides auth, Postgres, and storage. There is no
application server of our own.

**This is statically generated, not a plain SPA.** `npm run build` runs
`vite-react-ssg`, which prerenders every route to HTML at build time (~122
pages). The client hydrates that HTML. This exists so crawlers that don't
execute JavaScript — social unfurlers, most AI crawlers — see real content and
real meta tags. Before this the site was a client-only SPA: every route served
the same near-empty shell with one identical set of meta tags.

**Entry point** ([src/main.tsx](src/main.tsx)): `ViteReactSSG({ routes })`. It
owns the router *and* the HelmetProvider, on both the client and the server.

**Layout** ([src/App.tsx](src/App.tsx)): the root layout route — providers,
`<Navbar/>`, `<Outlet/>`, `<Footer/>`. It deliberately contains **no
`BrowserRouter` and no `HelmetProvider`**; adding either nests them against the
generator's own and breaks head-tag collection at build time.

**Routing** ([src/AppRoutes.tsx](src/AppRoutes.tsx)): a `RouteRecord[]` array,
not JSX. Every route is code-split via `lazy`, which maps our default exports
onto react-router's expected `Component` named export. `entry` points at the
source file so per-route CSS resolves. `/blog/:slug` and `/neighborhoods/:slug`
use `getStaticPaths` to expand into one page per post/town, sourced from
`src/data/`.

### SSG invariants — each of these caused a real bug here

- **`ssgOptions.script` must stay `'defer'`.** Under `'async'` the app module can
  execute before the inline script that sets `window.__VITE_REACT_SSG_HASH__`, so
  it fetches `static-loader-data-manifest-undefined.json`, 404s, and hydration
  dies with React #418/#423 — intermittently, on whichever route loses the race.
- **[src/components/Seo.tsx](src/components/Seo.tsx) imports `Head` from
  `vite-react-ssg`**, never `Helmet` from `react-helmet-async`. `Head` wraps
  `Helmet`, but importing react-helmet-async directly yields a second module
  instance with its own React context, and head tags silently fail to register
  at build time.
- **[index.html](index.html) must contain no title/description/canonical/OG/
  Twitter tags.** The generator *prepends* its output rather than replacing, so
  anything declared there survives as a duplicate alongside the per-route
  version.
- **Nothing may read `window`/`localStorage` during render.**
  [src/integrations/supabase/client.ts](src/integrations/supabase/client.ts) used
  to `throw` when `window` was undefined; since `AuthProvider` is in the root
  layout, that hard-crashed the generator on the first page. It now guards only
  the auth options.
- **i18n initialises with a fixed `lng: 'en'`, with no browser language
  detector.** The detector read `localStorage`/`navigator` at module scope, so
  the server rendered `en` while the client could first render `vi` — a
  hydration mismatch that discards the prerendered markup for the whole page.
  The stored preference is applied after mount by
  [LanguagePreference.tsx](src/components/LanguagePreference.tsx).
- **Private routes (auth/admin/crm/profile/events/open-house) ARE prerendered.**
  They're kept out of search by `noindex` (see
  [PrivatePage.tsx](src/components/PrivatePage.tsx)) and robots.txt, not by
  withholding HTML — excluding them makes Vercel's fallback serve the
  homepage's markup at those URLs, which hydrates against the wrong tree.
- **No nested `<a>` elements.** The parser auto-closes the outer one, so server
  markup can never match the client tree and hydration fails for the whole page.
- **The first render may not read the query string.** A page is prerendered
  once, with none, and that document is what the browser hydrates for
  `/search?town=Abington` too. `Search` built its filters straight from the URL,
  so a filtered link rendered a selected town, a chip and a different tab that
  are not in the HTML: fifteen thrown errors and a redrawn page on exactly the
  links that get sent to clients (and that the open-house email links to),
  until 2026-10-09. [useHydrated()](src/hooks/useHydrated.ts) is false for the
  hydrating render and true after; `Search` uses the default filters until it
  flips, and fetches nothing for them — its request effect and its
  scroll-on-page-change effect both wait on the flag, or a link to `?page=3`
  would search twice and scroll on arrival.

### Routing / 404 model ([vercel.json](vercel.json))

Every registered route prerenders to its own `path/index.html`
(`dirStyle: 'nested'`), and **Vercel checks the filesystem before applying
rewrites**, so real routes are served directly. There is **no SPA rewrite** —
unknown paths fall through to `public/404.html` with a real HTTP 404. The old
config rewrote everything to `index.html`, which returned HTTP 200 soft-404s for
every typo and dead link.

**There are exactly TWO rewrites, each scoped to one prefix.** Both exist for
the same reason — a URL whose dynamic segment cannot be known at build time —
and both take the extensionless destination:

- `/search/:path*` → `/search/listing`. An MLS number cannot be prerendered:
  there are ~22,000 active listings and the set changes hourly. So every listing
  URL is served ONE document — the listing page's own loading state, prerendered
  as `/search/listing` — and the listing is fetched client-side.
- `/apply/:path*` → `/apply`. A rental-application invite token is generated at
  runtime, so `/apply/<token>` has no prerendered file either.

The destination is `/search/listing` and `/apply`, **not**
`/search/listing/index.html`: `cleanUrls: true` strips the extension, so the
explicit file path does not resolve and every deep URL falls through to the 404.

**A rewrite must serve the document of the SAME route in the same state.** Until
2026-10-09 the first rewrite pointed at `/search` — the search page's document,
served for a URL the router renders as `SearchListing`. React cannot hydrate one
page as another: every listing ever opened threw six errors (#418 x5, #423),
discarded the HTML and rendered again from nothing, which a visitor saw as the
search page flashing up before the home they had been sent. It is the same
failure as the homepage's markup being served at a private URL, arrived at from
the other side. `/apply/<token>` never had it, because `/apply` and
`/apply/:token` are one component with one first render. The rule for
`SearchListing` that follows: its first render is the loading skeleton WHATEVER
the URL says — `state` starts as `'loading'` even for a URL that names no
listing, and "missing" is set in an effect. **These errors are thrown, not
logged**: they reach Playwright as `pageerror` and never as a console message,
and a check listening only to the console reported "none" on a page throwing
six. They are scoped to those
two prefixes on purpose: Vercel checks the filesystem before applying rewrites,
so every real route is still served directly and every unknown path still falls
through to `public/404.html` with a real 404. A broader rewrite is how this site
used to return HTTP 200 soft-404s for every typo.

**Prefer a query param over a third rewrite.** `/rentals?id=` and
`/admin/applications?id=` open one application; as `/rentals/:id` they would each
have needed their own rewrite. Every broadening of that file moves the site back
toward the soft-404 behaviour, so a dynamic segment has to earn its rewrite.

**A tab left open across a deploy reloads itself, once**
([RouteError.tsx](src/components/RouteError.tsx), the root route's
`errorElement`). Every deploy renames the script files and removes the old ones,
so a tab opened before it asks for a file that is gone the first time it
navigates to a page it has not loaded: "Unexpected Application Error! Failed to
fetch dynamically imported module", which Kevin met on `/admin/applications` and
`/admin/properties` on 2026-10-09 after four deploys in two days. The site was
fine; the tab was old. The router has already moved the address bar by the time
the error renders, so one `location.reload()` fetches that page's current
document. A second failure within fifteen seconds shows a message and a button
instead — without that guard a file that is really missing is an endless reload.
If the reloaded document cannot get its own script either, the router never
starts and none of this renders: the visitor is left on the prerendered page,
unhydrated, which is what a hard load of a broken deploy always did.
Only navigation is handled: a dynamic import INSIDE a page (pdf-lib) is left
alone, because reloading there throws away what was half-typed. Vercel's own
answer is Skew Protection, a paid-plan feature. It replaces the whole layout,
so its links are plain `<a>`s.

**`vercel.json` must contain no `comment` keys.** It is JSON, so it has no
comments, and Vercel validates the file against a schema that rejects unknown
properties — `rewrites[0] should NOT have additional property comment` failed
the build and, because the failure is at config-validation time, it silently
stopped deploying `main` at all rather than failing one route. Explanations for
anything in that file belong here instead.

**Consequence: any route NOT in the prerender set will 404 on hard refresh**,
even though in-app navigation to it works. Adding a route means all three of:
1. [src/AppRoutes.tsx](src/AppRoutes.tsx) — the router and prerender set,
2. [scripts/routes.mjs](scripts/routes.mjs) — the sitemap registry,
3. confirming the `.html` exists in `dist/` after a build.

**`hasDarkHero()` in [navItems.ts](src/lib/navItems.ts) is a hand-kept list, and it
drifts silently.** The navbar starts transparent only over a page this function
claims has a dark hero; a page with one that is not listed shows a white bar over
a near-black band, which is invisible in review because nothing errors. `/search`,
`/rentals`, `/apply` and all ten `/properties/<slug>` pages had that bug until
2026-09-13. Verify against the BUILT output rather than by eye — compare
`bg-ink-deep` inside each prerendered page's `<main>` with what the function
returns, and the mismatches are the list. Sections with detail routes belong in
`DARK_HERO_PREFIX`, not `DARK_HERO_EXACT`.

### Freshness signals

- **`lastmod` is emitted only where a real content date exists.** It used to be
  the build date on all 117 URLs, which is not a freshness signal but noise —
  every page claimed to change on every deploy. `scripts/routes.mjs` reads each
  post's `updated ?? date` out of `blogData.ts`; static routes carry no
  `lastmod` at all, because an absent one is ignored while a false one teaches
  crawlers to distrust the whole file.
- **`BlogPost.updated` is set only when the body actually changed.** It drives
  the visible "Updated" line *and* schema.org `dateModified`, in that order —
  structured data that states something the page does not show is the same
  violation as a BreadcrumbList with no visible trail.
- **`scripts/submit-indexnow.mjs` runs at the end of `npm run build`** and
  submits only on Vercel's production build (`VERCEL_ENV`), so a local or preview
  build is a no-op. The key is in the script: it is public by design, served from
  `public/<key>.txt`. It submits only URLs whose `lastmod` is within 30 days: a
  submission is a claim that a page changed, and claiming all 117 every deploy
  is that claim made falsely. IndexNow reaches Bing, which is what ChatGPT
  Search and Copilot retrieve from; Google does not participate.
- **robots.txt names the AI crawlers explicitly.** `User-agent: *` already
  allowed them, but `Google-Extended` and `Applebot-Extended` are not crawlers —
  they govern whether indexed content may ground generated answers, and there
  the difference is between "allowed" and "unstated". robots.txt has no
  inheritance, so an agent matching its own `User-agent` line ignores the `*`
  group; the named agents share one group rather than repeating the rules.

## SEO / GEO conventions

- **All head tags go through [src/components/Seo.tsx](src/components/Seo.tsx)** —
  title, description, canonical, OG, Twitter, robots, JSON-LD. Never set
  `document.title` or reach for Helmet directly; `<Seo>` is what keeps OG from
  drifting away from the title and guarantees a self-referencing canonical on
  every route. Every public page has a unique title and description.
- **A page whose content is behind an early return still needs its head.**
  [PropertiesList.tsx](src/pages/PropertiesList.tsx) hoists `<Seo>` above its
  `isLoading` guard, because at build time the loading branch is what renders.
- JSON-LD builders live in [src/lib/schema.ts](src/lib/schema.ts); identity and
  NAP in [src/lib/siteConfig.ts](src/lib/siteConfig.ts).
- **`og:image` must actually be 1200x630.** `<Seo>` declares those dimensions,
  and for 65 pages it was declaring them over an image that was not: blog posts
  served an 800x500 Unsplash crop, the 17 town guides a 500x300 one — under
  Facebook's 600x315 floor, so those unfurled as a thumbnail or not at all — and
  /about the raw 750x1125 *portrait*. Content images stay small for the page and
  are widened only for the card, by `ogVariant()` in
  [src/lib/images.ts](src/lib/images.ts); raising them in `src/data/*.ts` would
  trade a social bug for an LCP one, since the same URL feeds the on-page `<img>`.
  A local file passed as `ogImage` must already be 1200x630 — that is why /about
  has a generated `og-about.jpg` rather than reusing the photo.
- **`preloadImage` goes on the page that shows the image, never in
  [index.html](index.html).** That file is the shared shell, so a `<link
  rel="preload">` in it is inherited by all ~122 prerendered routes: 121 fetched
  the homepage hero at high priority without displaying it, and on every page
  with its own hero it won the race purely by being discovered first.
- **Declaring `#agent` on a page is not free.** The full `realEstateAgent()` node
  carries `employee: {'@id': '#kevin'}`, so emitting it anywhere without
  `person()` alongside strands that reference. Use `agentIdentity()` on pages
  that merely reference the business — it is the compact declaration with no
  onward references. The SEO auditor catches this; it caught it on /contact.
- **JSON-LD entities**: three addressable `@id` nodes — `#agent`
  (RealEstateAgent), `#website`, `#kevin` (Person). `blogPosting`'s author and
  the agent's `employee` reference `#kevin` by `@id`, so `person()` must be
  emitted on the *same page* for the reference to resolve — it is included on
  the homepage and every blog post.
- **Unverified fields stay absent.** `compact()` drops any empty field from the
  schema, so a value that is not known yet is simply omitted rather than
  placeheld — wrong coordinates or invented hours are worse than none. `hours`
  and the profile list have since been filled in and each carries the date it
  was confirmed (`geo` was too, and is null again since the office went — see
  the service-area note below); `CLIENTS_SERVED` in
  [Stats.tsx](src/components/Stats.tsx) and `LICENCE_NUMBER` in
  [About.tsx](src/pages/About.tsx) are the two still gated at zero/empty, and
  both render an alternative rather than a placeholder. Fill values in
  [siteConfig.ts](src/lib/siteConfig.ts), never inline.
- **`SITE.profiles` is the one profile list.** `sameAs` in the schema is derived
  from it (`profileUrls`), and [/about](src/pages/About.tsx) renders the same
  array as visible outbound links. A `sameAs` URL that appears nowhere visible
  is an unbacked assertion; the visible link plus a link back from the profile
  is what actually merges them into one entity.
- **`BreadcrumbList` must mirror a visible `<Breadcrumbs>` trail**, built from
  the same array — marking up an invisible trail violates Google's guidelines.
  Pages with no visible trail emit no BreadcrumbList.
- **FAQ answers must be in the DOM, toggled with `hidden`** — never
  `{open && <p>…}`, and never the Radix accordion, which unmounts collapsed
  content. Use [FaqAccordion](src/components/FaqAccordion.tsx). `/faq` shipped
  0 of 36 answers and 1 of 3 question sets until this was fixed.
- **FAQPage schema is kept for AI-search value only** — Google removed FAQ rich
  results in May 2026. Don't build pages *for* that rich result.
- **Never gate the visibility of prerendered content on JS.** framer-motion wrote
  `style="opacity:0"` into the prerendered HTML across 23 files and only
  animated it away after hydration. It was replaced with the CSS `.enter` /
  `.enter-down` / `.enter-left` / `.enter-right` / `.enter-fade` classes in
  [src/index.css](src/index.css), staggered with an inline `--enter-delay`, which
  respect `prefers-reduced-motion`. framer-motion survives **only** in
  [Navbar.tsx](src/components/Navbar.tsx), for menus that are closed by default
  and open on interaction — those are not prerendered content.
- **Links must be real `<a>`/`<Link>` elements.** The town cards on
  `/neighborhoods` were `<div onClick>`, so no crawler could reach any of the 14
  town guides and they could not be tabbed to.
- **The footer is the site's crawlable link graph.** The Navbar renders its
  dropdowns through `AnimatePresence`, so those links do not exist in the
  prerendered HTML. Anything that needs inbound internal links belongs in
  [Footer.tsx](src/components/Footer.tsx).
- **Topical distinctness**: the landing pages each own one axis and **no `<h1>`
  or `<h2>` string may appear on more than one** — if they converge they compete
  for the same query and neither ranks. Verify against the *built* HTML, since
  the shells contribute headings too.
  - [/about](src/pages/About.tsx) — **person** ("who is Kevin Hoang"); declares
    the `#kevin` Person node and carries the visible profile links
  - [/needham-real-estate-agent](src/pages/NeedhamAgent.tsx) — **intent**
    ("who do I hire"); the hub, links out to the others
  - [/home-valuation](src/pages/HomeValuation.tsx) — **seller intent**
  - [/vietnamese-speaking-real-estate-agent](src/pages/VietnameseAgent.tsx) —
    **language**. Vietnamese is an *additional* service, not a specialization:
    every section that raises it also states that clients of every background are
    served. Do not edit that framing away.
  - [/relocation](src/pages/Relocation.tsx) — **origin market** (CT → MA)
  - [/maggie-li](src/pages/MaggieLi.tsx) — **Maggie the person**, as /about is
    Kevin; `/chinese-speaking-real-estate-agent` is the language page and owns
    "Chinese-speaking agent"
  - `/neighborhoods/:slug` — **place**, informational only
  - `/vi/*` — **language**, and unlike the four above these are *documents in
    Vietnamese*, not English pages about Vietnamese service. They pair with an
    English counterpart rather than competing with one.
- **NAP consistency**: name and phone must be identical character-for-character
  everywhere, and all of it comes from [siteConfig.ts](src/lib/siteConfig.ts) —
  display phone `(860) 682-2251`, E.164 `+1-860-682-2251` for `tel:`/`sms:`/schema.
  Inconsistent NAP actively suppresses local ranking. The footer's call link used
  to dial a different number entirely from the one printed next to it.
- **There is NO street address, and that is deliberate.** Kevin moved from Keller
  Williams (150 West St, Needham) to **LPT Realty** on 2026-09-26. LPT is a cloud
  brokerage with no local office, so he is a **service-area business**: the Google
  Business Profile hides its address and lists service areas, `SITE.address` is
  locality-only (Newton, MA, US — no street, no ZIP, since Newton has one per
  village and choosing one invents a location), and `SITE.geo` is null.
  `streetAddress` and `postalCode` were **removed** from the type rather than
  blanked, so anything that tries to print them fails to compile. Do not "fix" the
  gap with a virtual office or PO box — both violate Google's guidelines and are a
  documented suspension cause — or with a town-centre coordinate, which describes a
  business that is not there. `locality` and `serviceAreaLine` replaced
  `formattedAddress` and `mapsHref`.
- **Based in NEWTON, since 2026-09-27; Needham is a town served, not the base.**
  Needham was only ever where the Keller Williams office was; Kevin lives in
  Newton (confirmed 2026-09-27), which is why `/vi/gioi-thieu` may say he lives
  and works there — do not "correct" that to the looser "based in". Every "based in"
  claim reads `SITE.address.addressLocality` or says Newton — the homepage title,
  the byline on every post (`AuthorCard`), `/about`, the town-guide aside, llms.txt
  and both social cards. `/needham-real-estate-agent` is **kept**: it is the page
  for people hiring an agent *in* Needham, which is still true, and it now says the
  practice is based next door in Newton. The Google Business Profile's hidden
  address has to be in Newton as well, or the profile and the site disagree about
  where the business is.
- **The brokerage name must be on every page — it is in the footer for that
  reason.** 254 CMR 3.09 requires all real estate advertising to include the
  broker's name conspicuously. Until 2026-09-26 it appeared only in the homepage
  hero and a few landing pages. Every place that names it reads `SITE.brokerage`;
  four literal "Keller Williams Realty" strings were what went stale on the move.
  The social cards carry it too (`generate-icons.mjs`), and they must be
  regenerated on a Debian image with fonts — Alpine silently renders every glyph
  as a box.
- **A past closing is never attributed to the current brokerage.**
  `PropertyDetail` used to describe each closing as "represented by Kevin Hoang,
  ${SITE.brokerage}", which on the move would have relabelled Keller Williams sales
  as LPT Realty sales. It now names Kevin alone. The closings have no `soldDate`,
  so which brokerage each closed under cannot be derived.
- **`scripts/routes.mjs` reads slugs out of the `src/data/*.ts` modules** rather
  than duplicating them, so the sitemap cannot drift from the corpus.

**`/search` retries a failed read, and that is not defensive padding.**
`idx_listings` is 170 MB with 71 MB of indexes, and an exact count scans every
matching row — about 16,000 for the default search. Warm that is 0.3s; cold,
after a sync or a quiet spell, it exceeds three seconds, which is the `anon`
role's `statement_timeout`, so the first visitor of the hour got HTTP 500 and an
empty page. Refreshing appeared to fix it because their own failed attempt had
warmed the buffer cache. Measured on the live project: two 500s at 3.3s and 3.2s,
then 0.27s for every call after. `withRetry` in
[idxSearch.ts](src/lib/idxSearch.ts) retries twice with backoff — the attempt
that just failed is what warms the cache, so the retry is the fast case almost by
construction — and skips `PGRST`/`42xxx` codes, which are our own malformed
queries and will fail identically three times. The server half is
`ALTER ROLE anon SET statement_timeout = '8s'` (Supabase's own default for
`authenticated`); the two are deliberately independent, so the client fix keeps
working if that setting is ever reset.

**…but the real cause was reading the whole table, and that is fixed in the
database.** Until 2026-09-27 the default search fetched all 15,526 matches,
sorted them and kept 24 — 20,193 buffers, ~160 MB, because `idx_listings_price`
is ascending and the query asks for `DESC NULLS LAST`, which a backward scan of
it cannot produce. Cold that took 7-8 seconds. Migration
`20260927100000_idx_search_speed` added partial indexes in the exact order the
page asks for — sale, rent and per-town — and the same search reads 26 buffers in
2.6 ms. **The `nullsFirst: false` on both `.order()` calls is load-bearing**: ask
for NULLS FIRST and none of those indexes apply. Rentals have their own index
because every rent sorts below every house, so a shared one walked 17,000 sale
rows to find 24 rentals.
- **Pressing Next lands at the top of the results, and two things used to stop
  it.** [ScrollToTop](src/components/ScrollToTop.tsx) has the navigation type in
  its effect's dependencies, and that changes on its own: a visit starts as POP
  and the first query-string change makes it PUSH, so the effect re-ran and sent
  the reader to the top of the document — once per visit, on the first press
  only. It now does nothing unless the path itself moved. Behind that, the
  page's own scroll was `behavior: 'smooth'`, and a page change swaps 24 cards
  for a skeleton half the height and back within a quarter of a second: the
  scroll started for the results and ended beside the Next button, on every
  press. It goes in one step now. Both were found by logging every scroll call
  in a browser, not by reading — neither looks wrong on the page.
  Since 2026-11-06 the effect is keyed on `location.key`, so a `<Link>` to a
  hash is scrolled to even when the address already carries it (the
  valuation page's band links up to `#request`, which the homepage's "Selling a
  home" may already have put in the bar), and a `<Link>` to a hash on ANOTHER
  page is scrolled to as well: nothing else does either. A query-only
  navigation still does nothing; the browser check presses a `?town=` link
  mid-page to prove it.
- **The cards and the total are two requests.** `count: 'exact'` makes PostgREST
  count in the same statement, so the 24 cards used to wait on a count of every
  match. `searchListings` returns rows only and `countListings` the total; the
  page renders the cards when they land and fills in "of N" later, and a failed
  count is silent. Until the count arrives, a full page implies a next one.
- **`idx_listings` vacuums at 2% dead, not 20%.** One active sync rewrites
  ~24,000 of 125,000 rows, which sat just under the default trigger, so the
  visibility map went stale (45% of pages all-visible, measured) and the count's
  index-only scan fell back to the table for 11,645 of 15,526 rows.
- **The town dropdown reads `idx_town_counts`**, a materialized view refreshed by
  pg_cron after the syncs (`55 0,6,12,18` and `45 5`). It used to group all
  125,000 rows on every visit — 6.5 s cold — and had silently been counting a
  year of closings since the sold feed was added, offering "Newton (1,257)" above
  a search that found 259. It now counts what the default tab shows; its status
  list mirrors `AVAILABLE_STATUSES`. **If the sync schedule moves, move the two
  refresh jobs with it.**

### What `/search` shows ([searchFilters.ts](src/lib/searchFilters.ts))

Kevin asked on 2026-10-30 whether For sale includes price cuts (it does, and did)
and for the status buttons to combine. Checking turned up two things that were
actually missing, both found by counting the live table rather than reading code.

- **The buttons combine.** Any mix of For sale, Coming soon, Contingent and Under
  agreement is one list by asking price, in the URL as `for=sale&for=uag`. **Sold
  and For rent stay separate lists** and pressing one replaces the mix: a rent is
  monthly, a closing sorts by date and filters on what it sold for, and sold rows
  are moving to a second database, and 24 cards cannot be cut from two. There is no
  All active button any more; pressing the four is the same thing.
- **Price cuts only NARROWS, it is not a fifth kind.** A cut is something that
  happened to a home that is for sale or contingent. As one more kind in the union
  it would add 416 contingent homes to 16,370 and appear to do nothing.
- **Under agreement is filed in the SOLD feed, with no sale price and no date.**
  The tab looked in the active feed and was empty for as long as it existed, while
  all 6,976 homes sat after the last closing on the Sold tab, inflating its total.
  Sold now filters `status = SLD`. **`feed === 'sold'` does not mean closed: use
  `isClosed()`.** Testing the feed is how an under-agreement home's page came to
  say "Sold" under its asking price, and lose its estimate and calculator.
- **Coming Soon (CSO) is a real status**, 74 homes on 2026-10-30, and the eleventh
  code: it had no label and could only be reached through All active. It is NOT in
  `AVAILABLE_STATUSES`, because it cannot be shown or bought yet, and that list also
  decides `idx_town_counts` and market-report inventory.
- **Every old link still works.** `for=all` and `for=pricecut` are translated in
  `filtersFromParams`; a single `for=uag` is already the new form.
- **A mix with Under agreement names no feed, so it has its own indexes**
  (`20261030150000_idx_search_statuses`). Before them `status = 'UAG' ORDER BY
  list_price` hit the 8-second timeout. Their predicate lists `MARKET_STATUSES`
  literally and the check script compares the two: a status added to one and not
  the other quietly falls back to reading the table. A mix WITHOUT Under agreement
  keeps `feed = 'active'`, so the default search's plan did not move.
- **Land and commercial are not on the site at all.** `idx-sync` fetches SF, CC, MF
  and RN (`DEFAULT_PROP_TYPES`), so no button can show them.

### Listings

- **`src/data/soldListings.ts` is generated — never hand-edit it.** Listings are
  edited in `/admin/properties` and pulled down with
  `node scripts/sync-listings.mjs`, which is deliberately NOT in `npm run build`:
  the output is committed, so the build stays deterministic and needs neither
  network nor database credentials. It refuses to write an empty file, because an
  empty result is far more often a broken query or an RLS change than an emptied
  table. It also downloads every listing photo, re-encodes it and commits it to
  `public/listings/` — see the next point.
- **Listing photos are served from `public/listings/`, never from Supabase
  Storage.** `/properties` used to reference 339 bucket objects directly: 228 MB
  of full-resolution PNGs rendered into a ~360px card, and because
  `.upload()` was called without a `cacheControl` option every object was stored
  `cache-control: no-cache`, so Supabase's CDN revalidated and re-transferred on
  *every* request. That single page was the entire free-tier egress bill.
  `sync-listings.mjs` now downloads each photo, resizes it to 900px (2x the card)
  and writes WebP into `public/listings/` — 19 MB total, 56 KB average — which
  Vercel serves under the `immutable` header in [vercel.json](vercel.json). The
  files are generated output committed alongside the snapshot; never hand-edit
  them, and re-run the sync after adding a listing. The script is idempotent: it
  reuses what is already on disk and prunes what no listing references.
  - **Supabase image transformations are not an option here.** The
    `/render/image/` endpoint is a paid-plan feature and answers **HTTP 403** on
    this project. The resize has to happen in the sync script.
  - **Every `storage.upload()` must pass `cacheControl`**, or the object defaults
    to `no-cache` and bills egress on every hit — [Properties.tsx](src/pages/Properties.tsx)
    uses a year (filenames carry a `Date.now()` stamp and are never rewritten),
    [Profile.tsx](src/pages/Profile.tsx) an hour (the avatar path is fixed and
    upserted in place, so a long TTL would serve a stale picture — and the URL
    saved for it carries `?v=<time>`, so a new picture is a new URL at once).
  - **`fromRow()` in [PropertiesList.tsx](src/pages/PropertiesList.tsx) maps live
    `image_urls` back onto the local paths.** Without it the post-hydration
    revalidation would swap all 339 photos back to bucket URLs a moment after
    load, restoring the whole problem plus a visible flash. A photo with no local
    copy — a listing added since the last sync — deliberately falls back to its
    Supabase URL rather than rendering nothing.
- **The snapshot exists so `/properties` prerenders content.** The page fetched
  from Supabase in an effect, so at generation time it rendered its spinner and
  the HTML contained no listings at all — on the one page whose subject is
  listings. It now seeds state from the snapshot and revalidates after mount; the
  live fetch is a refresh, not the source. Its `ItemList` schema was withheld for
  the same reason and is now honest.
- **The `town` and `zip_code` columns are dirty and are normalised on read.**
  `town` holds "Newton, MA", "Newton" and "Brookline" — one field, three formats —
  and 8 of 10 `zip_code` values lost their leading zero to a numeric CSV import,
  so the page rendered "Newton, MA 2459". `sync-listings.mjs` fixes both, and
  `fromRow()` in [PropertiesList.tsx](src/pages/PropertiesList.tsx) mirrors that
  logic **exactly** — if the two disagree, a listing visibly changes format the
  moment client-side revalidation replaces the prerendered copy. The underlying
  rows have not been rewritten; that is a separate decision.
- **Each closing is its own page at `/properties/<slug>`.** They were
  `#listing-<slug>` fragments on `/properties` until 2026-08-31, and a fragment
  cannot be ranked, cited, or linked to as a subject — so the strongest evidence
  on the site had no address of its own and the town guides had nothing specific
  to point at. [PropertyDetail.tsx](src/pages/PropertyDetail.tsx) renders
  entirely from the committed snapshot with no fetch and no loading branch;
  `/properties` revalidates because a listing added since the last sync should
  still appear in the list, but a detail route does not exist until the next
  build anyway.
  - **`sold_date`, `description`, `list_price` and `represented` are what keep
    these from being thin.** Specs alone are what every aggregator publishes
    about the same house. All four are nullable and every one is *omitted* when
    absent — no placeholder, no zero, and no representation side implied. The
    closed-vs-asked line renders only when both prices are present:
    `percentOfAsking()` returns null otherwise rather than assuming the two were
    equal, which would be a fabricated statistic about a real transaction.
  - **`fromRow()` must compute the same slug as `sync-listings.mjs`.** It used to
    return `String(r.id)` and that was invisible, because the slug was only an
    anchor target. It is now a URL: a revalidation computing a different slug
    rewrites every card's link to a page that does not exist. The two `slugify`
    implementations are a deliberate mirror, like the town and ZIP normalisation
    beside them.
  - **Listing photos are 900px and og:image must be 1200x630**, so
    `sync-listings.mjs` crops `public/listings/<mls>/og.jpg` from each listing's
    first photo — the same split as `ogVariant()` in
    [images.ts](src/lib/images.ts). A listing with no card falls back to
    `SITE.defaultOgImage` rather than to a photo of the wrong size, because a
    generic card unfurls and an undersized one does not.
  - **Photo alt text is positional** (`"<address> — photo 3 of 42"`). Nobody
    recorded what each room is, and describing photographs nobody looked at is
    the same fabrication the copy rules forbid.
  - **Every heading interpolates the address, not just the town.** Two of the ten
    are in Newton, and CtaBand's heading is an `<h2>` — town-level headings would
    have those two pages competing with each other under the
    topical-distinctness rule.
  - `formatPrice` / `formatBaths` and the rest live in
    [src/lib/listings.ts](src/lib/listings.ts). They were three private copies
    that had already drifted ("Price on Request" vs "Price on request").
- **[ListingGallery](src/components/listing/ListingGallery.tsx) is the one
  photo gallery**, on `/search/<mls>` and `/properties/<slug>` alike. The
  picture is the control: the left and right edges (22% each) go back and
  forward, the middle opens every photo full screen as a column to scroll
  through, starting at the photo that was showing. Three things in it look like
  details and are not:
  - **The edge zones are children of Embla's viewport, after the track.** Embla
    slides its viewport's FIRST child and listens for drags on the viewport
    itself, so buttons there stay put, a swipe that starts on one still drags,
    and Embla's own click suppression stops a swipe ending over an edge from
    also skipping a photo. Laid over the carousel from outside, they swallow
    every touch that starts on them.
  - **A click steps from the photo the press STARTED on, not `scrollNext()`.** A
    press mid-slide grabs the carousel and Embla settles on the nearer photo —
    usually the one being left — so fast clicking moved one photo per two
    clicks. Measured, not guessed: the check clicks three times 60ms apart.
  - **The full-screen view positions itself with arithmetic, not
    `scroll-margin-top`.** The frames are `overflow-hidden`, and Chromium 131
    ignores scroll-margin on those, which opened the view with the photo's top
    under the bar. Each frame is a fixed 4:3 with `object-contain`: the fixed
    height is what makes "open at photo 30" land before the images have loaded.
- **A listing's URL is `/search/<address>-<MLS number>`, and only the number is
  read** ([listingUrl.ts](src/lib/listingUrl.ts)). It was `/search/73568135`,
  which texted beside three others says nothing about which house it is; Kevin
  asked for the address on 2026-10-09 and gave the shape,
  `170-Gore-St-Unit-417-Cambridge-MA-02141`. The number stays on the end because
  an address is not one listing — the same condo is for sale and for rent at
  once under two numbers, and returns a year later under a third — and because
  the feed respells addresses.
  - **Every link sent before that date still works, and that is structural, not
    a redirect.** A segment that is all digits IS the number. The page then
    rewrites its own address bar to the full form (`replace`, so Back is still
    one press; the query string and hash ride along, since emailed links carry
    `utm_source`). There is no redirect table to maintain and none to go stale.
  - **Because only the number is read, the words can be wrong.** A saved home's
    snapshot has no ZIP and still makes a working link; a respelled address in
    an old email still opens. Do not "validate" the words against the listing.
  - **In a slug the number must be six digits or more.** A link that lost its
    number ends in a ZIP, and five digits used to be an acceptable MLS number —
    the visitor would be told a house had sold that was never looked up. That
    case has its own wording ("This link is missing its listing").
  - **Every link is built by `listingPath()`** — the cards, the comps table, the
    two admin pages. The edge functions carry a mirror (`listingSlug` in
    [listingEmail.ts](supabase/functions/_shared/listingEmail.ts)) for the
    schedule's text and emails, and `node scripts/listing-url-check.ts` runs both
    copies over the same addresses, so it is a mirror that is checked.
  - **GA4 is sent `/search/<mls>` for every form of the link** (`analyticsPath`).
    One listing would otherwise be three rows, and the address-bar rewrite would
    count one visit twice — `<Analytics>` is keyed on that folded path, not on
    the pathname. The address is in the page title, which GA4 reports beside it.
  - Words are cased the way an address is written, because the feed is not
    consistent ("60 PATTISON ST Unit C14" is a real value): a word all in one
    case gets a capital, a word with its own shape ("McGrath") is left alone.
- **IDX and owned listings are opposite SEO cases.** The sold listings are
  first-party, unique and indexable — the strongest evidence on the site, which
  is why they also appear per-town via
  [TownSoldListings](src/components/TownSoldListings.tsx). A future IDX feed is
  the same syndicated data as thousands of other agent sites, and MLS PIN's rules
  generally require it be non-indexable — so it belongs on its own `noindex`
  route as a conversion feature, never merged into `/properties`.
- **`TownSoldListings` renders nothing where there are no sales.** 11 of the 17
  guides have no closing behind them, and a heading over an empty box is the thin
  templated filler this corpus was cleaned of once. Its `<h2>` interpolates the
  town name so the six instances stay distinct under the topical-distinctness
  rule.

### The price estimate (on a listing's `/search/…` page)

Comparable-sales valuation on the IDX listing pages. Two modules: everything
numeric is in [valuation.ts](src/lib/valuation.ts), which is **pure — no network,
no DOM** so it can be run against a synthetic market whose true answer is known;
[idxComps.ts](src/lib/idxComps.ts) does the fetching and holds no judgement.
`node scripts/valuation-check.ts` is the check, and it is the real one: it
generates a market from known parameters ($300/sqft marginal, $40k a bathroom,
+0.5%/month) and asserts the estimator recovers them.

- **An estimate is built from FIVE sales that are like the home, or it is not
  made.** Kevin read the panel on live listings on 2026-10-09 — up to seventy
  "comparables" under one house, some thousands of square feet apart from it —
  and asked for what an agent would pull. Until then the ladder loosened what a
  comp had to be as it widened (45% in size and any bedroom count on the last
  rung) and used every sale a rung matched; the most on one home was 173.
  - **`LIKENESS` is the same on every rung**: same property type, within 20% of
    the floor area, within one bedroom (two on a multi-family, where the count
    is across units) and one bathroom. An unknown bed or bath count is not a
    mismatch. Widening the search widens WHERE, never what a comp is.
  - **`MAX_COMPS` is 5 and equals `MIN_COMPS`.** `chooseComps()` keeps the five
    highest by `compWeight()` — distance, recency, size, beds, baths, style —
    and that same score weights them, so there is one opinion about "alike".
    It swaps the weakest for a sale on the other side of the subject's size
    when the best five are all larger or all smaller, which is the bracketing
    an appraiser does on purpose. Three comps was tried: the forty-odd homes it
    added were off by nearly 20% on average.
  - **There is NO town-wide rung.** Half a mile, one mile, two miles, same ZIP —
    all twelve months — and then nothing. A sale somewhere else in the town at
    an unknown distance is not a comp: on 152 homes for sale statewide that
    rung was mostly Boston and its numbers sat a median of 28% from the asking
    price. Do not add it back to raise coverage.
  - **The page asks the database TWO questions** (`candidateBounds()`): the
    like band, so it comes back whole, and a wide pool the trend and the rates
    are fitted on. One capped query was returning six weeks of Boston condos,
    so a listing there found nothing from its own ZIP code.
  - **`againstAsking()` withholds the estimate when it is more than 20% from the
    asking price**, and this is the change that moved accuracy. Measured on 812
    closings: the list price was a median of 3.0% from the sale price, and where
    the estimate was more than 20% from the list price (162 homes) the estimate
    was the closer of the two three times. That far apart, the model is missing
    something the person who priced the home could see. The panel then says
    "No estimate for this home", gives the reason with both figures in the
    sentence, and still lists the sales; the one-line summary beside the price
    is not shown at all. It is applied in `useListingValuation`, not in
    `valuate()`, which knows nothing about what anyone is asking. The cost is
    real and worth knowing: the estimate can no longer be the thing that says a
    listing is wildly overpriced.
  - **Measured 2026-10-09 on 1,276 closings** (thirty per town and type; the
    `final*.ts` harness was a one-off, `valuation-backtest.ts` is the kept
    instrument and applies the asking check unless `--raw`). What the page shows:
    median error 6.8%, mean 8.3%, bias +0.7%, **96% within 20%**, 1.8% more than
    25% out, worst 45%. Before: 10.2%, 13.7%, +3.3%, 78%, 14.4%, worst 148%.
    **The price of that is coverage** — a number on 51% of those homes instead
    of 79%, sales but no number on 26%, nothing on 23% (was 8%). On the homes
    both rules could value, five like sales alone are barely better than dozens
    of loose ones (median 9.5% → 8.8%); it is declining the thin cases and the
    asking check that did the work.
  - **The chart has no trend line any more.** A line through five points within
    20% of each other in size slopes whichever way one sale tips it.
  - **The legend is above the chart and every dot is a link** (Kevin, 2026-10-30:
    he could not tell what the circles and lines were, and wanted to see which
    house a dot was without losing his place). It was one line of small type under
    the chart with no entry for the dashed line. Hovering shows the house and
    clicking opens it in a NEW TAB, as do the table's addresses. A tap cannot hover,
    so on a touch screen the first tap shows the card and a second opens it; the
    card stays while the pointer crosses to it, and Escape or a tap elsewhere closes
    it. The card names the listing office, because a photo and a price are an IDX
    display, and comps carry no office: `listingByMls` is asked when a card opens.
  - The comps table carries beds and baths and opens with the subject's own row,
    so each sale is read against it.
- **The sold feed is DELETED as it ages, so `idx_sold_archive` is the comp source
  of truth — never `idx_listings`.** MLS PIN's sold feed is a rolling twelve-month
  window (measured 2026-09-20: 2025-09-17 to 2026-09-18, to the day), and
  `idx-sync`'s retention sweep removes what falls out of it. `idx_archive_sold(p_mls)`
  runs on **every upsert batch** of the sold feed, with that batch's MLS numbers,
  before the sweep. It copied the whole archive on every slice until 2026-09-27,
  when fifteen of sixteen nightly runs timed out doing it; per batch, the work is
  bounded by 500 rows rather than by the size of the archive. The zero-argument
  form still exists for a manual backfill and must never go back on a schedule.
  It is callable by `service_role` only — Supabase's default privileges grant every
  new function to `anon` and `authenticated` BY NAME, so `REVOKE ... FROM PUBLIC`
  alone left it open to the anon key; revoke from those roles explicitly, and the
  test bootstrap now reproduces those defaults so a missing revoke fails. The
  archive is scoped to the 17 served towns, MA only, sales only, modelled columns
  only: 7,495 rows a year against a 500 MB free tier. **The town list in that
  function is a deliberate mirror of `SITE.areaServed`**, and forgetting to add a
  town there means that town's sales are never archived — silently, and
  unrecoverably a year later.
- **Town names are NOT unique, and every comp query filters `state`.** MLS PIN's
  town table is `TOWN_NUM|LONG|COUNTY|STATE` and `generate-idx-towns.mjs` keeps
  only the first two, so Dover MA and Dover NH resolve to the same string. Measured
  on the live feed: Dover is 127 MA rows and **19 NH**, Concord 336 and 5, Belmont
  521 and 7, Winchester 479 and 2, Newton 997 and 3, Brookline 998 and 2. This is a
  pre-existing defect in `/search` itself — `?town=Dover` shows New Hampshire
  listings today — and `searchListings()` should get the same filter.
- **An unknown distance is not a near one.** A row with no geocode is included when
  no radius is asked for and excluded when one is. The inverse lets a sale from the
  far side of town be presented as half a mile away, and until the geocode backfill
  finishes that is most rows.
- **Price per square foot is not an adjustment rate.** The grid adjusts at the
  *marginal* rate from a regression on the comp set — typically 40–60% of average
  $/sqft, measured at $277 against a true $300 in the synthetic check. Adjusting at
  full average $/sqft overshoots by half the difference, which is the error
  [how-to-read-a-comp-massachusetts](src/data/blogData.ts) is written about.
  **Bedrooms are a selection axis, never a dollar line** — they are collinear with
  floor area and adjusting for both counts the same square feet twice.
- **Every adjustment is derived or dropped.** `deriveRates()` offers each feature
  to one multivariate OLS and keeps a coefficient only if it clears significance
  *and* has the sign the world has. A regression on nine houses will report a
  bathroom worth minus $200,000 often enough that not checking is not an option,
  and a wrong-signed adjustment is worse than none — it moves the estimate
  confidently the wrong way. Dropped features are named in "what this could not
  look at" rather than quietly omitted.
- **The time adjustment is Fannie Mae's, and zero is a real answer.** Mandatory
  for appraisals dated on or after 2025-03-01, where omitting it is named an
  unacceptable practice. `marketTrend()` returns exactly 0 when the slope fails
  significance or the sample is under twelve sales: the requirement is that the
  adjustment be *market-derived*, so inventing a drift the data does not support is
  the very fabrication it exists to prevent.
- **Below 5 comps it refuses; above 35% dispersion it withholds only the number.**
  `medianAskingRent` sets three for a median of asking rents in an editable field;
  this is a claim about one house next to someone else's asking price, so it needs
  more. When the comps disagree too much the range, the chart and the comp table
  still render — that disagreement is itself worth knowing.
- **Rentals are not valued; multi-family is, but only against its own unit
  count.** A sale estimate on a unit for rent answers nothing. Multi-family was
  refused until 2026-09-26 on the grounds that MF `bedrooms` is a total across
  units — true and irrelevant, since comps are always the same property type.
  What must match is the unit count, which `unitClass()` reads from MF_TYPE
  (A/D/F/G/H two-family, B/I/J/K three, C/L/M/N four, E/O/P/Q five-plus; 100%
  filled). Style is ignored on MF, where the column has no codebook. MF is the
  weakest type because it trades on rents the feed does not carry, and the panel
  says so.
- **`style` is a comma-separated SET and the codes collide across property types.**
  "A,D" is a real value; "A" is Colonial on a single-family and Detached on a condo.
  Compare with `styleSet()` overlap, always within one `prop_type`. An **unknown**
  style is not a mismatch — treating it as one counts against every listing
  whose agent left the field blank. Since 2026-10-09 style is a PREFERENCE in
  `compWeight()` (a different style counts 0.7) and no longer a filter on the
  tight rungs: a Ranch the same size on the same street is still a comp.
- **The chart is hand-rolled SVG and plots RAW sale prices.** recharts is a
  dependency but is imported only by the admin-only lazy `CRMDashboard`, so using it
  here would drop the library into a public chunk, and `ResponsiveContainer`
  measures DOM width so it renders empty at first paint and on paper. Plotting
  *adjusted* prices would draw a tighter cloud corresponding to no transaction and
  fold the model's assumptions into the evidence offered for them; the adjustment
  is shown per-comp in the table instead. Champagne is a non-text mark here, which
  is the only thing it may be on white.
- **`SITE.valuation` is the compliance switch, and it exists before it is needed.**
  NAR's IDX policy authorises AVMs and permits MLS content for "developing market
  statistics", but an estimate shown *in immediate conjunction with a listing* must
  be disabled at an individual seller's request — and the feed carries no flag
  saying who has asked. `enabled: false` withdraws it sitewide; `suppressedMls`
  withdraws one. Suppression removes the **number**, not the comps or the chart.
  **Not yet checked against MLS PIN Attachment C**, the same open caveat
  [IdxDisclosure.tsx](src/components/IdxDisclosure.tsx) carries about its own wording.
- **Measured accuracy, 2026-09-26, with geocodes loaded: median absolute error
  10.2%, mean 14.3%, bias +4.5%, 74% within 20%** (SUPERSEDED by the 2026-10-09
  figures at the top of this section; kept for what it says about the
  instrument) — 413 real closings across the
  17 towns, `--per-town 12`. By type: condo 8.5%, multi-family 9.1%,
  single-family 13.3%. On a sample of 90 live active listings statewide, the
  panel appears on 80. `node scripts/valuation-backtest.ts` is the instrument: it
  holds each home out of its own comp set, removes every sale that closed after
  it (without that the model is shown its subject's future and the error comes
  back flattering and meaningless), and looks the home's coordinate up exactly as
  the page does — it passed none until 2026-09-26, and would have reported the
  geocoding as worthless. Read the BIAS before the error. Re-run after any change
  to the tiers, the grid or the weighting.
  - **`--no-geo` runs the same homes with no coordinates**, which is how to see
    what geocoding buys: overall 11.3% → 10.5%, condo 10.8% → 8.5% (a sale in the
    same building is the best comp there is), single-family roughly a wash. The
    backfill covers 94.8% of addresses (22,534 of 23,758; rentals excluded, since
    a rental is never a subject or a comp). Comps in towns outside the 17 are not
    geocoded and fall through to the ZIP rung.
  - **The same-ZIP rung is what runs without a coordinate**, and it exists
    because "same town" fails in big towns: Boston is one MLS town from Back Bay
    to Mattapan, and single-family there was 26% off at town level, 12% at ZIP
    level (bias −11.5% → +1.4%). ZIPs track Boston's neighbourhoods closely.
  - **Rates come from the whole pool; the comps come from the ladder.** Five
    sales cannot support five regression coefficients, so `deriveRates` runs on
    every time-adjusted sale of the type in the town and the comps only supply
    the prices those rates adjust. `TIER_TARGET` (8 before a rung was trusted)
    existed for the same reason and was removed on 2026-10-09: with the likeness
    band fixed it measured as no different from stopping at five.
  - **Single-family runs ~6% high and that is most likely condition**, which no
    field carries: a house that needs work sells below comps the model cannot
    tell it apart from. That is the case for photo condition scoring, not for more
    tuning of the grid.
  - A town that stays badly off is worth adding to `suppressedMls` rather than
    explaining away. Concord (about −10%) is the outlier to watch.
- **The number is withheld — the range and comps still shown — whenever it would
  be a projection rather than a reading.** Appraisal practice requires comps to
  BRACKET the subject, and the live listings showed why. A subject larger or
  smaller in floor area than every comp gets no single number (a $2.7M Hanover
  house resolved against ten smaller sales came out 48% under its ask). So does a
  single-family or multi-family whose lot is more than 1.5x the largest comp's:
  a ten-acre Mansfield development parcel was valued as the ranch on it, "57%
  above". Lots are checked on the large side only, where price turns into land
  value; condos never, since their `acres` is the complex's. `withheld` carries
  the reason so the panel can say it in plain words. Measured cost: about 5% more
  homes show a range instead of a number, and the numbers shown got better.
- **A list price under $10,000 is a placeholder, not a price.** Listings are
  entered at $1 for auctions and "price on request"; compared with an estimate it
  printed "asking is 100% below" on a live Chicopee listing, and would have
  stretched the chart's axis to zero. `comparableAsking()` returns null for it, so
  there is no comparison and no mark on the chart — the estimate itself still shows.
- **Comps come from every town, not just the 17.** `idx_comparable_sales` reads
  the live sold feed (all towns, twelve months) UNION the archive (seventeen
  towns, growing), deduplicated on the archive's primary key — a sale counted
  twice would carry double weight in the median. Before 2026-09-26 it read only
  the archive, so ~88% of listings on `/search` could never show an estimate.
- **…and it reads them from `idx_comp_pool`, a materialized view, because the
  function was too slow to answer.** Kevin could not find the estimate on
  2026-09-27 because on many listings it never arrived: called as a function,
  `idx_comparable_sales` read **45,764 buffers in 7.4 s with everything in
  cache**, against 1,620 buffers and 23 ms for the same SQL with literals, and
  under load it hit the 8-second timeout. Two causes, both worth knowing for any
  future SQL function here: a `LANGUAGE sql` function with a `SET` clause is
  **never inlined**, so its body gets a generic plan with the parameters as
  unknowns; and in a generic plan **`(p_x IS NULL OR col = p_x)` cannot be an
  index condition**, so it walked every sale of the type in the state and ran
  `idx_address_key()`'s regexes on each one to join geocodes. The pool is
  archive ∪ live sold feed, deduplicated, sanity-banded, with lat/lon joined on,
  written in `(prop_type, state, town, settled_date DESC)` order and rebuilt
  NON-concurrently by pg_cron at 05:55 UTC after the sold feed (a concurrent
  refresh would let that physical order decay). The function now does plain
  equalities on that index and answers in 13 ms. `p_town` is required — NULL
  returns nothing. Staleness is at most a day, the sold feed's own cadence. The
  SQL tests refresh the pool after every block that changes data, and the test
  bootstrap stubs `cron`.
- **`ValuationSummary` renders nothing while it waits**, so a slow lookup is
  indistinguishable from "no estimate". Check a live listing in a real browser
  when the estimate "is missing" — `docker run mcr.microsoft.com/playwright/python`
  with a short script logging the `idx_comparable_sales` response is how the
  timeout above was found.
- **The estimate is stated beside the asking price, not only in the panel.**
  `ValuationSummary` is one line under the price that links down to the working.
  The panel alone sat below the mortgage calculator, where it was on the page and
  effectively invisible. Both read `useListingValuation`, which react-query keys
  on the MLS number, so they make one request. Active listings only: on a sold
  one the sale price is the fact.
- **The panel must not contradict [/home-valuation](src/pages/HomeValuation.tsx)**,
  which is an indexed money page arguing that automated estimates cannot see
  condition. It agrees with that page in its own words and links to it, rather than
  overselling. Its `<h2>` interpolates the address, like every heading on that page.
- **`idxComps.ts` carries a scoped `CompsSchema` cast, and it is temporary.**
  `types.ts` cannot describe `idx_geocodes` or `idx_comparable_sales` until the
  migrations are pushed and it is regenerated. Unlike the deleted `db` escape hatch
  this asserts a *precise* schema that the compiler still checks, in one module —
  but delete it and switch to `supabase` directly after regenerating.

### Sold data in CockroachDB — BUILT AND TESTED, NOT YET SWITCHED ON

**State on 2026-10-06: every piece below is deployed and inert.** No CockroachDB
cluster exists yet; `SOLD_DB_URL_RW` / `SOLD_DB_URL_RO` are unset, so the sync
writes nowhere new and `SITE.soldData.backend` is `'supabase'`, so the site reads
sold listings exactly as it always has. Everything in "The price estimate" above
describes what is LIVE. This section is what replaces the sold half of it.

- **Why a second database.** Supabase's free tier is 500 MB shared with the CRM,
  so sold listings were deleted when they aged out of MLS PIN's twelve-month
  window and the archive that outlives it was cut to seventeen towns and a third
  of the columns — 7,106 rows against 98,921 in the feed. CockroachDB's free
  allowance is 10 GiB; a year of sales statewide with every column is about
  0.2 GiB. `idx_sold` there is the whole feed, every town, every field, rentals
  included, and NOTHING IS EVER DELETED FROM IT. The writer's login has no DELETE.
- **Only sold data moves. Active listings stay in Supabase**, read directly by
  the browser as now. `/search` for homes on the market is the part that must
  never break and it does not depend on this at all.
- **Azure SQL's free offer and Cosmos DB were both considered and ruled out**
  (Kevin asked, 2026-10-06). Azure SQL free is 100,000 vCore-seconds a month —
  about 55 awake hours at the smallest size, which the sync alone spends — after
  which the database is paused until the next month, and each wake takes about a
  minute. Cosmos DB is a document database: no joins, no SQL functions, so the
  estimator and search would be rewritten from scratch.
- **REQUEST UNITS ARE THE CONSTRAINT, NOT STORAGE.** The free allowance is 50
  million a month and a cluster that spends it is DISABLED until the next.
  Rewriting 99,000 rows nightly, the way the Supabase sync upserts every row to
  stamp `synced_at`, would cost roughly twice that. So `writeSoldBatch`
  ([soldDb.ts](supabase/functions/_shared/soldDb.ts)) hashes each feed row, reads
  the stored hashes for the batch from a narrow covering index, and writes only
  rows that are new or changed. There is no `synced_at` over there, no retention
  sweep, and a night on which nothing changed writes nothing. **Do not add a
  "touched at" column to `idx_sold`** — it turns every row into a write.
- **One table replaces three things:** the sold half of `idx_listings`,
  `idx_sold_archive`, and the `idx_comp_pool` materialized view that existed to
  union them. With one table there is nothing to union and no nightly rebuild.
  Coordinates are copied onto each row when it is written (and pushed later for
  addresses geocoded after the fact — the `soldGeocodes` body), so the comp query
  filters on distance without a second database. `idx_geocodes` itself stays in
  Supabase, where the geocode script writes it.
- **[sold-api](supabase/functions/_shared/soldRead.ts) is a fixed set of
  questions, not a query interface** — `search`, `count`, `byMls`, `similar`,
  `comps`. Every statement is written there and every value bound as a
  parameter; it connects with a login that can only SELECT. It is public (the
  anon key is in every browser), which is also why totals are cached for ten
  minutes: a count is the one answer no index shortcuts.
- **Rows come back shaped like `idx_listings` rows**, so no page changed.
  [soldApi.ts](src/lib/soldApi.ts) is the only caller, and `idxSearch.ts`,
  `idxComps.ts` and `favorites.ts` route their sold branches through it when
  `SITE.soldData.backend` says so. `listingByMls` asks Supabase first and the
  sold database only on a miss.
- **What is KEPT is not what is SHOWN.** `comps` reads every sale ever stored;
  the ops that display a listing are limited to `DISPLAY_MONTHS` (12, the window
  MLS PIN's own feed shows). Whether older sold listings may be displayed is a
  question for MLS PIN's rules — the same open caveat `SITE.valuation` carries —
  and when it is answered it is that one constant.
- **Three CockroachDB differences that each cost a failed run, so they are
  written down:** a bare `6371.0088` is a DECIMAL and will not multiply by the
  FLOAT `asin()` returns (cast it); a `VALUES` list of bare placeholders is
  refused with "could not determine data type of placeholder" (use `unnest` of
  cast arrays); and postgres.js returns INT8/DECIMAL as strings and DATE as a
  `Date` unless told otherwise — `openSoldDb` installs three type parsers, and
  without them a sale date serialises as midnight UTC, the evening before.
- **`sh cockroach/tests/run.sh` is the check** — 86 assertions against a real
  single-node cluster in Docker, run in Deno because the code under test is an
  edge function's. The comp assertions restate `idx_comps_test.sql`: a comp query
  cannot cross a state line, and an unknown distance is not a near one. On
  2026-10-06 the real archive was imported into a local cluster and `comps`
  returned row-for-row what `idx_comparable_sales()` returns live, distances to
  six decimals, in every case the local data covered.
- **While both databases are written, a CockroachDB failure does not fail the
  sync.** It is recorded in `idx_sold_runs` over there and returned in the
  function's response, and tomorrow's run offers the same rows again. That has to
  be REVERSED at the last step, when Supabase stops holding sold rows: from then
  a failed write is a lost day and must be a red run.
- **`idx-sync` refuses anything but the service role, every mode.** The feed
  sync accepted any valid key until 2026-10-28, so the anon key in every
  browser could start an MLS PIN login and a full rewrite. The vault's
  `idx_sync_service_key` was confirmed to be the service role's that day
  (`20261028120000_tighten_access` prints the role claim of it, never the key).

**The cutover, in order — only step 5 changes what a visitor sees:**

1. Kevin creates the cluster and sets the two secrets (steps in the 2026-10-06
   handover; no AWS account is involved — CockroachDB hosts it).
2. `cockroach/schema/001_idx_sold.sql`, then `002_roles.sql` after the two SQL
   users exist.
3. `{"importArchive":true,"offset":N,"limit":1000}` until `more` is false, then
   let one full night of the sold sync run. Add the `soldGeocodes` cron.
4. Row counts match; `node scripts/valuation-backtest.ts` gives the same answer
   against the new database (it needs a mode for that — not yet written).
5. `SITE.soldData.backend = 'cockroach'`.
6. A week later: the sync stops writing sold rows to Supabase and starts failing
   on a CockroachDB error; then the Supabase-side sold rows, `idx_sold_archive`,
   `idx_comp_pool` and its cron are removed. Kevin runs that deletion himself.
   The booklet's listing field and Send listings (`scope="all"`) also find sold
   listings in `idx_listings` and will stop offering them when they go; they need
   an address search on the sold database first.
   **The sync must keep writing UAG rows to Supabase**, because they arrive in the
   sold feed and `/search` reads them beside what is for sale: "stops writing sold
   rows" means SLD and RNT. A mix on one page cannot span two databases.
   **Before that deletion, `fill_listing_favorite()` has to change**: it copies a
   saved home's snapshot out of `idx_listings` and refuses a number it cannot
   find there, and since 2026-10-09 a sold home can be saved — so with the sold
   rows gone, the heart on every sold listing would answer "That listing is no
   longer available to save".
   **So does `/investments`' rent**: it reads LEASED rents from the sold RN rows
   in `idx_listings` (`rentEvidence()` in investmentData.ts), and the sold-api
   has no rentals question. Add a `rentComps` op — town, state, twelve months,
   the same columns — and route that read through it first, or every rent on
   the page falls back to asking rents.
   **And the monthly market reports**: [marketFetch.ts](src/lib/marketFetch.ts)
   reads closings, homes under agreement and signed leases from the sold rows
   of `idx_listings` and from `idx_sold_archive`. Move those reads to the
   sold-api (it needs a by-town question for all three) before the deletion, or
   the next report after it is built from an empty year — sync-market refuses
   an empty year, so it fails red rather than publishing zeros.

### Rental applications (`/apply`, `/rentals`, `/admin/applications`)

RentSpree's model: the admin creates an invite in `/admin/applications`, shares
`/apply/<token>`, and the recipient creates an account and fills the form. It
replaces the Greater Boston Real Estate Board's **RH101** paper form.

- **The RH101 form is copyrighted by GBREB** (© 1969) and may not be reproduced.
  What ships is our own document collecting comparable information — do not copy
  its layout, wording, or form ID onto the page.
- **No SSN and no bank account numbers**, both of which the paper form collects.
  Storing either is real breach and compliance exposure and nothing here needs
  them; screening that requires an SSN is ordered through a bureau, which takes
  it directly. **Do not add them back** because the paper form has them.
- **No "are you a convicted felon?" question.** Blanket criminal-history
  screening is the subject of active MA and federal fair-housing guidance and the
  1969 form predates all of it. Restoring it is a decision for a broker and
  counsel, not a default. The fair-housing notice in `ConsentsSection` is a real
  obligation, not boilerplate — it names the classes Massachusetts protects
  *today*, which is a longer list than the original.
- **Source of income is a protected class in MA**, which is why the Other Income
  section is optional in full and asks rather than demands.
- **`rental_application_invites` has NO read policy for anon or authenticated.**
  A token is resolved only by the `rental-application-invite` edge function under
  the service-role key, which returns just the label and property. A SELECT
  policy filtered by token would let anyone enumerate the table. Every failure —
  unknown, expired, revoked, claimed by someone else — returns the identical
  `{valid:false}`, because distinguishing them makes the endpoint a
  token-guessing oracle.
- **There is no applicant INSERT policy on `rental_applications`.** Rows are
  created by that same function, which is the only thing that can verify an
  invite; an INSERT policy would let any signed-in user create an application
  with no invite at all.
- **RLS is scoped by row, not by column**, so the applicant's UPDATE policy alone
  would let them set their own status to `approved`. The
  `guard_submitted_rental_application` trigger is what actually restricts them to
  `draft`/`submitted`/`withdrawn` and prevents reassignment.
- **The applicant's edit window closes when REVIEW starts, not at submit**, and
  `isApplicantEditable()` mirrors rule 1 of that trigger. If the two ever
  disagree the applicant sees enabled fields and a save the database refuses.
  It froze at submit until 2026-09-13, which fitted a form where every section
  was required; once everything below the applicant's own details became
  optional the intended flow is to send a PDF and five fields and fill the rest
  in later, and the old rule forbade exactly that. The same change fixed a branch
  that could never run — the trigger permitted the applicant to set `withdrawn`,
  but had already rejected every update where `OLD.status <> 'draft'`, so an
  application could not be withdrawn from the only state anyone would withdraw
  from.
- **`submitted_at` is pinned to the FIRST send, by the trigger.** `submitApplication`
  sets it on every submit, so without that pin each later edit would move the date
  the admin's list sorts by. The consent timestamps deliberately DO re-stamp: the
  applicant is certifying the version that will now be read. A client cannot be
  the thing that decides what either timestamp means, which is why the pin is in
  the database.
- **Withdrawing is not a return to draft**, and the trigger refuses that
  transition. An application that quietly left the admin's list would leave them
  waiting on a decision nobody was going to make. It is a trigger rather than an RLS predicate deliberately: as RLS
  the row goes silently invisible to UPDATE and the applicant sees a successful
  save that changed nothing.
- **The answers live in one `jsonb` column, so
  [src/lib/rentalApplication.ts](src/lib/rentalApplication.ts) is the real
  contract**, not the generated Supabase types. Everything reading or writing an
  application goes through it, the way `submitContact.ts` owns both contact
  forms. `hydrateApplication` merges a stored draft over the empty document with
  `safeParse`, so a draft written before a schema change still opens.
- **Nothing on the draft path may validate against `rentalApplicationSchema`.**
  Two bugs came from this, and both were live in production on 2026-09-13.
  `emptyApplication()` was `rentalApplicationSchema.parse({...})` passing `''` for
  the fifteen `req()` fields — `.min(1)`, so the blank document could never
  satisfy the schema it is the blank document OF. It threw inside
  `hydrateApplication`, so every applicant opening an invite got "Could not open
  the application" and not one could start one. It is now a literal annotated
  `RentalApplicationData`, which makes `tsc` the drift check — stronger than the
  parse pretended to be, and checked at build time rather than in front of the
  applicant. `hydrateApplication` then ended with `safeParse(merged)` falling back
  to the blank document, which for a draft always failed for the same reason: the
  effect was silent and worse than an error, since a draft in the database came
  back as an empty form. It now merges and does not validate — `deepMerge` keeps a
  stored value only where its type matches the blank document's, which is the
  shape guarantee that path actually needs.
- **Only five fields are required, and they are all in the first section.**
  First and last name, date of birth, email, phone — plus the consents at submit.
  Residence, employment, references, household and the unit were required until
  2026-09-13 and are now optional, because the second path this form has to
  support is the applicant who already completed an application on another
  agency's paperwork: the useful thing to do with that is read their PDF, not
  refuse their submission for want of an employer. The Documents section is the
  alternative to answering the questions, which is why it renders SECOND — right
  after the required part and before the optional run — and why nothing in that
  run blocks a submit.
- **`SECTION_GROUPS` is what makes that legible.** The sticky index renders four
  headed runs in document order — what we need, or upload it, the full
  application, sign and send — so the shape of the document is readable before
  any of it is. A section's `group` and the DOM order must agree, or the index
  describes a page that is not there. Nothing in the index or the form says
  "optional" any more (removed 2026-10-06 at Kevin's request, along with the
  "The rest is optional" box); the sections are still optional in the schema,
  which is what actually decides whether a submit goes through.
- **A link asks for the full application OR documents only** (Kevin,
  2026-10-29: some applicants already filled one in elsewhere). `form` on the
  invite is chosen on "New link"; the invite function copies it onto the
  application when the link is claimed, and from then on the APPLICATION's
  copy decides what its form shows — on /apply, /rentals and the admin view
  alike. Documents only shows three sections: About you, Documents (with "a
  completed application you already have" first) and the signature, whose
  certification then covers documents rather than answers. Both forms enforce
  the same things at submit, because nothing the full form adds is required;
  only what is shown differs. `guard_rental_application_form` RAISES if anyone
  but the admin or the service role changes an application's form (RLS is
  scoped by row, not by column). The email and the /apply lede follow the
  link's form. **Deploy order matters: the migration, then the
  rental-application-invite function, then the site** — the function selects
  the new column and fails on every link without it. `rentalApplication.ts`
  carries a scoped `InviteFormSchema` for the one insert that writes `form`,
  until types.ts is regenerated.
- **Every section is numbered, in the index and on its heading**, from
  `sectionNumbers(form)` through the `SectionNumbers` context, so the two can
  never disagree; numbers run 1–12 on the full form and 1–3 on documents only.
- **The rule between document kinds is gray-300**, not gray-100: at 100 the
  kinds read as one paragraph (Kevin, 2026-10-29).
- **The index's current line comes from `useActiveSection`, not an
  IntersectionObserver.** An observer's callback receives the sections whose
  state just CHANGED, not the ones on screen, so "pick the topmost entry" gave a
  different answer scrolling down than up: on a tall window a short section was
  lit while mid-screen and had handed over to the next by the time it was being
  read, and a jump link lit the PREVIOUS section, whose bottom edge lands exactly
  on the observer's margin (112px scroll-margin minus the 24px gap is 88px).
  The hook asks one question with one answer — the last section whose top has
  reached a line under the navbar — and `jumpTo` holds a clicked section until
  the reader scrolls. [Roadmap.tsx](src/components/Roadmap.tsx) still has the
  old pattern; its steps are tall enough that it has not shown.
- **The required section is a `<div>`, not a second `<form>`.** Only the element
  around the submit button needs to be one; wrapping the applicant's details made
  Enter in a name field submit a document barely begun.
- **Draft and submit validate differently on purpose.** The form's resolver uses
  `rentalApplicationSchema`; the submit-only rules (both consents, a signature
  matching the typed name) live in `submissionSchema` and run once inside
  `submitApplication`. Validating those on every keystroke puts a half-filled
  form permanently in an error state, and autosave must never refuse to save.
- **The PDF is a SECOND rendering of an application, and that is a knowing
  exception.** `window.print()` can save the page as a PDF and Cmd-P still does — but
  JavaScript cannot reach those bytes, so there is nothing to append the uploaded
  documents to, and a merged file is the thing an owner actually gets sent. So
  [applicationPdf.ts](src/lib/applicationPdf.ts) lays the document out again with
  pdf-lib. The mitigation for the duplication is `PDF_FIELDS` plus a check that
  walks the blank document's leaves and asserts every one is covered — 75 of them
  today — so a field added to the schema and forgotten there is caught by a test
  rather than by an owner reading a PDF with a gap in it. Re-run that check after
  any change to the schema.
  - Empty answers are OMITTED and so is a boolean `No`, the same rule the page
    follows: a PDF of forty "—" rows says nothing.
  - Uploaded PDFs are merged page-for-page with `copyPages`, not rasterised, so a
    twelve-page tax return stays readable and selectable. Images are contained,
    never cropped — a licence with its edges cut off is not a copy of a licence.
  - **pdf-lib embeds only PNG and JPEG.** WEBP and HEIC go through a canvas
    first, and Chrome cannot decode HEIC at all, so that path ends in a page
    naming the file rather than in a silently missing document. Same for a
    password-protected PDF and a download that fails.
  - `import('pdf-lib')` is dynamic on purpose. It is ~400 KB, it lands in its own
    chunk, and no prerendered page references it — verified in `dist/` after a
    build, which is where to check it again.
- **One rendering of an application.** `RentalApplicationForm` in `readOnly` mode
  is what the applicant sees after submitting *and* what the admin reads, so the
  admin's copy cannot quietly omit a field the form collects. That is also why
  the print rules in [index.css](src/index.css) style **disabled** inputs: on
  paper the document is a page of them, and left alone they print as grey text in
  grey boxes.
  - **The admin can also EDIT it, behind an explicit "Edit answers" toggle**, and
    it is the same form again rather than an admin-only editor that would have to
    be kept in step with it. The database always permitted this —
    `guard_submitted_rental_application` returns early for `public.is_admin()`, so
    the freeze at submit was never the admin's — but the form opens read-only, so
    turning it on is a deliberate act and a stray keypress while reading somebody
    else's submitted application cannot become a silent edit. `showSubmit` is a
    prop separate from `readOnly` for this: the admin's edits autosave, and there
    is no submit button, because submitting re-stamps the consent timestamps and
    those are the record that a named person authorised a named version. Leaving
    the application re-reads the row, since autosave has already made the copy in
    state stale.
- **There is one Download PDF button and no Print button beside it.** The
  browser's own dialog prints the page on screen, which can never include the
  attachments, so the two buttons produced two different PDFs of the same
  application — a choice nobody should have to make. Cmd-P still prints the page,
  which is why index.css keeps styling the disabled inputs for paper.
- **`/rentals` is the applicant's own applications and the admin does not have
  it.** `listMyApplications` filters on `applicant_user_id`, and that filter is
  NOT redundant with RLS: the applicant policy is scoped to `auth.uid()`, but the
  admin policy beside it is FOR ALL over every row, so for an admin the unfiltered
  query returned every application on the site and the page whose subject is
  "yours" listed other people's. RLS is a ceiling on what a query MAY read, not a
  statement of what it MEANS. The profile menu hides the entry for an admin and
  the page redirects them to `/admin/applications`, so the two copies of the same
  rows cannot be confused — only one of them can correct an application.
- **`signUp` takes a `redirectTo`, and `/apply` passes its own URL.** Confirming
  an email address lands wherever `emailRedirectTo` says, and `AuthContext` hard-
  coded `window.location.origin` — so somebody who signed up from `/apply/<token>`
  confirmed their address and arrived at the HOMEPAGE, with the token in the URL
  they had just left. The client is PKCE with `detectSessionInUrl`, so returning
  to `/apply/<token>?code=…` exchanges the code and the page's effect claims the
  invite. **The URL must be in Supabase's redirect allow-list** (Authentication →
  URL Configuration); anything not matching falls back to the Site URL and the
  homepage problem returns silently. `src/hooks/useAuth.ts` has its own `signUp`
  that `/auth` uses and this change does not reach — see the note about the two
  `useAuth` implementations.
- **`/apply` does not redirect to `/auth`.** That page navigates to the broken
  `/complete-profile` on signup and would lose the token, landing the applicant
  signed in with nothing to apply for. `InviteSignIn` authenticates in place and
  the page's effect claims the invite as soon as a session exists.
- **The `db` escape hatch is gone, and it must not come back.** While
  `types.ts` did not know these tables, `rentalApplication.ts` carried a cast
  scoped to their three names; the types were regenerated on 2026-09-13 and it
  was deleted. Real typing immediately caught both jsonb writes passing
  `Record<string, unknown>` where the column is `Json`. After any schema change
  here, regenerate rather than reintroducing a cast — a blanket `as any` on
  `supabase` is what once switched off type checking for every Supabase call in
  the app.

- **An applicant becomes a CRM contact through a trigger, not the client.**
  `contacts` and its value tables are admin-only under RLS, so the browser that
  has the applicant's name in it is the one thing that cannot file it;
  `trg_rental_applications_crm` fires on the denormalised name/email/phone
  columns, which `saveDraft` already keeps in step. It is tagged `Renter` and the
  source is `Rental Application & <street, town>`, matching the
  `Open House & <address>` convention. `contacts_view` already exposes source,
  birthday and tags, so the CRM needed no change to show any of it.
- **`crm_upsert_contact()` is the ONE find-or-create for a contact.**
  `submit-contact`, `submit-open-house-signin` and `submit-event-signin` each
  carry their own ~250-line hand-rolled copy of that dance; this is deliberately
  not a fourth, and those three should move onto it. Three behaviours in it are
  decisions, not details: it refuses a row with no name or no way to reach
  somebody (an unactionable contact is worse than none); `p_prefer_new` means the
  person typed this about themselves, so an applicant fixing their own phone moves
  the contact onto it while a bulk import never overwrites; and `source_id` is
  never overwritten either way, because it records how somebody FIRST arrived and
  is what the CRM filters on.
- **`p_match_email`/`p_match_phone` are why a correction is not a duplicate.**
  Dedupe keys on current values, so an applicant changing their email AND phone in
  one save has nothing left that matches and forks into a second contact. The
  trigger passes the OLD values for matching only. This was caught by running the
  migration against a real Postgres — the 30 assertions are worth re-running
  after any change here, since nothing in CI covers SQL.
- **The CRM sync can never fail an applicant's save.** The trigger is AFTER, and
  the upsert is wrapped in an exception block that raises a WARNING. Someone
  filling in a form must not be blocked by a duplicate-key race on our side.
- **`tenancy` keeps the address and the unit apart, and `formatTenancyAddress()`
  puts the unit against the STREET, not at the end of the line.** Appending it
  produced two spellings of one address in the same admin list, because what sits
  in `propertyAddress` depends on when the row was seeded: rows from before the
  seeding fix hold the whole formatted property and read "42 Newman St · Unit 3,
  Malden, MA 02148", while rows written since hold the address without the unit
  and read "42 Newman St, Malden, MA 02148 · Unit 3". Same unit, two renderings,
  and an address that renders two ways is an address no list can group. The unit
  now goes after the first comma-separated part — the street line in every shape
  this field has held — so old and new rows read identically without rewriting
  any of them. It also skips the unit entirely when the address already names it
  — seeding passes `withUnit: false` for that reason — and the word-boundary
  check is why a unit of "3" does not match the 3 in a street number.
- **The property is five fields, and `formatProperty()` is the only thing that
  turns them into a line.** `property_address` was one free-text field, which made
  it the one part of an invite that could not be reused — "12 Elm St, Needham MA"
  and "12 Elm Street" are the same unit and no query can tell. It now means the
  STREET line, with `unit`, `property_town`, `property_state` and `property_zip`
  beside it, so `/admin/applications` can offer the properties already used and
  the applicant's tenancy address is seeded complete. Existing invites keep
  working: the three new columns are nullable and `formatProperty` omits what is
  absent. Every display — the invite label, the admin list, the "Applying for"
  card, the seeded tenancy line — goes through that one function, and the edge
  function carries a deliberate mirror of it for the email, because the address in
  the email disagreeing with the address on the page is the failure this prevents.
  Same arrangement as the town/ZIP normalisation shared between
  `sync-listings.mjs` and `fromRow`.
- **The invite's street field suggests addresses from MassGIS**
  ([massgis.ts](src/lib/massgis.ts), [AddressAutocomplete](src/components/admin/AddressAutocomplete.tsx)).
  "151 wash" offers "151 Washington St, Cambridge, MA 02139" and picking it fills
  town, state and ZIP. MassGIS because it is the Commonwealth's own address
  points, free, keyless and CORS-open to kevinhoang.co — Google Places needs a
  billed key, Nominatim's policy forbids autocomplete, the Census geocoder has no
  suggest. The locator ignores both its `location` bias and a town typed after the
  street, so it runs twice: once boxed to Greater Boston/MetroWest, once statewide,
  local first. Suffixes are normalised to USPS abbreviations, which is what makes
  it serve the same purpose as the reuse picker — one canonical spelling per
  address. A building's unit range ("#1-12") is shown as a hint under Unit and
  never written into it. Failure is silent: the field stays plain text.
- **The ZIP field is not `inputMode="numeric"`.** A leading zero is exactly what a
  numeric field eats, and 8 of 10 ZIPs on this site start with one — that is the
  same import bug that once rendered "Newton, MA 2459".
- **`/admin/applications` is a list of properties, and each one has its own
  page** (`?property=<propertyKey>`, so no rewrite). Until 2026-10-18 it was
  every property's applications and links on one page, a card each; Kevin asked
  for rows, the latest on top, each opening its page. An application takes its
  property from its INVITE: `groupByProperty()` keys on `propertyKey()` — the
  same street + unit + town key the reuse picker uses — read from the invite the
  application was claimed through, never from `tenancy.propertyAddress`. That
  field is editable on the applicant's own form, so two people applying for one
  unit can spell it two ways and would split in two; the invite is the admin's
  structured record of what the link was for. The typed address is the fallback
  only for an application whose invite no longer exists.
  - **The property with the latest SUBMITTED application is first**, and the
    list is two headed runs: properties with an application in, then those with
    none yet, newest link first. Sorting both by "newest activity" let a link
    sent this morning push yesterday's application down the page. A draft is
    not a submission.
  - **The pure half is [rentalProperty.ts](src/lib/rentalProperty.ts)**, moved
    out of `rentalApplication.ts` (which re-exports it) so
    `node scripts/applications-check.ts` can run it with no dependencies.
- **A wrong address is corrected on the property's page, and the correction IS
  the merge.** "Change address" rewrites every link of that property; "Move"
  rewrites one link of several (one that went out with the wrong address).
  Nothing is merged by hand: grouping is by address, so the next render files
  the link with the others at that address and the page follows it there.
  - **`propertyKey()` compares the street as the USPS writes it** — punctuation
    dropped, the last word abbreviated by massgis.ts's suffix table — and a unit
    without its `#` or "Unit", because Kevin corrects an address by typing it
    again and "12 Elm Street." has to find the "12 Elm St" MassGIS filled in. A
    typed address that matches a property already there takes that property's
    spelling on save, so one property does not read two ways.
  - **The label is rewritten with the address**: it is the "Applying for" line
    the applicant reads, and it was derived from the address in the first place.
  - **Applications on the link move too, but only where their copy is still
    the link's** (`retargetTenancy`). Opening a link copies the property into
    the applicant's tenancy section; they may have corrected it since, and their
    words are not ours. Each row is read again before it is written, because
    `data` is one jsonb document and a copy loaded with the page would undo
    whatever the applicant typed since.
  - A link created before the address became its own field has only a label,
    and its editor starts from that label in the street field — correcting it
    is how such a link joins the structured links for the same unit.
- **`previousProperties()` keys on `propertyKey()`, not on the formatted
  line.** An invite recorded before the zip existed still matches the same unit
  entered later with one; the picker exists to stop the admin retyping an address,
  not to demand they retype it identically. Rent comes back as last time's and is
  a starting point, since it is the field most likely to have changed between
  tenants.
- **Documents are a separate table, and that is what keeps uploads open.**
  `rental_application_documents` is not `rental_applications`, so
  `guard_submitted_rental_application` — which freezes the answers once status
  leaves `draft` — does not freeze the attachments. An applicant can send the pay
  stub they forgot a week after submitting, and someone who filled in an
  application on another agency's form can upload that PDF and type nothing here
  at all. Folding documents into the application row would have made both
  impossible.
- **The `rental-documents` bucket is private, and `getPublicUrl` must never
  touch it.** `property-images` is public-read because a listing photo is
  published anyway; a pay stub is not. Reads go through `documentUrl()`, which
  mints a 300-second signed URL **on click** — a URL fetched when the list
  loaded would be stale by the time anyone used it, and a permanent unguessable
  URL to a tax return is a tax return on the open internet. The bucket is
  created in the migration rather than the dashboard, unlike the two older ones,
  because its `file_size_limit` and `allowed_mime_types` are the real control and
  have to be reviewable — the check in `uploadDocument` only produces the error
  message.
- **The object path never contains the applicant's filename.** It is
  `<application_id>/<uuid>.<ext>`; the original is kept in `file_name` for
  display. The path is keyed on the application and not the uploader so one RLS
  predicate on `storage.objects` covers the applicant and the admin, and a
  co-applicant added later would inherit access from the application.
- **`rental_application_documents` has no applicant UPDATE policy.**
  `admin_note` and `needs_replacement` are the only mutable columns and both are
  the admin's. This is the same lesson as the guard trigger next door — RLS is
  scoped by row, not by column — but here the answer is simply to grant no
  UPDATE rather than to write another trigger. There IS an applicant INSERT
  policy, unlike on `rental_applications`: owning an application row is what
  already required a verified invite, and that is what the predicate checks.
- **`guard_rental_document_count()` is the anti-abuse control, not a captcha.**
  Reaching an INSERT requires a confirmed account that claimed an unrevoked,
  unexpired invite, so this is not a public surface; what it needs is a ceiling
  on what one account can do — 40 documents per application, 12 per kind, 10 in
  any rolling ten minutes. It raises `check_violation` with a readable message,
  which `DocumentsPanel` shows verbatim.
- **`DocumentsPanel` is mounted outside the `<form>`.** A file input inside it
  feeds the `form.watch` subscription that drives the 2s autosave, and Enter in
  the "what is it?" label field would submit the application. That is why
  `RentalApplicationForm` closes its `<form>` after `ConsentsSection` and opens a
  second one around the submit button.
- **`documentUploads` is a separate prop from `readOnly`** for the same reason
  the tables are separate: `/rentals` shows a submitted application with every
  answer disabled and uploads still working.
- **The invite email is sent by the `send` action, which is admin-only and takes
  an invite id — never an email address.** `resolve` is public and `claim` needs
  only a session, so the one action that sends mail cannot lean on either; it
  checks `app_metadata.is_admin` off the JWT-resolved user, the same flag
  `public.is_admin()` and `AuthContext` read. Taking the id means the function
  looks the recipient up itself, so it cannot be used to mail an arbitrary
  person. The link's origin comes from the admin's browser so a preview
  deployment mails a link to itself, and anything not matching `*.kevinhoang.co`
  falls back to the canonical site. `sent_at` is stamped after a successful send;
  a failed stamp is logged and still reports sent, because the mail did go.
- **Several applicant emails means several invites, never one shared link.**
  The invite form takes up to six addresses (2026-10-08) and creates one invite
  and sends one email per address. An invite is claimed by the first account
  that opens it and is `{valid:false}` to everyone after, and each roommate is
  an applicant with their own income, references and signature — so a shared
  link would be a link only one of them could use. They arrive together because
  an application takes its property from its invite. The same address typed
  twice is one link; on a partial failure the form keeps only the addresses
  that got none, so retrying does not invite the others twice.
- **Copy link stays next to Send email.** Mail bounces, and a link the admin can
  paste into a text is the fallback that depends on nothing working.
- **The admin is emailed when an application is submitted, by
  `rental-application-submitted`.** The recipient is hardcoded in the function
  and nothing in the request can influence it: the caller sends an application id
  and every name, address and figure in the message is read back out of the
  database under the service-role key — the same shape as `send` taking an invite
  id rather than an address. It refuses anything that is not a *submitted*
  application the caller owns (or an admin's), and it returns one refusal for
  "does not exist" and "is not yours" so the endpoint cannot be used to find out
  which ids are real. `reply_to` is the applicant, because replying is almost
  always the next thing to do (spelled `reply_to` — see the Resend gotcha).
  - **`admin_notified_at` is what separates a re-send from a double-submit.** An
    applicant can edit and re-send until review starts and the updated version IS
    worth a second email; the same email thirty seconds later is a form submitted
    twice. Ten minutes is the line.
  - **It is invoked from `submitApplication` and can never fail the submit.** The
    row is already written when it runs; raising there would tell somebody their
    application had failed when it had not. A missed notice costs Kevin nothing
    but reading `/admin/applications` instead of being told.
  - **The guard trigger now exempts `service_role`, and that is not cosmetic.** An
    edge function under the service-role key bypasses RLS but NOT triggers, and
    `public.is_admin()` resolves `auth.uid()`, which is NULL there — so every rule
    applied to our own server and rule 6 silently discarded the stamp the notifier
    had just written. Silently, because a BEFORE trigger assigning to `NEW` is not
    an error: the UPDATE reports success and changes nothing.
  - **Rule 6 keeps `admin_notified_at` out of the applicant's hands** for the same
    reason `status` is not theirs — RLS is scoped by row, not by column.
    Suppressing the email announcing your own application is a self-defeating
    thing to want, which is exactly why nobody would notice it happening.
- **The invite prefills the applicant's email, so they supply name and phone.**
  `seedFromInvite` seeds `applicant.email` from the invite only when the field is
  blank — someone who signed up with a different address keeps theirs. This is
  why `inviteeEmail` is part of the `offer` the edge function returns; it is the
  address that person was already mailed at, and it leaves only for a token that
  resolved.
- **The credit report is the ONE required document, and the requirement lives in
  the component, not in `submissionSchema`.** Everything else stays optional on
  the original reasoning — a blocked submit over a missing pay stub is a worse
  outcome than an application you can ask about, and a person applying entirely
  by PDF has no form to submit at all, so no document requirement can reach
  them. The credit report is different because it is the one thing no other
  agency's paperwork carries across. `REQUIRED_DOCUMENT_KINDS` is derived from
  the `required` flag on `DOCUMENT_KINDS`, `DocumentsPanel` reports its list up
  through `onDocsChange`, and `RentalApplicationForm` refuses the submit and
  scrolls to the section. It is deliberately NOT in `submissionSchema`: a file is
  not a form value, so validating it there would put react-hook-form's resolver
  in an error state over something no field on the page can clear. The check runs
  once, at submit, next to where the submit-only consent rules run.
- **`DOCUMENT_KINDS` carries the credit-report instructions as `steps`.** "Upload
  your credit report" is the line applicants come back with questions about, so
  the Experian click path renders open on the page — not behind an accordion,
  which would hide the answer behind the step somebody is stuck on. The copy asks
  for ONE report from any of the three bureaus, not all three, and points at
  annualcreditreport.com, which is the federally authorised source; it is the
  applicant pulling their OWN report, which is why this still needs no SSN.
- **The requirement is stated in ONE place, next to the button it affects.** No
  "Required" badge on the section and no alarm over the empty one — a form that
  labels its own sections as demands reads as a gate rather than a request, and
  the applicant is being asked for their financial records by somebody they have
  not met. The section asks plainly and gives the steps; the line above the
  submit button names what is outstanding, in bone-and-champagne rather than the
  amber reserved for a file that has actually been rejected. The button stays
  enabled either way: a disabled control with no explanation is what people write
  in about.
- **`DOCUMENT_KINDS` is a plain annotated array, not `as const`.** The `id` union
  is declared beside it and mirrors the `kind` CHECK constraint in the migration,
  which is the real closed set. Deriving the union from the literal made the
  optional `required`/`steps` fields unreadable on the union of entry types.

- **Every dropdown is [NativeSelect](src/components/ui/native-select.tsx)**, not a
  bare `<select>`: Safari and every iPhone draw the browser's own arrow against
  the right border whatever the padding (Kevin, 2026-10-29). It draws its own
  chevron 12px in, and NOTHING ELSE: the border, height and padding are the
  caller's `className`. Without one it renders as grey text with no border,
  which is how Send listings' search shipped until 2026-12-15.

#### Leases are made in Kevin's paperwork app, not here

Kevin asked on 2026-10-29 to pick applicants on a property's page and have the
lease made from them. The first version was the site's own plain-English lease,
kept in `rental_leases`; on 2026-10-30 he asked for "New lease" to connect to
the paperwork app he built instead, and the site's lease, its table and its
check were removed (`20261030140000_drop_rental_leases` — it held no rows).
That app is the `real-estate-automate-paperwork` repo (FastAPI + React, in
Docker on his Mac at `http://localhost:8000`): it fills GBREB's RH201 lease
packet — lease, addendum, condition statement, lead paint, receipt — and sends
it for e-signature.

- **The site sends WHO, never what.** "New lease" lists the property's
  applications with checkboxes (approved ones ticked, drafts offered) and its
  button is a plain link, in a new tab: `SITE.paperworkUrl` +
  `/#/from-website?apps=<id>,<id>`, in the order listed, which is the order they
  sign. The paperwork app reads each application and its invite out of this
  project itself, with the secret key it already holds for the CRM (Settings ›
  CRM there; `backend/applications.py`), and makes the lease: the address,
  unit and rent from the newest of their links, the tenants, the earliest
  move-in with that applicant's term, the occupancy. Pets, children and vehicles
  become notes at the top of the lease — the standard addendum says no pets, and
  only Kevin changes that.
- **The same applicants open the same lease.** The lease records
  `from_website.applications`, so the link opened again (a double tap, Back)
  opens it rather than making a second. A different set of people is a new lease.
- **It works only where the browser can reach the app.** On the Mac that is
  localhost; a phone reaches it only on the same Wi-Fi, at the Mac's address.
  The Cloudflare tunnel at paperwork.kevinhoang.co serves the signing pages
  (port 8001) and nothing else. Do not put the editor behind it to "fix" that:
  the editor has no login.
- **The application's field names are a contract with that repo.**
  `applications.py` reads `applicant`, `currentResidence`,
  `tenancy.desiredOccupancyDate`/`leaseTermMonths`, `household.totalOccupants`/
  `pets`/`minorChildren` and `vehicle` from `data`, and `property_address`,
  `unit`, `property_town`, `property_state`, `property_zip`, `monthly_rent` and
  `created_at` from the invite. Rename one here and change it there.

### Open house sign-in (`/open-house`)

- **The address field finds the listing, and the guest's email links to it.**
  [ListingLookup](src/components/admin/ListingLookup.tsx) suggests active
  listings for a typed address or a pasted MLS number (`suggestListings()` in
  [idxSearch.ts](src/lib/idxSearch.ts)); choosing one stores the MLS number on
  the sign-in and puts a card for that home — photo, price, a button to
  `/search/<mls>` — in the confirmation email. Before 2026-10-06 the email named
  an address and linked to nothing, so the guest looked the house up on Zillow.
  A house not in the feed is still typed by hand and simply carries no link.
- **Choosing a condo puts its unit in the Unit box** (`splitUnit()` in
  [listingUrl.ts](src/lib/listingUrl.ts), applied in the sign-in's `onSelect`). The
  feed's `address` ends with the unit ("170 Gore St Unit 417"), and until
  2026-10-18 all of it went in the street box. The unit is taken off the end
  using the feed's own `unit_no`, never guessed from the text, and comes back as
  written in a box ("#1" is "1"); the sheet's "<street> Unit <unit>" then puts
  the line back as it was. Measured on 1,000 live condo rows: every one split.
  A line that does not END with its unit is not split, or the unit would print
  twice. The showing tours and the booklets still take the whole line.
- **`open_house_sign_ins.mls_number` is nullable and has NO foreign key.**
  `idx_listings` is a cache: idx-sync deletes a row the moment MLS PIN stops
  sending it. A foreign key would either block that delete, which is a
  compliance problem, or cascade it into the sign-in and erase a lead because a
  house sold.
- **The listing in an email is read on the server, by MLS number, never taken
  from the request.** `submit-open-house-signin` took the anon key until
  2026-10-28 and is admin-only now (both kiosks render only for the admin, so
  their requests carry his session), but a card built from the request body
  would still let anyone holding a session send mail under this name with any
  photo and any link. A number that is not in the feed is neither
  stored nor linked. The same function used to interpolate visitor-typed fields
  raw into Kevin's notification email; they are escaped now.
- **[listingEmail.ts](supabase/functions/_shared/listingEmail.ts) is the one
  listing card for email**, shared with the showing schedule. It names the
  listing office, because an email showing the photo and price is an IDX display
  like any other. Its `formatPrice`, `formatBaths`, photo URL and status labels
  are deliberate mirrors of the app's — an edge function cannot import from the
  bundle. Links use `www.` (the apex redirected there until about November 2026; both hosts now answer 200 and the canonical is the apex), and carry
  `utm_source=open-house` so GA4 can say how many guests came back. GA4
  reports the two hosts as two hostnames; /admin/visitors reads both.
- **[SuggestInput](src/components/admin/SuggestInput.tsx) is the one
  suggest-as-you-type field.** `AddressAutocomplete` (MassGIS) and
  `ListingLookup` (IDX) are thin wrappers that supply a source and a row; the
  showing tours' client-name field uses it directly. Its `worth`/`suggest`/`keyOf`
  props are read in an effect, so pass module-level functions — an inline arrow
  restarts the request every render.
  - **The list is for somebody typing, and only while the field has focus.** It
    used to ask about whatever the field held, so an address already there — a
    link opened for correcting, a property picked from the list, a reopened
    booklet — opened suggestions in a field nobody had touched, and with no
    focus there was no blur to close them: the list sat over the Unit box
    (Kevin, 2026-10-18). Now a value set from outside asks nothing; choosing
    closes the list until the next keystroke; leaving the field closes it, and
    coming back to text still being typed shows it again. The parent may write
    anything into the field on a choice — nothing is told apart by its text.

### Saved homes and recommendations (`/saved`, `/admin/activity`)

A signed-in visitor can press the heart on any listing; `/saved` lists what they
saved, what to look at next, and what they opened recently. Kevin reads the same
data per client at `/admin/activity`.

- **The admin can see every client's saved and viewed homes, and the site says
  so** — one paragraph at the foot of `/saved` and a section in the privacy
  policy. That visibility is half the point of the feature; the disclosure is
  what makes it one Kevin can use. Do not remove either without the other.
- **Every row carries a snapshot, and the DATABASE writes it.** `idx_listings` is
  a cache: a home leaves it the day it goes under agreement, which is exactly
  when a saved home becomes interesting. So `listing_favorites` and
  `listing_views` keep address, town and price — copied from `idx_listings` by a
  BEFORE INSERT trigger and by `record_listing_view()`, never accepted from the
  browser. A client that wrote its own snapshot could put any address and price
  into the list Kevin reads as "what this client is looking at". `saveListing()`
  sends an MLS number and nothing else.
- **There is no write policy on `listing_views`.** A view is recorded only by
  `record_listing_view()` (SECURITY DEFINER), because an increment cannot be
  expressed through PostgREST's upsert and a write policy would let a browser set
  its own count. There is no UPDATE on `listing_favorites` at all — RLS is scoped
  by row, not by column, so granting none is how the snapshot stays honest.
- **Both functions are revoked from `anon` and `authenticated` BY NAME** and
  granted back deliberately; `admin_client_activity()` reaches `auth.users`, so
  its admin check is its first statement. `sh supabase/tests/run.sh` asserts all
  of this — 31 assertions, mostly about what one account must not be able to do
  to another's. Re-run it after any change to that migration.
- **`listFavorites` and `listViews` filter by user even though RLS already
  scopes a visitor to their own rows.** The admin's policy is every row, so
  without the filter Kevin's own `/saved` would list what every client saved —
  the mistake `/rentals` made with applications.
- **The admin's own browsing is never recorded.** `SearchListing` skips
  `recordView` for `isAdmin`: Kevin opens listings all day for other people, and
  his history would be his clients' tastes averaged together.
- **[recommendations.ts](src/lib/recommendations.ts) is pure**, like
  `valuation.ts`, and `node scripts/recommendations-check.ts` runs it against
  histories whose right answer is known. A profile is four readable statements —
  up to three towns, a property type, a price band, a bedroom count — not a
  similarity score. Three decisions in it are measured rather than tasted:
  rentals and sales are separate markets and the band is computed inside one; the
  band is the 20th–80th percentile BY WEIGHT, so one dream house does not move
  it; and repeat views weigh by square root, so a home reopened 25 times counts
  as five, not as the whole history. A saved home counts as four views.
- **A null profile is a real answer.** With nothing priced and located in the
  history the page says so and recommends nothing, rather than falling back to
  "popular listings" — the site's taste presented as the visitor's.
- **Recommendations run one query per town**, each an equality on town + state +
  type with a price range and `ORDER BY list_price DESC NULLS LAST` — the shape
  the per-town partial indexes serve. `town IN (…)` would sort every match. State
  is filtered because town names are not unique in the feed.
- **The heart is a SIBLING of the card's link, never inside it.** A `<button>`
  in an `<a>` is the same invalid nesting as the nested-`<a>` hydration failures.
  `ListingCard` is a wrapper holding the link and an overlay the size of the
  photograph; `group` moved to the wrapper with it.
- **Sold listings carry the heart too, since 2026-10-09**, on the card and on the
  page. They had none on the reasoning that there is nothing left to go and see;
  Kevin asked for it. The database always allowed it — the snapshot trigger
  reads any row of `idx_listings`. `/saved` lost its separate "Remove from
  saved" link under sold cards, since the heart does that now.
- **On a listing page the button reads "Favorite" / "Favorited" and sits on the
  address line**, at the right, beside "View on Google Maps" (Kevin, 2026-10-09;
  they were under the town and under the price). The list is still called Saved
  homes, and the button's hidden text says so. On a phone the pair wraps under
  the town line.
- **Signing in returns to the listing through `sessionStorage`, not `?next=`**
  ([authReturn.ts](src/lib/authReturn.ts)). A URL parameter is something a
  stranger can put in a link, which makes the sign-in page an open redirect; this
  value is written only by our own code from the browser's own `location`. It is
  validated on the way out regardless.
- **A saved home that has left the feed is drawn from its snapshot and says so.**
  It is not a link — there is no page behind it — and it keeps "Remove".

### Investments (`/investments`)

Signed-in only (Kevin, 2026-10-19 — the data is the same public IDX data `/search`
shows, so this is a reason to make an account, not a lock). The screener ranks one
town's homes for sale; `?mls=<n>` is one home analysed, so it needs no rewrite. The
listing page's calculator links to it ("Run this as an investment"). Shipped 2026-10-20:
the screener (cash flow, below assessment, land value, large lots), and one home run as
a rental, a fix-and-flip, a BRRRR, a teardown and rebuild, or an ADU — saved per person.
Land (LD) listings are not synced and are the next step; see the plan's Phase 4.

- **Three pure modules decide every number; nothing in a component does.**
  [investment.ts](src/lib/investment.ts) (every strategy, the screener metrics, the
  flags), [rentComps.ts](src/lib/rentComps.ts) (the rent ladder, the multi-family unit
  split) and [parcels.ts](src/lib/parcels.ts) (assessor records). `node
  scripts/investment-check.ts` runs them against hand-worked answers. Buy-and-hold
  with its extra lines at zero must equal `investmentReturns()` exactly, so the
  listing calculator and this page cannot disagree about a house.
- **Rent is LEASED rent**, from the sold RN rows (`sale_price` is what the unit went
  for — 624 in Newton in twelve months), by ZIP then town, same bedrooms, same kind
  (`RN_TYPE`), widening one step at a time, then asking rents, then nothing. Every rung
  says what it is on the page. The query uses `idx_listings_sold_comps` and must order
  `settled_date` DESC with NO nulls modifier — that index is DESC, which Postgres keeps
  NULLS FIRST, the opposite of the `/search` rule.
- **Every default is `{source, kind, asOf}`** in
  [investmentAssumptions.ts](src/lib/investmentAssumptions.ts), and the page prints
  "Law", "Published" or "Assumption" beside it. A planning figure labelled as one is a
  starting point; the same number unlabelled is a claim about somebody's house.
- **Assessor data is MassGIS's Level 3 parcels**, on the same server as the address
  suggestions, CORS open to the site. Matching is the hard part: towns spell streets
  their own way ("MYSTIC AV", "90 -96", no suffix at all), and an exact address match
  found 7 of 45 Medford houses. `canonicalStreet`/`normalNumber` bring both sides to
  one form; measured 2026-10-20 the match is 92% of single-family listings across the
  17 towns. **A guess between two records is never made**: a suffix-less street that
  fits two streets, or a condo unit not among several records, gets NO parcel — the
  neighbour's land value beside a listing is the failure this exists to prevent. A
  condo only ever shows its OWN unit's record (`parcelFits`). The owner fields are
  never requested.
- **No composite "deal score" and no value estimate on a card.** Each tab sorts by
  one named metric; the comps engine runs only in the one-home view, under the same
  `SITE.valuation` / `estimateSuppressed()` rules as the listing page.
- **A listing with no bathroom and no floor area is not a home** (`isDwelling`). A
  Newton parking space ranked first with a studio's rent and a 6% cap rate until it was
  excluded.
- **The lead-law cost is budgeted on every pre-1978 rental**, not only where a family
  applies, because refusing a family to avoid it is illegal. The rules panel
  ([investmentRules.ts](src/lib/investmentRules.ts)) says so; keep that framing.
- **Every listing card now names its listing office**, batched across a grid in
  [offices.ts](src/lib/offices.ts) — `IdxDisclosure` had always said they were marked.
- **One home is ONE Scenario document** ([scenario.ts](src/lib/scenario.ts)): every
  input of every tab, so a price or a renovation entered on one tab is the others' too,
  and it is exactly what "Save" stores in `investment_analyses.inputs`. `hydrateScenario`
  lays a stored copy over today's seed field by field, so old saves keep opening — the
  same arrangement as `rentalApplication.ts`. One analysis per person per home.
- **Save inserts once, then updates by id — never an upsert.** The BEFORE INSERT
  trigger writes the snapshot (address, town, price, from `idx_listings`) and enforces
  the 200-per-account cap; an upsert would run it on every save. The UPDATE half of the
  same trigger puts owner, home and snapshot back whatever an update sends (RLS is
  scoped by row, not by column). The admin's policy is SELECT only: Kevin reads every
  saved analysis on `/admin/activity` — disclosed beside the Save button and in the
  privacy policy — and cannot change an investor's assumptions.
- **The cost book** ([rehabCosts.ts](src/lib/rehabCosts.ts)) is ranges, each with its
  source or an "Assumption" label; published Greater Boston prices disagree by 2–3×.
  Kevin replaces any line at `/admin/costs` (`investment_cost_overrides`, read by every
  signed-in account, written by the admin only); his figure wins per key and is shown
  as his. The scope switches on only what the listing evidences — pre-1978 (lead, on a
  rental), septic (Title V), and condition words in the remarks — and folds the rest.
- **The refinance follows Fannie Mae, not a flat percentage** (`refinance()`): six
  months on title for a cash-out, a purchase loan twelve months old before it can be
  cashed out (limited cash-out before that), delayed financing for a cash buyer, 75% /
  70% by unit count. The reason is printed beside the number.
- **The ARV seed is the top of the comps' range** (`arvSeed`), and none at all when the
  valuation is withheld as larger, smaller or lot-beyond its comps, or the estimate is
  suppressed for the listing. The page says which.
- **A teardown's exit is what NEW houses sold for, by size** ([newBuild.ts](src/lib/newBuild.ts)):
  single-family sales within two years of being built, planned size ±25% (then ±40%),
  because $/sq ft falls with size. **Its planned size comes from the lot**, never the
  town's median new house: new builds on lots within 35% of this one; else the town's
  house-to-lot ratio (0.49 in Newton and Needham, 0.38 Wellesley, 0.35 Lexington) times
  this lot, capped at the largest new houses the town sells. Before those two rules it
  proposed 6,100 sq ft on a 1,456 sq ft Newton lot and 20,000 sq ft on an acre. When the
  investor changes the size, the exit does NOT follow silently — the page shows what
  new houses of the new size sold for and offers it.
- **New construction is $225/$300/$425 a sq ft, labelled an assumption**, anchored on
  NAHB's 2024 $162 national hard cost. The first cut used custom-home guides' $350–650,
  which made every Newton teardown lose money against new houses selling at $540 a sq
  ft — the cost book is where Kevin's builder figure belongs.
- **The lot is set beside its own zoning district** (`lotContext`): the layer computes
  the median single-family lot per district server-side (`PERCENTILE_CONT`, grouped by
  LOT_UNITS, since towns record acres or square feet). Twice the typical lot gets
  "worth a surveyor's look"; nothing is ever called buildable, because frontage and the
  district minimum decide that and neither is in any free dataset. Wellesley's records
  carry no zoning code, so its lots are compared town-wide, and the page says so.
- **Per-town rules are a hand-kept, dated table** (`TOWN_RULES` in investmentRules.ts):
  demolition delay, the fossil-fuel-free pilot (Newton, Brookline, Lexington, Concord,
  Cambridge — DOER's 2025 roster) and the residential exemption. A delay whose CURRENT
  length could not be confirmed is `confirmed: false` and the page says exactly that
  rather than printing an old figure as fact (Needham, Dover, Lexington, Waltham,
  Belmont, Braintree; Malden and Quincy have none recorded). Re-check before relying
  on one; towns amend these.
- **The ADU and teardown tabs are for houses** (build: SF and MF; ADU: SF only, since
  the by-right rule is for single-family districts). A condo never sees them.

### Market reports (`/market`, `/admin/market`)

Kevin asked on 2026-10-20 for a market analysis per town over 12, 6 and 3
months, and a post every month, for the towns around him: `SITE.marketTowns`,
sixteen of the seventeen (not Dover). `/market` compares them,
`/market/<slug>` is one town's full analysis, `/market/<slug>/<yyyy-mm>` is the
monthly post, and `/admin/market` builds the same report live for ANY town in
the feed, with a "Copy for a client" button.

- **Three modules, split the way the estimate is.** [market.ts](src/lib/market.ts)
  is pure and decides every number; [marketText.ts](src/lib/marketText.ts) is
  pure and turns them into sentences; [marketFetch.ts](src/lib/marketFetch.ts)
  only asks, and takes the Supabase client as a parameter because the sync
  script (plain Node) and `/admin/market` (the browser) both call it.
  `node scripts/market-check.ts` builds a market whose answers are known, then
  runs every sentence generator over every committed report looking for
  "undefined", "NaN" and blanks.
- **A report is committed data, written once.** `scripts/sync-market.ts` writes
  `src/data/market/<slug>/<yyyy-mm>.json` plus `index.json` (which pages exist —
  AppRoutes imports it, so it stays small) and `summary.json` (the headline
  figures `/market`, the blog and the town guides show). It is run on the 3rd
  by [.github/workflows/market-reports.yml](.github/workflows/market-reports.yml),
  which commits to `main`; Vercel deploys that push. A report that exists is
  never rewritten without `--force`: MLS PIN's sold feed is a rolling twelve
  months, so the report is the only copy of a month's numbers that outlives it,
  and next year's report for the same month reads its year-ago figures out of it.
  The text is generated at RENDER time, so a wording fix reaches every report
  and the numbers never move.
- **The workflow carries the public anon key in plain text, on purpose**
  (Kevin's choice, 2026-10-20): the knhoang10 account that pushes here is not an
  admin of the repo and cannot set secrets, and the key is the one every visitor
  downloads. Never put the service-role key there. Its commits are AUTHORED as
  knhoang10, because that is the identity every deployed commit carries and
  Vercel can refuse a push from an author it does not know.
- **Each page loads only its own report.** AppRoutes builds one route record
  per town page and per post from `index.json`, each lazy-loading its JSON
  through `import.meta.glob` — not one `market/:slug/:month` route with a
  loader, because vite-react-ssg puts every page's loader data in ONE manifest.
  The page is handed the report as a prop, so its first render is the whole page.
- **What the feed can and cannot say**, each decided against the live data:
  - Windows are WHOLE calendar months ending with the report month. A closing
    reaches the feed days late, so a window ending today reads its last week as
    a slowdown.
  - **Under agreement is in the SOLD feed** (status UAG, no price, no date);
    contingent (CTG) is in the active feed. Both are "pending". Measured: 111 of
    Newton's sold-feed rows were UAG on 2026-10-20 and none of its active rows.
  - Sale-to-asking is against the FINAL asking price, the only one the IDX feed
    has, and every page says so where the number appears.
  - **There is no days-on-market.** The IDX export has no list date.
    `first_seen_at` is when OUR sync first saw a listing, exact only after
    `TRACKING_SINCE` (2026-09-02, the first run, which stamped every listing
    then on the market). "Listed in the last 30 days" is shown; "time to sell"
    is not.
  - Months of supply divides by the TWELVE-month pace, so one closing does not
    swing a small town from 2 months to 6.
  - Rents are signed leases through `cleanRents()` from rentComps.ts — the
    same $500–$30,000 band and the same parking exclusion as /investments.
  - A median needs five sales; a monthly post needs eight closings
    (`MIN_MONTH_SALES`), or the month gets a report file (the town page needs
    it) but no post — a post about four sales is the thin page this corpus was
    cleaned of.
- **A report is refused when the feed has not reached the end of its month**
  (`feedCoversMonth`): the newest closing in `idx_sold_archive` must be no more
  than three days short of the month's last day, or sync-market exits 1 and the
  Action fails red. The October 2026 reports were built on Nov 3 while the MLS
  PIN feed had not loaded since Oct 19 (newest closing Oct 16), said Newton had
  "the fewest sales in twelve months" on 24 closings, and were rebuilt with
  `--force` on Nov 6 (53). Asked of the archive, not `idx_listings`: the same
  question statewide there hits the anon timeout.
- **/market says why Dover has no report**, from `SITE.areaServed` minus
  `SITE.marketTowns`, under a strip that says 17 towns are covered.
- **The month's sentence lists every kind that sold**, not only the kinds with
  enough sales in the year to be reported: Needham's one multi-family was in the
  total and missing from the list.
- **sync-market also writes `public/data/market-latest.json`**, the latest
  figures and each month's opening sentences, for the monthly email (below). The
  workflow commits it with the reports.
- **There is no fitted price trend, and that is deliberate.** A regression of
  price on time at constant size was built and found "significant" rises in four
  towns (Somerville multi-family +19% a year). The twelve months run from late
  fall to late summer, so the low season sits at one end and the high at the
  other: the slope was measuring the calendar. The trend is YEAR-ON-YEAR instead
  (`yearAgo`): the same month a year earlier from the October 2026 report on
  (the archive holds sales from 2025-09-17), the same 3/6/12-month windows as
  the archive deepens, and inventory a year earlier only from the report
  published then, since inventory has no archive.
- **"Who has the edge" is read from what happened, not from a rule of thumb**
  about inventory: sellers when half or more sold over asking or the median
  was above 101% of it, buyers when the median was at or under 98% with fewer
  than a quarter over. `EDGE_RULE_TEXT` prints that rule beside every verdict.
- **The attribution reads "Based on information from MLS Property Information
  Network, Inc. … for the period …", says Kevin calculated the figures and MLS
  PIN did not, and is NOT YET CHECKED against MLS PIN's rules for published
  statistics** — the same open caveat IdxDisclosure carries. No individual
  listing appears on these pages, only aggregates, which is why they are
  indexable when `/search` is not.
- **Every heading interpolates the town (and the month in a post)**, so the
  sixteen town pages and their posts never share an `<h2>`. The town page owns
  the numbers; `/neighborhoods/<slug>` stays descriptive and links to it through
  [TownMarketLink](src/components/market/TownMarketLink.tsx).
- **`/admin/market` covers towns with no archive.** Outside `SITE.areaServed`
  its twelve months start where the live feed does, and the window labels say
  so. It is the same [MarketAnalysis](src/components/market/MarketAnalysis.tsx)
  the public page renders, so the two cannot describe the same numbers
  differently.

### The monthly market email

Sign-up on /market, each town's report, each post and the homepage
([MarketEmailSignup](src/components/market/MarketEmailSignup.tsx)); the rules and
words in [_shared/marketEmail.ts](supabase/functions/_shared/marketEmail.ts);
`market-email` (subscribe, confirm, unsubscribe, run) and `market-unsubscribe`
(RFC 8058 one-click, `verify_jwt = false` in config.toml because a mail client
POSTs there with no key; the token is the credential); the tables in
`20261106100000_market_email`.

- **No monthly email goes until `MAILING_ADDRESS` is set** (Kevin, 2026-11-06).
  It is marketing mail, CAN-SPAM wants a postal address in every one, and the
  site publishes none (see NAP). LPT's address or a PO box, in the footer only.
  Until then `run` answers `{held: …}`; sign-ups and confirmations work.
- **Double opt-in, and the confirm and unsubscribe pages ask for a press.** Mail
  scanners open every link on arrival. `/market-email` is noindex and in
  PRIVATE_PREFIXES and robots.txt; the query string is read after hydration.
- **At most 60 a day** (`DAILY_BATCH`): Resend's free plan is 100 a day for ALL
  of the site's mail. pg_cron runs daily at 15:00 UTC and each month is claimed
  per subscriber in `market_email_sends`, so the rest follow on later days.
  Confirmations are capped at one per address per 10 minutes and 30 an hour.
- **`subscribe` answers the same for every address**, new or not, so it cannot
  be asked who is subscribed. Towns are added, never removed, by a sign-up.
- **The function reads the figures from the site**, `/data/market-latest.json`,
  because the repo is private and the Action can hold no secrets.
- **The admin's list reads the tables through `supabase` directly**: the
  migration went live and types.ts was regenerated on 2026-11-07, and the scoped
  cast that stood in for them was deleted.

### Home valuation requests (`/home-valuation`)

[ValuationRequestForm](src/components/ValuationRequestForm.tsx) sits straight
after the hero; the page's band and the homepage's "Selling a home" link to
`#request`. It posts to `submit-valuation-request`, whose rules are in
[_shared/valuationRequest.ts](supabase/functions/_shared/valuationRequest.ts).

- **It files the person through `crm_upsert_contact()`**, tag Seller, source
  `Home Valuation Request & <street, town>`, `p_prefer_new` TRUE, and stores the
  request as a `contact_messages` row. Not a fourth hand-rolled find-or-create.
- **Kevin gets the email with `reply_to` the person; the person gets one note**,
  at most once a day per address. Past 20 requests an hour nothing is mailed,
  only stored. A failed CRM write never fails a request that reached Kevin's
  inbox, and the reverse.
- The address field is the MassGIS one; ZIP is not `inputMode="numeric"`; the
  phone has no `maxLength`.

### Showing tours (`/admin/showings`)

Admin only. Kevin types each MLS number (or address) and the time he booked;
the page puts the stops in order and turns them into one schedule for the
client, with a link to each home on this site.

- **Nothing is looked up but the listing.** MLS PIN's IDX download carries no
  open-house schedule and no showing availability, so every time on a tour is
  one Kevin typed. Do not build anything that claims to find them.
- **A tour is a LIST of people, in one jsonb column (`showing_tours.clients`).**
  It was one client in three columns until 2026-10-08, which made a couple
  either one name field holding two people or two tours for the same Saturday.
  Each person has a name and whatever reaches them; the greeting names all of
  them ("Hi Tammy and Matthew") and the email goes to everyone with an address,
  on one To line. A column rather than a child table because the people are
  edited as a set and saved with one UPDATE — and because the single-request
  write for a child table is an upsert, which fires BEFORE INSERT triggers for
  rows that did not change (the idx_price_history defect). `showingTours.ts` is
  the contract for its shape, the way `rentalApplication.ts` is for an
  application's.
- **Anyone on a tour who is not in the CRM is filed there on save, by a
  trigger** (`showing_tour_people`), through `crm_upsert_contact()`. Kevin asked
  for this on 2026-10-08: a client typed into a tour was otherwise a person the
  CRM had never heard of. Four things in it are decisions:
  - **`p_prefer_new` is FALSE.** A tour adds people and fills blanks; it never
    overwrites. The case that settles it is a couple sharing an email — under
    TRUE the second of them matches the first's contact and renames it.
  - **Only a person who is new or changed is filed.** Otherwise editing a note
    re-files everybody, and a contact Kevin deleted from the CRM comes back.
    Someone NOT yet filed is offered again on every save, which is how tours
    older than the migration, and a person who gains a last name later, get in.
    The migration itself filed nobody.
  - **The rule for who can be filed is `crm_upsert_contact`'s own:** a first
    AND last name, and an email or ten-digit phone. "Tammy" with a phone is
    fine on a tour and is not a contact yet. `canFileInCrm()` mirrors that rule
    only to choose the line shown under a row.
  - **`contactId` is the database's to write.** The trigger ignores whatever the
    browser sends in that key, so "In your CRM" under a name is its answer.
    Each person's `id` is made up once by the browser and kept; it is how a
    corrected phone number is told apart from a different person.
- **`crm_upsert_contact()` was callable with the public key until 2026-10-08.**
  Supabase grants every new function to `anon` and `authenticated` BY NAME and
  the migration that created it never revoked them, so anyone could write to
  the CRM — and with `p_prefer_new`, move an existing contact onto another name
  and phone. It is `service_role` only now; its callers are SECURITY DEFINER
  triggers and are unaffected. The same check is worth making on any function
  added here: `has_function_privilege('anon', …)` in a test, as
  `showing_tours_test.sql` does.
- **Two ways out, and neither needs the other.** `showing-schedule` has two
  actions: `send` emails the client (calendar file attached, Kevin on cc) and
  stamps `sent_at`; `preview` returns the same schedule as a text message and
  as the email's HTML and SENDS NOTHING. "Text message" calls `preview` — Kevin
  copies the text or opens it in Messages (`smsHrefTo`) and sends it from his own
  phone. A tour needs everyone named and an email OR a phone for at least one
  of them; the trigger enforces that. With two or more phone numbers there is
  one link per person and a group link — the group form (`smsHrefToGroup`) is
  one Apple does not document, so the per-person links are never replaced by it.
- **One renderer, on the server.** The text and the email are built from the
  same resolved stops in one call. A second renderer in the browser for the text
  is how a client gets an email that says 10:00 and a text that says 10:30.
- **The function takes a tour ID and nothing else**, the same shape as the
  rental invite's `send`: the recipient and every word are read from the
  database, so it cannot be used to mail an arbitrary person. It checks
  `app_metadata.is_admin` itself; the tables are `public.is_admin()` FOR ALL and
  revoked from `anon`.
- **Dates and times are wall-clock values**, `DATE` and `TIME`, never an
  instant. `new Date('2026-10-10')` is midnight UTC — the evening of the 9th
  here — so both the page (`formatTourDate`) and the function (`longDate`) build
  the date in UTC and format it in UTC. The calendar file carries
  `TZID=America/New_York` with the zone defined in the file, and `METHOD:PUBLISH`
  rather than `REQUEST`, which would make mail clients show accept/decline.
- **Listings are re-read from the feed when the schedule is built**, so a price
  cut between booking and sending is the price in the message. The snapshot on
  each stop is what prints when a listing has left the feed. A home that was
  never in it is still a valid stop; it just has no link.
- **The text has no driving-route link; the email does.** A Maps URL through
  three addresses is about three hundred characters, all of it visible in a text.
- **A preview is thrown away when the tour changes**, and the details form says
  when it has unsaved edits. The worst outcome on this page is texting a schedule
  that describes the tour as it was two edits ago.

### Showing reminders (top of `/admin/showings`, and an email at 8 AM)

Kevin books most showings in Zillow chat or by text and puts them on his Google
Calendar by hand; he asked on 2026-10-28 for a reminder he cannot forget to
send. Every morning at 8 the `showing-reminders` edge function reads that day's
showings and (a) emails each client who is a GUEST on Kevin's own event, (b)
emails Kevin one summary with every message written out. The panel at the top
of `/admin/showings` is the same day, with Copy / Text / Email on each.
[_shared/showingReminders.ts](supabase/functions/_shared/showingReminders.ts) is
pure and decides everything; `node scripts/showing-reminders-check.ts` runs it.

- **A showing is an event with "showing" in its title.** The client's name is
  the rest of the title ("Showing - Sarah Lee", "Zillow showing w/ Marcus"); a
  part starting with a digit is an address, not a name. All-day showings are
  reported ("no time to remind about"), repeating events and cancelled ones are
  skipped, and UIDs ending `@kevinhoang.co` are skipped because they are stops
  from a showing tour's calendar file — tours are read from the database instead,
  one reminder per tour, everyone on it greeted and emailed.
- **Only guests are emailed, and only on Kevin's OWN events.** An address in the
  notes is offered as a tap, never mailed: notes are where the listing agent's
  email goes, and a "friendly reminder about our showing" sent to them is the
  failure this prevents. An event someone else organised (a ShowingTime
  confirmation) mails nobody. Declined guests, rooms and Kevin's own addresses —
  including the calendar's owner, read from its iCal URL — are never recipients.
- **The message asks "Will you be able to make it?"** (Kevin's wording, 2026-10-30;
  it said "See you there! – Kevin"), so the reminder also finds out about a no-show.
  An email's `reply_to` is Kevin, so an answer reaches him. The address stays in
  the sentence when the event has one.
- **Texts are never sent by the site.** A server cannot text from Kevin's number;
  Twilio would mean a new number, carrier registration and a monthly bill (Kevin
  prefers free). And most of these clients are on Zillow chat, which no software
  can post into. So a text is an `sms:` link and the Zillow case is one press that
  copies the message and opens the chat — the same choice the showing-tour
  schedule made.
- **Kevin presses Send on Zillow himself, and that is on purpose** (he asked on
  2026-10-31 whether the site could send it). Zillow has no public way to post a
  message: Tech Connect and its Zapier trigger only bring new contacts OUT. A
  script driving his logged-in session would break Zillow's terms on automated
  access and put the account his leads come through at risk, and "inbox API"
  services are that same script holding his login. Do not add one. Rental leads'
  emails may carry a relay address that replies through Zillow; unconfirmed, and
  it would be the one legitimate way to automate this.
- **The chat comes from the event's notes** (`zillowChat`). Kevin pastes the
  conversation's address there. Only Zillow's own hosts pass, because notes can
  arrive in a stranger's invitation and the address becomes a button; a page about
  a home (`/homedetails` and the like) is not a chat. Read from the raw notes, so
  a link with words on it still counts, and web addresses are removed BEFORE the
  notes are searched for phone numbers, or a ten-digit conversation id is offered
  as somebody to text.
- **Completed is how a client is not messaged twice** (`completion`, Kevin,
  2026-10-31). A `done` row in `showing_reminders`, written by the admin-only
  `mark` action, so his phone and computer agree, and coming back to the tab reads
  it again. The 8 AM email going counts; a failed one does not. Opening a text, a
  draft or the Zillow chat counts, because nothing can see those go, and the row
  says "You opened…" rather than "Sent" for that reason, with Undo beside it.
  Copying alone does not; Mark completed is for that. The Zillow button counts only
  if the copy worked, so a failed copy leaves the message on screen. A completed
  showing loses its message and buttons. **Marking one before 8 stops its 8 AM
  email** (`stillToEmail`), and the row says so. **Kevin's morning email has no send
  links**, because a text sent from it is one the page would never know about.
- **The Tomorrow list says "tomorrow"**, in the message and the subject, so the
  night-before send is true. Deploy order: the migration, the function (it selects
  `how`), then the site.
- **The calendar is its "Secret address in iCal format"**, in the
  `SHOWING_CALENDAR_ICS_URL` function secret: no Google Cloud project, no OAuth.
  It is Kevin's whole calendar, so it is never logged or returned. If Google's
  export ever proves hours stale, the replacement is the Calendar API with
  `calendar.readonly` — publish the OAuth app "In production" first, or the
  refresh token dies after seven days.
- **Times are read on Boston's clock, never off the string.** Google exports a
  one-off event in UTC, so a 9:30 PM showing is the NEXT day in the file.
- **pg_cron fires at 12:00 AND 13:00 UTC** and the function proceeds only on the
  one that is 8 AM in Boston, so daylight saving needs no migration. Each email
  is claimed in `showing_reminders` (UNIQUE day, kind, key) before it is sent, so
  the second run, a retry or a forced run sends nothing twice. The table has no
  policy and no browser grant; the panel asks the function.
- **A calendar that cannot be read is in Kevin's summary**, never silent: a
  morning with no email has to mean a morning with no showings. A morning with no
  showings and no problems sends nothing.
- `run` takes `dryRun` (says what it would send, for today or a given `day`, and
  where the notes' links go) and `force` (skips the hour check); both still need
  the service-role key. `list` and `mark` are admin-only.
- **The Showings tile's number is how many clients Kevin still has to confirm with
  today** (Kevin, 2026-10-31), from `clientsToConfirm`. It counts a showing until
  its reminder is completed, but not once it has started, and not before 8 if the
  morning email will reach its guests anyway. It counts CLIENTS: two homes with
  Sarah Lee are one, by name, until both are done; a showing with no name is its
  own. So it can be lower than the rows left on the panel. The `count` action
  answers with the number alone, for the admin or the service role.
- **Every number waiting for Kevin adds up on his profile picture**
  (`useAdminCounts`, shown with [CountBadge](src/components/CountBadge.tsx)): what
  is unread, plus clients to confirm. A new number goes in `total` there. In the
  profile menu Admin keeps the unread number and Showings is its own row, shown only
  above zero, because added together 2 clients beside 23 sign-ins is just 25. **On a
  phone the picture is at the foot of the hamburger menu, so the hamburger carries
  the same number.** It lives in the root layout, on every page, so it asks every
  five minutes rather than every thirty seconds: each answer reads his calendar.
  It must not import `@/lib/showingReminders`, or `showingTours` joins the public
  bundle.

### Website visitors (`/admin/visitors`)

GA4 and Search Console in plain words, for Kevin on his phone (asked
2026-11-05: he could not read GA4). [siteVisitors.ts](src/lib/siteVisitors.ts)
is pure and writes every label and sentence; the `site-visitors` edge function
only fetches, admin-only, taking a period (7/28/90) and nothing else; `node
scripts/site-visitors-check.ts` runs both the labels and the boot script above.

- **A service account reads both, with a JSON key in the
  `GOOGLE_SERVICE_ACCOUNT_JSON` function secret** that Kevin creates and pastes
  himself (the steps are on the page while the function answers
  `{configured:false}`). No Google client library: [googleAuth.ts](supabase/functions/_shared/googleAuth.ts)
  signs the RS256 JWT with WebCrypto. The account must be a Viewer on GA4
  property 551743308 and a Restricted user on the `https://kevinhoang.co/`
  Search Console property; each half fails on its own and says which permission
  is missing.
- **The headline is visits that STAYED** (GA4's engaged session). 71 "visitors"
  read one blog post for three seconds each in October; a robot is a visit, not
  a reader.
- **Data before `CLEAN_SINCE` (2026-11-06) still has Kevin in it** and cannot be
  taken out; the first note says so whenever the period reaches back that far.
  His tools (Vercel, the test copy, the sign-in return) are listed last and
  marked "you, not a visitor", never named as where visitors came from.
- **A listing is one row** however its link was spelled (`foldPath`, the same
  MLS-number rule as `analyticsPath`): older GA4 rows carry the address slug.
- **Search Console is three days behind**, so its range ends three days ago, and
  it returns rows sorted by clicks: the function asks for 250 so the searches
  shown often and never clicked (`missedSearches`) are not cut off.
- `HIDDEN_PREFIXES` / `LEAD_EVENTS` in the function mirror `HIDDEN_PAGES` /
  `ACTIONS` in siteVisitors.ts. Add an event to `EVENTS` in analytics.ts and it
  goes in both.

### Google Business posts (`/admin/google-posts`)

Kevin asked on 2026-12-16 for whatever is in the blog to go onto his Google
Business Profile one day at a time, and chose: **newest first** (a post
published later jumps the line), **each post once**, never repeated, and
**automatically at 9 AM Boston time**, with a page to skip one or post one now.
[_shared/googleBusinessPosts.ts](supabase/functions/_shared/googleBusinessPosts.ts)
is pure and decides everything; the `google-business-posts` function signs in,
posts and records; `node scripts/google-posts-check.ts` runs every real post
through it.

- **Google's approval comes first, and it is not ours to give.** The Business
  Profile APIs need the profile verified for 60+ days and an application on
  Google's GBP API form ("Application for Basic API Access", with the Cloud
  project number). Until Google says yes the project's quota is 0 and every call
  is a 429, which reads as "waiting" and emails nobody. Google gives no time for
  the review and can refuse. **So the page works without it**: the next post's
  card offers Copy text, Copy link, Photo, Your profile, and "I posted it", which
  records it `by hand` and moves the line on.
- **The build publishes the blog as a list**, `dist/data/blog-posts.json`, from
  `ssgOptions.onFinished` in vite.config.ts through
  [blogFeed.ts](src/data/blogFeed.ts). The function reads it from the live site,
  as `market-email` reads market-latest.json: an edge function cannot import the
  bundle. It is generated, not committed, so it cannot disagree with the blog.
  `vite.config.ts` importing `blogData.ts` works because that file has no
  imports and passes `tsc --strict` (tsconfig.node.json is strict).
- **Signing in is OAuth as Kevin, not a service account**: the Business Profile
  APIs do not take one, so `googleAuth.ts` is no use here. `GBP_CLIENT_ID`,
  `GBP_CLIENT_SECRET` and `GBP_REFRESH_TOKEN` are function secrets, the refresh
  token made once in Google's OAuth Playground (the steps are on the page). The
  OAuth app must be **In production**, or the token dies after seven days. Without
  all three, every action answers `configured: false`.
- **The profile is found every time, never stored**: the accounts and locations
  the sign-in manages, then `GBP_LOCATION` if set, else the only one, else the one
  titled exactly `SITE.name`. Two candidates and no rule is an error, not a guess.
- **Two keys make the promises.** `gbp_posts.slug` is the primary key, so a post
  goes once whatever is pressed at once; `gbp_post_runs.day` is the primary key,
  so the morning claims its day before posting and the second cron run (13:00 and
  14:00 UTC, one of which is 9 AM) has nothing to do. Both tables are the
  function's alone: RLS on, no policy, nothing granted to a browser. A post
  already out today (Post now, by hand) means the morning posts nothing.
- **What a post says**: title, excerpt, "Kevin Hoang · LPT Realty" (254 CMR 3.09
  covers a profile post like any ad), and a Learn more button to the post with
  `utm_source=google-business`, which /admin/visitors names "Your Google
  Business posts". **No phone, email, handle or web address in the text**: Google
  removes posts with contact details, so `contactProblem()` refuses one before it
  is sent, and the check proves none of the 127 excerpts trips it.
- **The photo is the post's own Unsplash picture as a 1200x900 JPEG**, its query
  rebuilt (`fm=jpg`, no `auto=format`, which would hand Google WebP). A post
  Google refuses with its photo is tried once without.
- **Failures**: a refused post (400) is set aside with Google's words and the next
  is tried the same morning; a connection problem leaves the post where it was,
  so it is next again tomorrow. Kevin is emailed only when he has to act (a sign-in
  revoked, an API switched off, a refusal), never for waiting or a bad moment at
  Google. A post can be accepted as PROCESSING and turned down later; `list`
  re-reads recent ones that are not LIVE.
- **Never repost on a schedule.** Kevin chose each post once; when the line is
  empty the page says so and the morning posts nothing until a new post is published.

### Send listings (`/admin/send-listings`)

Kevin asked on 2026-10-30 for what the showing tours do, without the times: he
was assembling the address, the link and the MLS number by hand for each home he
thought a client might like. Put in an address or a number, press a button.
[listingSend.ts](src/lib/listingSend.ts) is the page's pure half,
[_shared/listingSend.ts](supabase/functions/_shared/listingSend.ts) writes the
messages, and `node scripts/send-listings-check.ts` runs both.

- **Nothing has to be created first.** A tour has a date and stops, so it is made
  and then filled in; this is a page opened with three numbers on the clipboard.
  The form IS the page, and the `listing_sends` row is saved the first time a
  message is generated, so typing and walking away leaves nothing.
- **Saving does not touch the URL.** `?id=` says which saved message was OPENED
  from the list. Writing a new id into it would run `useViewScroll` and throw
  Kevin to the top of the page at the moment he pressed a button at the bottom.
- **Nobody has to be on it.** A lot of these go into a Zillow chat, with no phone
  or email to give; the text then opens "Hi," and is there to copy. Unlike a tour,
  the trigger allows an empty list and asks for no way to reach anyone. Anyone
  named with a last name and an email or phone is filed in the CRM by
  `listing_send_people()`, source "Sent Listings", on the rules of
  `showing_tour_people()`, and the two tests assert the same things.
- **A paste goes straight on the list** (`mlsNumbersIn`): any run of six to twelve
  digits, so a column of numbers, "MLS# 73568135" and one of this site's own links
  all work, and a ZIP does not count. An address has no such run and is left to be
  typed, which suggests as everywhere else. A number not in the database is named,
  not silently dropped. Enter on typed text adds it if exactly one listing matches.
- **It searches every listing (`scope="all"`), and says what each one is.** The
  page cannot know why Kevin is sending a home, and a number pasted for a house
  under agreement answering "not found" would read as a bug. Contingent, Under
  agreement, Sold and Rented are marked in amber in the list and printed beside the
  facts in the message (`NOT_AVAILABLE`, mirrored as `availabilityNote` and checked
  to agree). Measured 2026-10-30: those four are the only such statuses in either
  feed.
- **The homes are re-read from the feed every time**, so a price cut shows. Unlike
  a showing stop, a home that has LEFT the feed is left out and named to Kevin, not
  printed from its snapshot: an appointment is still an appointment, but a home
  that is gone is not something to recommend. The snapshot in `homes` is only what
  this page draws.
- **The page says when the feed is stale** (`feedIsStale`, a day since the last
  good load). A client is about to be told a price; on 2026-10-30 the feed had been
  failing for eleven days, so a home listed since could not be found at all.
- **Each client has their own page** (`?client=<key>`), and there is no client
  table: `clientsFrom()` files messages by the people on them, so everything
  already sent is filed the day this runs. Two messages belong together when they
  share anyone, by CRM contact, email or phone (last ten digits). Everyone on one
  message is one client, so a couple is one row even when a later message goes to
  one of them. A name alone joins a person with details of that name, but two Sam
  Lees with different details stay apart. Messages with nobody on them are together
  under "No client named", last. The key is the id of the first person on their
  oldest message: stable, and opaque because GA4 is on and a URL holding an email
  address would be sent to Google. Opening a client starts the form with whoever
  was on their last message.
- **The form stays folded until a home is on it.** Who and Send it appear with the
  first home, so the list of clients or of a client's messages is right under the
  field, and not a phone's three screens down.
- **The text is the address, the facts and the link, and stops.** Kevin took out
  the signature, the listing office and the MLS number line on 2026-10-30: it comes
  from his own phone to somebody who has his number, and the number is still at the
  end of the link. There is no tracking on its links (every character is on
  screen). The email is a separate thing sent from this site's address, and keeps
  the number, the office and the brokerage, on the card, in the signature and in its
  plain-text part (`renderEmailText`); its links carry `utm_source=send-listings`.
- **[emailSignature.ts](supabase/functions/_shared/emailSignature.ts) is the
  signature**: his own layout, tidied, which he chose from four on 2026-10-31 after
  a first design missed. A square photo with Google and Facebook under it, then name,
  Realtor and LPT Realty, and phone, email and site each beside a small icon. Only
  this email uses it so far; `showing-schedule` and the showing reminders still
  print the plain name and number. The photo is cropped from the signature Kevin
  supplied, not `kevin_hoang.jpg` (he is smiling in this one). Its files are in
  `public/email/`. **Sent emails keep asking for those addresses, so replace a file
  and never rename it.** The contact details are text and Google and Facebook have
  alt text, so it still reads with images blocked. Under 360px the photo shrinks,
  because the column beside it cannot wrap.
- **`send-listings` has the shape of `showing-schedule`**: `preview` and `send`,
  an ID and nothing else, `app_metadata.is_admin` checked first. A recipient or a
  body in the request is ignored. The email has one line offering to stop. It has
  no postal address, because this business deliberately publishes none (see NAP);
  whether a one-to-one listing email is "commercial" under CAN-SPAM, which asks for
  one, is an open question for LPT Realty.
- **[PeopleFields](src/components/admin/PeopleFields.tsx) and
  [MessagePanel](src/components/admin/MessagePanel.tsx) are the showing tours' own
  form and panel**, lifted out rather than copied. The panel knows nothing about
  tours or listings; a page passes `build`, `send` and its `words`.
- **The Homes and Who sections are not `AdminCard`s**, for the suggestions, which
  that card's `overflow-hidden` would cut off.

#### Their own page (`/picks`)

Kevin asked on 2026-12-09 for one private link instead of a link per home, a map
with the T, buses, restaurants and highways, and a box where the client puts in
where they need to get to (work in Boston, say) and sees how far each home is.
Every message has a page at `/picks?k=<share_key>`. [ListingPicks](src/pages/ListingPicks.tsx)
is the page and [PicksMap](src/components/picks/PicksMap.tsx) its map;
[picks.ts](src/lib/picks.ts) is pure and writes every line, [picksFetch.ts](src/lib/picksFetch.ts)
only asks; the `listing-page` function and [_shared/listingPage.ts](supabase/functions/_shared/listingPage.ts)
are the server. `node scripts/picks-check.ts` runs both halves.

- **The key is not the row's id.** `share_key` is 16 URL-safe characters (96
  bits), the column's default from `listing_send_key()`, so every message has
  one, those made before it included. A query parameter, not a third rewrite.
  A default runs as whoever INSERTS, so that function is revoked from `anon`
  only: take it from `authenticated` and every save Kevin makes fails.
- **The table is still admin-only.** The page reads its message through
  `listing-page` on the service role, which answers `{valid:false}` to every
  failure alike and sends first names, the note, the homes' numbers and
  addresses, and the places: never an email, a phone, a CRM id or the row's id.
  `pageOf()` is a whitelist and the check asserts what leaves.
- **Opens are counted and Kevin's are not**: `open` stamps `opened_at` and
  `open_count` unless the caller's JWT is an admin's, so pressing Open on the
  admin page is not a visit. The page says Kevin can see when it was opened and
  the places added, and so does the privacy policy. Do not remove either.
- **Places: at most three, in Massachusetts** (`PLACE_BOUNDS`, mirrored on the
  page and checked to agree), refused whole rather than trimmed, and written
  only through the function. The column's CHECK holds the same ceiling. The
  `listing_send_people` trigger fires on `clients` only, so neither an open nor
  a place files anyone in the CRM again.
- **The text has two styles**, `style` on `preview`: `page` (the default) is one
  short line per home and one link; `homes` is a link each, as before. The email
  always has both the button and the cards. The admin's switch is part of
  MessagePanel's fingerprint, so changing it throws away a text built the other way.
- **Drive and Transit are buttons, not links.** They call `window.open`, because
  GA4's outbound-click measurement records a link's address, and these hold the
  client's.
- **GA4 never sees the key.** `SECRET_PARAMS` (`k`, `code`, `confirm`,
  `unsubscribe`) are removed from `page_location` by `gtag('set')`, in the boot
  script and on every route change, so GA's own automatic events carry the
  address without them. The page_view was already the bare path, on every page.
- **Leaflet is imported inside an effect, with its stylesheet**: it touches
  `window` on import, which crashes the prerender. The build gives it its own
  chunk, which only this page loads. OSM tiles with the attribution, as on the
  booklet's map.
- **The map fits itself only once the homes' coordinates are in** (`settled`).
  Saved places come with the page, a moment earlier, and fitting to them first
  zoomed into somebody's workplace and then jumped out.
- **Coordinates**: `idx_geocodes` by `addressKey()` in one read, then the MassGIS
  locator for what it lacks (rentals, new listings). A home with neither is a
  card with no pin.
- **The MBTA allows 20 requests a minute without a key**, and its rate-limit
  headers cannot be read from a browser. `picksFetch` keeps its own budget of 18
  a minute and waits on a 429. The lines and the stations are one request each
  and buses two per home, so about eight homes fill in in the first minute and
  the rest after it. A free MBTA key would lift the limit if it is ever needed.
- **Names and distances only**, the booklet's rule: no schools, no ratings,
  nothing describing a neighbourhood.
- **A message is in English or Vietnamese** (`listing_sends.language`, Kevin,
  2026-12-09, "just in case they were Vietnamese"), and the text, the email and
  the page all follow it: `listing-page` returns it with the homes. The
  Vietnamese says "anh/chị" to the client and uses no first-person pronoun for
  Kevin, which is the register that fits whoever reads it. Prices, addresses and
  "sq ft" stay as written. The page's words are one `COPY` per language in
  ListingPicks.tsx; a home's card takes `lang` and reads
  [cardWords.ts](src/lib/cardWords.ts), whose Vietnamese statuses mirror
  `STATUS_LABELS_VI` in listingEmail.ts (the check compares them). English is
  every other caller's default, so `/search` and the open-house and showing
  emails did not change.
- **The restaurants are our own copy of Overture's open places data, on either
  map** ([storedPlaces.ts](src/lib/storedPlaces.ts), written by
  `scripts/sync-places.py`). Kevin asked on 2026-12-10 whether Google's data
  could be kept to build a map that does not need Google: it cannot (Google's
  terms forbid keeping or pre-fetching anything but a place ID, and its content
  may not be used with another map), so the restaurants come from the Overture
  Maps Foundation instead — Meta, Microsoft, Foursquare and others, under
  licences that allow keeping and sharing them. OpenStreetMap's Photon, which
  the page used first, found 15 within half a mile of Newton Centre; this finds
  38.
  - **One file per 1/20-degree square** in `public/data/places/dining/`
    (`<floor(lat*20)>_<floor(lon*20)>.json`, ~1.4 MB for 30,617 places across
    the state and over its borders). A home fetches the one to four squares
    within a mile of it, from our own site, and the count is exact. `TILE` in
    the script and in storedPlaces.ts must agree; the check reads both. A
    place's square is chosen from its ROUNDED position, or one on an edge lands
    in the square beside it.
  - **A record needs a source people look places up in.** Records backed only
    by BrightQuery's business registry are left out: they were a fifth of the
    restaurants around Newton and Cambridge, and confidence does not separate
    them ("Tomolly, Inc. 401(k) Plan" scored 0.95 as a restaurant, and
    Upstairs on the Square, closed in 2013, 0.92). Trailing Inc/LLC/Corp/Ltd
    are taken off names; "Co" is not, since it is part of names people use.
  - **The Action (`places.yml`) runs on the 25th**, after Overture's mid-month
    release, runs `picks-check` over the new files and commits them as
    knhoang10. A release already written is skipped, and fewer than
    `MIN_PLACES` refuses to write.
  - **The licences travel with the files** in `public/data/places/NOTICE.md`
    (CDLA-Permissive-2.0 needs the licence available where the data is shared;
    Foursquare's Apache-2.0 its NOTICE), and the page's footer credits Overture
    in both languages.
  - The Google map still shows Google's own restaurants as map labels (the
    "Restaurants & shops" switch); the line under each home is ours either way.
    The booklet's "Around the home" still asks Photon.
- **Road miles and routes are our own, and kept** (Kevin, 2026-12-10: the
  straight line "is not great", and "we should keep the data ... to do some
  analysis"). A card says "9.4 mi by road from Work", and its Route button draws
  the route on either map. Nothing outside could give both halves: Google's
  terms forbid keeping its results even unused (no caching, no "creating
  content from Google Maps Content"), openrouteservice's free plan forbids
  business use, the public OSRM servers are volunteers' demos (one request a
  second), and Mapbox, TomTom and HERE forbid keeping results. So it is ours:
  - **The roads are stored on the site** by `scripts/sync-roads.py`, from
    Overture's transportation data, which is OpenStreetMap's roads (ODbL):
    2,000 squares of 1/20 degree in `public/data/roads/t/`, `major.json` (the
    motorways, trunk and primary roads, for trips past `DETAIL_MAX` squares) and
    `index.json`. 78,800 miles in 31 MB. A node is its coordinate in millionths,
    so squares join by position and a square whose roads did not change is
    byte-identical next release: git grows only by what changed. The release is
    named in `index.json` alone. `TILE`, the box and the flags are shared with
    [_shared/roads.ts](supabase/functions/_shared/roads.ts) and checked to agree.
  - **One-ways are kept; turn bans are not** (9,710 segments carry one). Private
    and destination-only ways cost five times their time, so they reach a home
    on them and are never a shortcut. Service roads and paths are left out; an
    address starts on the nearest street within a mile, never a motorway or a
    ramp, and the straight metres to it are in the miles.
  - **The router picks the quickest route with no traffic and reports its
    miles.** Streets count 1.1x their speed (`STREET_SLOWER`, for lights and
    turns); a charge per junction was tried and was far worse. Measured against
    OSRM run locally on Geofabrik's Massachusetts file, 2026-12-11, 200 trips
    from real listings to eight workplaces: 0.3% apart at the median, nine in ten
    within 5.5%, 0.2% short on average. The worst (27%) are near-ties: OSRM's own
    times for the two routes were a tenth of a minute apart. `picks-check` holds
    eight of those trips to 8% and Beacon Street to its one-way.
  - **`listing-page`'s `routes` action works them out and keeps them** in
    `listing_send_routes` (`20261212100000_listing_send_routes`): the same request
    as `commute`, places read from the row, stored pairs read back and only the
    missing ones worked out, squares fetched from kevinhoang.co and kept by a warm
    worker. Twenty homes and three places took 0.79 s under Deno; a function has
    two seconds of CPU, so it starts no new place after 800 ms and answers
    `more: true`, and the page asks again (four times at most). Only a route that
    was found is stored, so a failure is tried again next visit; 400 rows per
    message at most.
  - **The table is kept for analysis**, with `free_flow_minutes` (never shown)
    and the roads' release. Admin SELECT only; the function writes. A place the
    client removes keeps its routes; deleting the message deletes them.
  - **No drive time is shown from them**: there is no traffic in them, and Kevin
    chose Google's buttons over a time without traffic (2026-12-09). Beside
    Google's times the miles are ours, so a card never shows two road distances.
    Sorting by a place uses road miles only when every home on the map has them.
    The straight line is still there where a route is not, and says so.
  - **The licence travels with the files** (`public/data/roads/NOTICE.md`: they
    are offered under ODbL 1.0, being a database derived from OpenStreetMap),
    and the page's footer credits OpenStreetMap through Overture, in both
    languages.
  - **`roads.yml` refreshes them quarterly**, on the 25th of January, April,
    July and October, and commits as knhoang10 like the restaurants. Peak 3.3 GB
    of memory, about a minute, measured.
- **Google, capped at $0 — switched on by `SITE.googleMapsKey`, and off until
  Kevin sets it.** He found straight-line miles not good enough. With a key the
  page's map is Google's ([GooglePicksMap](src/components/picks/GooglePicksMap.tsx))
  and each place gets rush-hour drive and transit times from Route Matrix (the
  next weekday, 8 AM Boston); the miles beside them are the site's own (above). It also counted restaurants (Places Text Search,
  IDs only) until 2026-12-10, when the stored ones replaced it. Three of
  Google's rules decide the shape, and
  [_shared/googleMaps.ts](supabase/functions/_shared/googleMaps.ts) explains
  each one:
  - **Google's results only on Google's map.** If the map fails (a bad key, a
    blocked script, `gm_authFailure`), the page drops back to Leaflet AND to the
    free sources, and asks Google for nothing more.
  - **Nothing is stored.** The times are asked per visit, by the `commute`
    action of `listing-page`. It needs a valid share key, takes at most 20
    homes, and reads the places from the row, never from the request. Times carry the places' signature (`placeSignature`, rounded
    coordinates), so a time can never appear under a place it was not asked for.
  - **The cap is Google's daily quotas**, set by Kevin in the Cloud console;
    past them Google refuses and the page shows the site's road miles. The browser
    key is public like the GA4 id, restricted to kevinhoang.co and the Maps
    JavaScript API. The server key is the `GOOGLE_MAPS_SERVER_KEY` function
    secret; without it `commute` answers `{configured: false}`.
  With the key empty the Google branch is not in the build at all; that is how
  the site shipped on 2026-12-09.
- **Nothing asks Google without a yes from the database's counter, so Kevin
  cannot be charged** (`google_take()`, `20261211100000_google_usage`; he asked
  on 2026-12-09 for something that "doesn't go over the limit"). It counts each
  kind by Google's billing unit — a map load, a matrix element (home × place) —
  BEFORE the request, and says no past 90% of
  the month's free amount or a quarter of that in one day. Days and months
  are Pacific, because Google's are. The page asks `listing-page`'s `map` action
  before it fetches Google's script, once per map created; a no is the free map
  and the free sources, exactly like a failed key. `commute` takes its units
  first and answers `exhausted: true` on a no; a mode refused alone
  is left blank and marked `asked: {transit: false}`, so its blank is not
  written as "no transit route". A counter that cannot be reached is a no.
  - **The free amounts are in the SQL, `google_free()`**, from Google's price
    list on 2026-12-09: map loads 10,000 (Dynamic Maps, Essentials), drive times
    with traffic 5,000 (Route Matrix Pro: TRAFFIC_AWARE is what makes it Pro),
    transit 10,000 (Essentials). `places_text` (restaurant IDs, held to 5,000)
    is still there and nothing asks for it since 2026-12-10; the admin's list
    leaves it out. If Google's prices change, change them there.
  - **`google_take` is service-role only**, revoked from anon and authenticated
    by name: with the public key one loop would spend the month and switch
    Google off for every client. `google_usage_now()` is the admin's read, shown
    as "Google this month" at the foot of `/admin/send-listings` once the key
    is set ([googleAllowance.ts](src/lib/googleAllowance.ts) writes its lines).
  - **Unused allowance is not "spent" at the end of the month, and must not
    be.** Kevin asked whether leftover requests should be used up. They should
    not: Google's terms forbid pre-fetching and keeping these results, so the
    requests would produce nothing the site may keep, and a free amount left
    unused costs nothing. What the monthly counter does instead is let a quiet
    day's share go to any later day of the month, up to the daily quarter.
  - **The browser key is public, so Google's own daily quota on the Maps
    JavaScript API (about 320 a day) stays the outer lock** against anyone using
    it from outside the site. The server key never leaves the function.
- **Deploy order**: the migration, then `listing-page` and `send-listings`, then
  the site. `20261210100000_listing_send_language` (language and the saved
  search) and `20261211100000_google_usage` (the counter) went first, the same
  way: the site's `map` call needs the function, and the function's counter
  needs the migration. `20261212100000_listing_send_routes` (the kept routes)
  went the same way, the function before the site, so the page never asks for
  `routes` from a function that does not know the action.

#### Finding homes for a client (the search on `/admin/send-listings`)

Kevin asked on 2026-12-09 to narrow homes down for a client — single family, a
price range, A/C, gas heat, square feet — and pick them on a map.
[ListingFinder](src/components/admin/ListingFinder.tsx) is the form, list and
map; [listingFinder.ts](src/lib/listingFinder.ts) is pure and turns the form into
the question; [listingFinderFetch.ts](src/lib/listingFinderFetch.ts) asks it.
`node scripts/send-listings-check.ts` covers the pure half.

- **A/C and heat are codes, and the codes depend on the kind of home.** Gas heat
  is N on a single-family, I on a condo or multi-family and C on a rental, so
  the filter is one branch per type (`prop_type = SF AND heating has N`, OR …),
  run in the database. A letter tested across every type would call a condo's
  hot-water baseboard "gas". **Rentals have no A/C codes at all**, so A/C is
  not offered for rent.
- **The search is saved with the message** (`listing_sends.criteria`), so
  opening a client brings back what Kevin last searched for them.
  `criteriaFrom()` drops anything it does not recognise, so an old search still
  opens.
- **Towns are Massachusetts towns, as MLS PIN spells them** (Kevin, 2026-12-15:
  "Newto" or "Quin" should find Newton or Quincy). The old field was a datalist
  beside an Add button that sent whatever was typed, so "Newto" searched a town
  that does not exist and found nothing; its list also came from
  `idx_town_counts`, which is every state's towns. Now:
  - The list is [maTowns.ts](src/lib/maTowns.ts), 352 names. It is generated
    by `node scripts/generate-idx-towns.mjs` from MLS PIN's public town table,
    the same table idx-sync names towns with, so every name is a string
    `idx_listings.town` holds: Foxboro, Middleboro, Manchester. The script
    leaves a file alone when nothing in it changed.
  - [townSearch.ts](src/lib/townSearch.ts) is pure and does the matching: the
    start of the name ("newto"), the start of each word ("n and" is North
    Andover), other names (Foxborough, Manchester-by-the-Sea, Boston's
    neighbourhoods, in `TOWN_ALIASES`), and a near miss only when nothing else
    matched ("wellsley"). Kevin's 17 towns come first.
  - [TownPicker](src/components/admin/TownPicker.tsx) puts each town in the
    field as a chip, and Enter takes the top suggestion. It is not SuggestInput,
    whose Enter must never take a row nobody highlighted, because that list
    comes from a server.
  - Typed text is never searched as it stands. At Search it becomes a town
    only if it means exactly one (`resolveTown`), or the search is refused with
    the reason. A saved search is read back the same way: "Newto" is Newton.
- **Single-family styles are a choice** (Kevin, 2026-12-15). Picking Single
  family shows them.
  - `style` is a comma-separated SET, so a home matches when any of its styles
    is one asked for.
  - Styles are stored as the codebook's labels and turned into codes per type,
    like heat, because "A" is Colonial on a house and Detached on a condo.
  - They narrow the houses only. With condos picked too, every condo still
    comes, and without Single family they are not asked.
  - Every active single family had a style on 2026-12-15 (6,393 of 6,393).
  - `STYLE_CHOICES` lists all 40 of the codebook's styles, which the check
    asserts. The sixteen most listed are shown first and the rest are behind
    "more styles".
- **Amounts are read the way an agent types them** (`parseAmount`): "850k",
  "1.2m", and for a sale a bare "1.2" is $1.2M and "850" is $850k. The box
  writes the amount out in full when it is left, so what was understood is on
  screen before the search runs. A rent is taken as written. Low and high
  typed the wrong way round are swapped, and switching between For sale and
  For rent clears the price.
- **The form is labelled rows, and it folds after a search** (rebuilt
  2026-12-15, when Kevin found it looked "like a first grader made it").
  - Its dropdowns had rendered as grey text with no border, because
    NativeSelect draws only the chevron and the finder passed it no classes.
  - Counts and A/C are buttons in a track. The answer that asks nothing
    ("Any") sits on a white thumb, and a narrowing one is ink.
  - A search folds the form to one line, with "Change the search" to open it
    again, and brings the finder's section (its heading and the finder) under
    the navbar. While the first page loads, the results area keeps a screen's
    height. Without that, the page is too short to scroll there, and Chrome's
    scroll anchoring then leaves the reader at the footer as the results grow
    in above it.
  - A search that fails says it got no answer, never "Nothing matches", and
    takes the last search's homes off the screen, since they are not what was
    just asked.
- **The search comes straight back to the finder as its `criteria` prop.** The
  finder records what it just sent (`seen`) before calling `onSearched`. Without
  that, the echo looked like a different client's search arriving and wiped the
  results the moment they were found.
- **The map is Leaflet on OpenStreetMap, never Google's**: it is opened all day
  and costs nothing, and nothing on it is Google data. Gold pins are homes
  already on the message.
- Not an `AdminCard`, for the town list's sake (the same reason as Homes and Who).

### Marketing documents (`/admin/marketing`)

Admin only. The three things Kevin hands out for a listing and used to lay out
by hand in a slide program: a folded **booklet**, a **home expenses** sheet and
a **home upgrades** sheet. Type an address or an MLS number and the booklet
fills itself in; the sheets are typed (or pasted — several lines pasted into one
row become several rows). His originals are in `pdf/`, which is not committed.

- **Three modules, split the way the estimate is.**
  [marketing.ts](src/lib/marketing.ts) is pure — the document's shape, what MLS
  fills in, the crop, the total, where a list breaks — and
  `node scripts/marketing-check.ts` runs it, including his own 26-line Natick
  sheet (two pages, $386,266.76). [marketingStore.ts](src/lib/marketingStore.ts)
  is everything that touches Supabase and decides nothing. Drawing is in
  [src/components/marketing/](src/components/marketing/).
- **`marketing_documents.doc` is one jsonb column and `marketing.ts` is its
  contract**, like `rentalApplication.ts`. `hydrateDoc()` lays a stored document
  over a blank one field by field and keeps a field only where its type is
  right, so a document saved before a field existed still opens. The columns
  beside it (`kind`, `design`, `title`, `mls_number`) are copies written at save
  so the list need not open every document. `mls_number` has no foreign key, for
  the reason no other table's does.
- **A picture is never a URL and never redrawn.** A frame holds `{mls, n}` or an
  upload's path, and a crop is three numbers (`x`, `y`, `zoom`). MLS PIN's photo
  host sends no CORS header (measured 2026-10-09), so a page may SHOW its
  photographs and may not read their pixels: a canvas crop — what
  react-image-crop does on `/profile` — throws on every listing photo. It is
  also why there is no pdf-lib here.
- **So printing is the browser's own print box, from a frame.**
  [DocFrame](src/components/DocFrame.tsx) draws the document in an
  `<iframe srcDoc>` with its own stylesheet
  ([print.css](src/components/marketing/designs/print.css), imported `?raw`) and
  its own `@page`, and React portals the designs into it. The frame is what
  keeps `index.css`'s print rules out — every printed page there is 7.5pt
  portrait with its buttons hidden and dark backgrounds stripped, all
  `!important` — and it makes the preview and the printout the same document
  rather than two that resemble each other. "Save as PDF" in the print box is
  the file. `print-color-adjust: exact` is what prints the dark designs without
  anyone ticking "Background graphics".
- **The photograph is placed WHOLE behind its frame, never `object-fit: cover`**
  ([Pic.tsx](src/components/marketing/Pic.tsx)). The two look identical on
  screen. Chrome's PDF writer keeps a JPEG as the JPEG it is only when the whole
  picture is drawn; asked for part of one, it stores that part uncompressed.
  Measured: the same booklet saved as 7 MB placed whole and 24–26 MB with
  `object-fit` — over Gmail's limit. `drawnSize()`/`drawnOffset()` are both the
  arithmetic the check proves (no position, zoom or shape leaves an empty edge)
  and the numbers the page draws with.
- **A drag uses pointer capture, not listeners on `window`.** The frames are in
  another document; the `window` a module sees is not the one the pointer is
  over. Zoom is a slider, since a wheel over a page that also scrolls is a fight.
  **The bar holding it is pinned under the navbar for the whole height of the
  editor's right-hand column**, which is as tall as the fields beside it, and
  the paper is pinned below it on a wide screen. It scrolled away with the page,
  so zooming the headshot at the foot of a sheet meant scrolling up to the
  slider and back down (Kevin, 2026-11-07); then it was pinned INSIDE the
  paper's own scroll, where it still left: a scroll over the paper runs on into
  the page at the paper's end, the page pushes the paper column up as the grid
  ends, and the bar went with it while the headshot was still on screen
  (Kevin, 2026-11-08). The paper's `lg:top-[10.5rem]` is the bar's fixed
  `lg:h-[3.75rem]` below `top-24`; change one and change the other. Check it by
  wheeling over the paper to the footer at 1280x720 and reading the bar's top.
- **`photoUrl(…, 'print')` asks for more than the host holds and gets the
  original**, which is whatever the listing agent uploaded: 2048px wide on one
  Newton listing, 1280px on another, 481px on a third. A frame whose picture
  would print under 150 pixels to the inch is flagged "will print soft" — from
  `naturalWidth`, which is readable cross-origin.
- **What MLS does not have is left out, never printed as 0** (`statsFrom`). A
  list price under $10,000 is a placeholder and is left blank; a condo never
  prints a lot size, which is the complex's; two half baths are spelled out
  rather than rounded into a different house.
- **A column exists only when something is in it, and a total only when every
  row is a plain dollar amount** (`layoutSheet`, `sumValues`). That one rule is
  his three upgrade sheets: dates and upgrades, upgrades alone, upgrades and
  values with a total. An expense sheet is never totalled — its lines are ranges
  and per-visit prices. Page breaks are worked out from the text, and each
  design's table must fit `DENSITY`'s line counts above its footer. Nothing in
  the check script measures that: re-check it in a browser after changing a
  sheet's CSS, at all three densities, by comparing each page's list (and note)
  with the top of its footer. A sheet with a large photograph (Gallery, Modern,
  Arch, Split) makes the room by shrinking the photo at `d-regular` and
  `d-compact`, which the page carries as a class. Every table is 640px wide,
  because `layoutSheet` wraps lines at that width.
- **A plain amount gets its dollar sign and commas, twice over** (Kevin,
  2026-11-08: "12000" printed bare). `typedMoney` rewrites the box as it is
  typed, and only while the text is digits, commas, a "$" and up to two cents,
  so "$70 - $80 / month" and the space before " / month" survive; the box is
  rewritten in the change handler itself, because a cursor put back a frame
  later lands after the next keystroke. `printedValue` formats again at print
  (`SheetRow.valueCell`), so a sheet saved with bare figures prints right.
  Each line in the editor is a card with the description across its width:
  in one row, the year, the value and three buttons left the description six
  pixels wide on an upgrade sheet.
- **The designs share ONE pool of frame keys** (`cover`, `back1`, `in1`…), which
  is what lets a design be switched without losing the pictures chosen and
  cropped. Booklets: Classic and Welcome Home are rebuilt from his files; Noir
  and Gallery are new. Sheets: Classic and Classic Blue are his (the blue is the
  second version of his expense sheet); Noir, Gallery, Modern, Arch and Split
  are new, and Gallery was redesigned on 2026-11-07 to match the Gallery
  booklet's cover. **Classic's title is set in the fonts of his own file**,
  Alegreya SC Medium for HOME and Monsieur La Doulaise for the word after it,
  read out of the PDF with `pdffonts`. Three look-alikes (a slab, Allura,
  Playfair italic) went live first and he rejected each; when rebuilding one of
  his documents, run `pdffonts` on it before choosing a face. His Welcome Home
  booklet's headline is Alegreya SC Bold in his file and still a slab here.
  Split's block is champagne, not black (he found black too dark); Noir is the
  one dark design on purpose. With two agents, no sheet draws a logo; both
  brokerage names still print. A frame (`.pic`) must never be
  `position: static`: its picture is absolutely placed inside it, and Classic's
  two-agent headshot filled the whole footer that way. Adding one means
  `DESIGNS` in `marketing.ts`, a component, and its entry in
  [designs/index.tsx](src/components/marketing/designs/index.tsx).
- **The brokerage is always printed** (`brokerageOf`) — 254 CMR 3.09 — per
  agent, because a co-listing can be two brokerages; a blank field falls back to
  `SITE.brokerage`. A logo is an optional upload, and the dark designs do not
  draw one. The editor names the listing office and, when it is not one of the
  brokerages on the page, says to get the listing agent's OK: a booklet with
  Kevin's name on it reads as his listing.
- **The `marketing-images` bucket is PUBLIC to read, unlike `rental-documents`.**
  These are pictures made to be handed out, and a signed URL would expire under
  a booklet that takes an hour to lay out. Only the admin can write or delete.
  Uploads are resized to 2400px in the browser first — they are Kevin's own
  files, so unlike MLS photos they can be — and a duplicate shares its
  original's uploads, so `deleteDoc` removes a picture only when no other
  document lists it.
- **It saves itself** 1.2 s after the last change; printing and leaving flush
  first. An open document is `?doc=<id>`, so it needs no rewrite.
- **The listing field searches EVERY listing, sold ones included**
  (`ListingLookup scope="all"`), while open houses and showing tours keep the
  active feed. The first thing Kevin typed was one of his own closed listings and
  he was offered nothing (2026-10-10). Both scopes run on the same trigram
  index, which covers the whole table.
- **The editor's sections are NOT `AdminCard`s, and that is the other half of
  the same bug.** `AdminCard` is `overflow-hidden`; the suggestions drop below
  the field, past the card's bottom edge, and were cut off — found, and
  invisible. The browser check that passed had asked only whether an option
  existed. `check_lookup` now asks `elementFromPoint` at each option's centre:
  a test of something a person clicks has to hit-test it, because Playwright
  will happily find, and even click, what nobody can see.

#### "Around the home" — the booklet's neighborhood page

An optional third page (Kevin, 2026-10-10: schools, parks, restaurants,
highways, a map): a map with the house at its centre, and what is near it. It
prints on its own sheet and is tucked inside.
[around.ts](src/lib/around.ts) is pure and checked like `marketing.ts`;
[aroundFetch.ts](src/lib/aroundFetch.ts) only asks.

- **Four sources, each free, keyless and readable from the page — and not the
  one that could have done it all.** Schools (the PK-12 layer, from DESE),
  parks (Protected and Recreational OpenSpace) and highway interchanges are
  MassGIS layers on `arcgisserver.digital.mass.gov/…/AGOL`, the server the
  address suggestions already use; stations are the MBTA's API; restaurants,
  cafés and groceries are OpenStreetMap through komoot's Photon
  (`/reverse?osm_tag=…`), because nobody official publishes those. Overpass
  would answer all six in one request and was the first choice: on 2026-10-10
  it took 46 seconds to time out on one neighborhood, twice, and answers 406
  without a `Referer`. Do not move back to it to "simplify".
- **Each list is fetched separately and fails separately**
  (`Promise.allSettled`). One service down costs one list, which is named in
  the editor and keeps what it had.
- **Massachusetts only.** `locate()` is the Commonwealth's locator and refuses
  a match under 85: a pin on the wrong street puts every distance out.
- **Nothing on the page is written by us.** Names and distances are a source's
  or typed by Kevin; an empty list is left off. Distances are STRAIGHT-LINE and
  the small print says so — a drive time needs a routing service, and a guess
  would be a number about the house nobody measured.
- **A school nearby is not a school assigned**, and no free source says which
  is. The heading says "nearby", the small print says the district decides,
  and there are no ratings. `schoolsFrom` ticks the two nearest public
  elementary schools, the nearest public middle school and the TWO nearest
  public high schools, then the nearest remaining public ones; private,
  charter and special-education schools are listed unticked. Two high schools
  because the nearest is often not the one anybody means — at 151 Washington
  St, Medford it is the alternative school, with Medford High next — and they
  are offered however far down the list they fall: 46 schools are within range
  of that address, and cut to the nearest fourteen Medford High was not there
  to tick. A pre-K programme is "Public Elementary" in the layer and was ticked
  FIRST until the check caught it.
- **A park is several rows of one name** (the layer is per parcel): they are
  merged, the acres added, the distance measured to the nearest corner of any,
  and the pin put on the largest. School grounds are in the layer as recreation
  land and are left out.
- **A highway is one line, at its nearest EXIT** — the road can pass a quarter
  of a mile from a house whose nearest ramp is three miles off.
- **Numbers run in one sequence and only places ON the map get one**
  (`shownPlaces`). An exit four miles off is a line with a dot, not a "14"
  that sends the reader hunting for a pin that is not there.
- **The map is a grid of plain `<img>` tiles** from `tile.openstreetmap.org`,
  with the pins as ordinary elements over it — no mapping library, no canvas.
  Tiles, like MLS photos, may be shown and not read. `MAP_FRAME` is one size in
  every design so the pins need one sum, and "© OpenStreetMap contributors" on
  the map is a condition of use. Tiles are drawn at 192px (`TILE_DRAWN`): at
  256 the map prints as soft as a screenshot, at 128 it is crisp and the street
  names are under four points. The tile server refuses a request with no
  `Referer`, which a test that `set_content`s into a blank page does not send.
- **One layout, four skins** ([Around.tsx](src/components/marketing/designs/Around.tsx),
  `ar-<design>` in print.css), so it matches whichever booklet it is tucked
  into without being built four times.
- **Choosing another listing drops the old address's map and lists** and keeps
  the page switched on and whatever was typed by hand (ids starting
  `manual-`). Finding again replaces what was found and keeps the same.
- **The editor says to keep the page to names and distances.** Describing who
  lives somewhere, or calling it safe or good for families, is a fair-housing
  problem, and so is ranking the schools. Do not add a "neighborhood
  description" generator to this page.

**The `/admin` hub's cards are in headed groups** — Clients, Listings, Sign-in
kiosks. The kiosks had a heading and the tools above them had none (Kevin,
2026-10-09). A tool's group is the `group` on its `ADMIN_LINKS` entry; the nav
strip in the header ignores it.

### Transactional email

Two senders, and only one of them is ours today.

- **Our own mail goes through Resend** from `Kevin Hoang <contact@kevinhoang.co>`
  — `submit-contact`, the two sign-in functions, `rental-application-invite`'s
  `send` action, `rental-application-submitted`, `submit-valuation-request`,
  `market-email`, and the showing and listing senders. All of them share
  Resend's free 100 a day. `RESEND_API_KEY` is a project
  secret; each function no-ops with a readable error without it.
- **Supabase Auth's own mail** — confirm signup, password reset, email change —
  does NOT go through Resend by default. It ships from
  `noreply@mail.app.supabase.io`, a shared domain unrelated to this site, with an
  unstyled one-line body. It reads as phishing next to the invite email that
  brought the person here, and that shared sender is rate-limited to a handful of
  messages an hour, so it is also a signup failure waiting for a busy day.
- **The templates live in [supabase/templates/](supabase/templates/)** and are
  wired up in `supabase/config.toml`, so they are reviewable and versioned rather
  than only existing in a dashboard field — the same argument as creating the
  `rental-documents` bucket in a migration. `supabase config push` applies them to
  the linked project. They use Supabase's own `{{ .ConfirmationURL }}` /
  `{{ .Email }}` / `{{ .NewEmail }}` variables, not ours.
- **`[auth.email.notification.*]` is a DIFFERENT mechanism from
  `[auth.email.template.*]`, and the difference is the point.** A template is
  transactional: something is pending and the mail carries the link that
  completes it. A notification is a notice — the change has already happened, and
  the mail exists so the person it happened TO finds out. They are **off by
  default**, which means a stolen session could change a password and leave no
  trace anywhere the account holder would see. `password_changed` and
  `phone_changed` are enabled here; Supabase also supports `email_changed`,
  `mfa_factor_enrolled`, `mfa_factor_unenrolled`, `identity_linked` and
  `identity_unlinked`. Variables are `{{ .Email }}`, `{{ .SiteURL }}`,
  `{{ .Data }}`, plus `{{ .Phone }}` / `{{ .OldPhone }}` on the phone one.
- **A security notice carries NO button.** Both of these end with the site
  address to type by hand, not a link to click. A mail that says "your password
  changed — click here if this wasn't you" teaches precisely the habit the next
  phishing email depends on, and the reader's safe route is one they already
  know. The phone notice shows the old number as well as the new, because "your
  number changed" tells somebody who did not change it nothing they can act on.
- **The template is the smaller half.** What makes an email look legitimate is the
  sender matching the domain the link points at. Custom SMTP pointed at Resend
  with `contact@kevinhoang.co` is the fix — that address is already verified
  there, so SPF and DKIM align — and it also lifts the rate limit. It is
  configured under Authentication → SMTP Settings, host `smtp.resend.com`, user
  `resend`, password the same API key. Do not put the API key in `config.toml`.

### The Vietnamese tree (`/vi`)

- **Real prerendered routes, one per entry** in
  [src/lib/viRoutes.ts](src/lib/viRoutes.ts) with the English page each one
  pairs with — seventeen since 2026-11-06. They exist because the language
  toggle swaps copy *after* hydration — so before this, not one word of
  Vietnamese appeared in any prerendered document and no crawler had ever seen
  any of it. The toggle still works everywhere else; `/vi` supersedes it only
  for the paired pages.
- **Content is literal Vietnamese JSX, never `t()`.** i18n is pinned to
  `lng: 'en'` during generation, so anything assembled through
  `useTranslation()` prerenders in English regardless of what the reader has
  selected. This is the same constraint that forced `LanguagePreference` to
  apply the stored language after mount.
- **hreflang must be reciprocal or it is ignored.** Every page in a set lists
  every member *including itself*, plus `x-default` pointing at the English
  one. Both sides derive from `alternatesFor()` so that is structurally true
  rather than something to remember. hreflang is **not** a canonical — each
  page keeps its own self-referencing canonical.
- **NAP is not translated.** Phone, email and address come from `SITE` on the
  Vietnamese pages exactly as everywhere else.
- **The desktop menu pairs each English page with its Vietnamese one, on the same
  line** (`PANEL_ROWS` in [Navbar.tsx](src/components/Navbar.tsx)). It was the
  English links, then all eleven Vietnamese ones beneath — twenty rows, taller
  than a laptop screen. The rows are derived from `VI_ROUTES`, so a new
  Vietnamese route arrives beside its English page without being listed twice.
  Every column carries a heading ("English", "Tiếng Việt", "中文"); a heading
  over one column only read as a layout mistake.
- **Every row of that menu has all three languages, and the rows are A to Z by
  their English name, Home first** (Kevin, 2026-11-06: the order was confusing,
  and he wanted no empty cells). He chose to have pages written for every gap
  rather than leave cells empty, so four Vietnamese pages (`/vi/mua-nha-lan-dau`,
  `/vi/thi-truong`, `/vi/dich-vu-tieng-trung`, `/vi/maggie-li`), two Chinese
  (`/zh/shichang`, `/zh/yuenanyu-fuwu`) and one English (`/maggie-li`) exist for
  that reason. A new English page in the menu needs a partner in both trees, or
  its row has a gap again. The order is read from en.json, not `t()`, so the
  toggle does not reshuffle it. On a phone each language is its own list, sorted
  in its own alphabet (Vietnamese order; pinyin for Chinese). The menu is closed
  in the prerendered HTML, so `localeCompare` there never meets hydration.
- **`/vi/thi-truong` and `/zh/shichang` are /market's table, not translated
  reports.** All three render [MarketGlance](src/components/market/MarketGlance.tsx)
  from the same summary.json, with only the words passed in, and each town links
  to its English report. The sentences in a report stay English.
- **`/vi/dich-vu-tieng-viet` shares its copy with the English page's toggle**
  through [src/data/viServices.tsx](src/data/viServices.tsx); only the links
  differ. It has its OWN h1 and title because the toggle copy's h1 is the `/vi`
  homepage's h1 word for word, and it leaves out the two FAQ questions `/vi` and
  `/vi/cau-hoi-thuong-gap` already answer.
- **`/vi/bai-viet` does not translate the blog.** Like `/vi/khu-vuc`, it
  describes the English posts by topic in Vietnamese and links to them. Topics
  are assigned by slug in `ViBlog.tsx`; titles are read from `blogData`, and a
  post assigned to no topic falls into a last "Bài viết khác" group rather than
  disappearing. `BlogPost` has `titleVi`/`excerptVi`/`contentVi` for posts
  translated properly, one at a time.
- **The town guides are deliberately NOT translated.** Seventeen near-identical
  translations is the scaled-content shape this corpus was cleaned of once.
  `/vi/khu-vuc` describes them and links out to the English guides instead.

### The Chinese tree (`/zh`)

Kevin asked on 2026-10-31 for a Chinese side of the site. **He does not speak
Chinese**, so this is not `/vi` translated: every button, number and form reaches
**Maggie Li** of William Raveis Real Estate, his referral partner, and LPT Realty
has approved promoting it that way. Her site is the `maggie-li-website` repo.
[zhRoutes.ts](src/lib/zhRoutes.ts) is the list, [ZhPage](src/components/ZhPage.tsx)
the shell, `CHINESE_PARTNER` in siteConfig.ts her details, and
`node scripts/zh-check.mjs` reads the built pages.

- **No page may say Kevin explains, answers or does anything in Chinese.** Say
  Maggie, or say nobody. The check script looks for sentences that break this,
  because nobody who works on this site can read them.
- **No page explains itself, the site or the two of them.** Maggie read the pages
  on 2026-10-31 and asked for "Maggie 和 Kevin Hoang 是什么关系？" and "欢迎所有客户
  / 这个页面存在，是因为…" to go, and found "things like this" strange. So the boxed
  notice that opened every page (whose site, Kevin does not speak Chinese, separate
  brokerages), `/zh/guanyu`'s "why two names / who wrote this", `/zh/pingjia`'s FAQ
  about why reviews are not translated, and every "she serves everyone" paragraph
  are gone. The footer says whose site it is and names both brokerages; its
  公平住房机会 (Equal Housing Opportunity) line is how a real estate page says
  everyone is welcome. `zh-check` fails on the rejected wording (`REJECTED_WORDING`).
  The English `/chinese-speaking-real-estate-agent` lost the same two sections.
- **Write it as a Chinese agent would, not as English in Chinese words.** The pass
  on 2026-11-06 found "mid-century" rendered 中世纪 (medieval), Newton's villages as
  村区, "the most expensive misconception" (最昂贵的误解), "you'll find" (您会看到),
  "relocation buyers" (搬迁买家) and "highly regarded schools" (受到重视的学校系统).
  See the glossary at the end of this section.
- **Nothing about referral fees** (Kevin's decision, 2026-10-31).
- **Only what her own site states plainly:** Mandarin and English, the brokerage,
  Newton, the AREAA board seat, her phone, email and WeChat. Her rankings are left
  to her site, which is one link away; her own repo notes one still needs a source.
  She is **not** claimed to speak Cantonese, and she has no Chinese name here,
  because nothing records one. Add one to `CHINESE_PARTNER` if she supplies it.
- **Both brokerages on every page**: 254 CMR 3.09, in the ZhFooter.
- **She covers all 17 towns** (Kevin, 2026-10-31), though her own site lists ten.
- **The form emails Maggie and Kevin and files the person in the CRM**
  (`lang: 'zh'` on `submit-contact`, source "Website - Chinese (Maggie Li)"), so
  Kevin has a record of who came through. Calls and WeChat go straight to her and
  leave none. Her address is fixed in the function; a request cannot name a
  recipient. The page says who will see a message. `submit-contact` also escapes
  what is typed now, since that email reaches someone outside this business.
- **`/zh/pingjia` shows reviews of Kevin, and its h1 says so.** Beside her number
  they would otherwise read as hers. Verbatim English, for `/vi/danh-gia`'s reason;
  her own reviews are linked. For the same reason `TownSoldListings` is left off
  the Chinese guides and the ten closings stay English.
- **Language, never ethnicity.** No "towns with a large Chinese community" and no
  school rankings, which is steering by national origin. So the guides drop the
  English "Who is X right for?" sections and "elite schools". The rest of the site
  came into line on 2026-10-31 at Kevin's request: `/vi/khu-vuc` no longer says where
  the Vietnamese community lives, and the English guides and FAQ lost "safety",
  "family-friendly", "Families prioritizing...", "Italian-American roots", the
  letter to the seller and "standard fee 5-6%". Write "buyers", and name the need.
- **Not a literal translation where a literal one would make a claim.** `/faq`'s
  answers about how "we" work describe Kevin's practice and would be statements
  about Maggie's. Love letters and "5-6% commission" are not carried across either.
  Roadmaps come from the Massachusetts version on `/vi`, not the generic English
  strings. No Chinese page may suggest waiving an inspection (760 CMR 74.00).
- **Town guides ARE translated here**, unlike `/vi/khu-vuc`, because a town and its
  schools are what a Chinese-speaking buyer searches for. One lazy route per town
  ([src/data/zh/towns/](src/data/zh/towns/), globbed in AppRoutes), each handed its
  guide as a prop like the market pages. The layout is the shared
  [TownGuideSections](src/components/TownGuideSections.tsx). Station and school names
  stay English, because that is what is on the sign; [townFaqsZh](src/lib/townFaqsZh.ts)
  reads `TOWN_FACTS`, so a tax rate has one source. A new town needs a file there.
- **The blog and market reports are NOT translated yet, and come in batches once
  Maggie has read the first pages** (Kevin's decision). Google's spam policy names
  translation published without human review, and the corpus was cleaned of scaled
  content once already. `/zh/wenzhang` links the English posts under Chinese titles
  ([blogTitles.ts](src/data/zh/blogTitles.ts)) and says they are English. Topic
  groups live in [blogTopics.ts](src/data/blogTopics.ts), shared with `/vi/bai-viet`.
  `/zh/shichang` (2026-11-06) is the same arrangement for the market: the table in
  Chinese, the reports in English. Kevin let it go up before Maggie read it; it is
  next on her list, with `/zh/yuenanyu-fuwu`.
- **`/zh/yuenanyu-fuwu` is Kevin's Vietnamese service, in Chinese**, for a family
  in which some people would rather work in Vietnamese and some in Chinese. It is
  about Kevin, so zh-check counts it with `/zh/guanyu`: his name in the title, not
  hers. Its buttons still reach Maggie, his phone is not linked (the way to him is
  `/vi/lien-he` and `/contact`), and no sentence has him do anything in Chinese.
- **`/zh/maggie-li` has partners since 2026-11-06**, `/maggie-li` and
  `/vi/maggie-li`, so no Chinese page is unpaired any more. Both say only what the
  Chinese page says about her.
- **English on purpose:** `/search` and listings (MLS PIN: noindex), the ten closings,
  `/needham-real-estate-agent` (it is about hiring Kevin), the legal pages (not
  without a lawyer), sign-in, applications, admin.
- **What makes her show up in search, all deliberate** (Kevin asked for "SEO to the
  max" on 2026-10-31):
  - **Her name in every title**: `ZhPage` adds `| Maggie Li` unless the title has its
    own pipe, which only the two pages about Kevin use. Town titles lead with what
    is searched, `<town>（<English>, MA）买房指南`, while the h1 stays 住在<town>.
  - **Her name, address and phone on every page**, in the footer and in
    `partnerAgent()`, exactly as on her **Google Business Profile**: a second domain
    repeating them is what local search calls a citation. That is "1229 Centre St,
    Newton Centre, MA 02459" (checked 2026-11-06); her own site says "Newton", and
    Google is the one to match. The @ids are her site's own (`maggieli.co/#agent`,
    `/#maggie`), so an engine reads one person, not a namesake.
    `/zh/maggie-li` is a `ProfilePage`; every page says `inLanguage: zh-Hans`.
    `CHINESE_PARTNER.profiles` is named, like `SITE.profiles`, and `/zh/maggie-li`
    lists it as visible links, so her `sameAs` (her Google profile first) is backed.
  - **The direct question, answered**: "is there a Chinese-speaking agent in <town>?"
    opens every town FAQ, because that is what gets typed into an AI, and an answer
    engine lifts a question and its answer whole. /zh and the English page ask it too.
  - **`public/og-zh.jpg`**, her card, is what any /zh link unfurls as. Regenerate it
    with `fonts-noto-cjk` installed (see generate-icons.mjs), or Chinese comes out as
    boxes. Only the Chinese card needs that font.
  - **Links in from the English side with the words a person searches**: /about,
    /contact and every English town guide, to `/chinese-speaking-real-estate-agent`.
  - **`scripts/zh-fonts.mjs` (in `npm run build`)** makes the Google Fonts link
    non-blocking on /zh pages only. That host is blocked in mainland China, so a
    blocking link meant a blank page until it gave up. English pages keep it, because
    there it prevents a visible jump between fonts.
  - **IndexNow**: the key file is `public/5df7d710b180f78d8ec839d8631fedb1.txt`, and the
    /zh routes carry a real `lastmod` (`ZH_UPDATED` in routes.mjs), which is what
    makes them eligible. The key is in `submit-indexnow.mjs`, which pings on
    Vercel's production build only, so nothing has to be set in Vercel. Move
    `ZH_UPDATED` only when the text changes.
  - **What code cannot do** is most of the rest: her Google Business Profile, a link
    back from maggieli.co, and links from outside. Translating the blog is the largest
    on-site step left, and waits on her review as above.
- **Simplified, but hreflang `zh`.** There is one Chinese version, and `zh-Hans`
  would tell Google it is not for someone searching in Traditional characters.
  `<html lang>` is `zh-Hans`, or Windows draws the glyphs in a Japanese font.
- **`<html lang>` now comes from `<Seo>` on every page**, and `index.html` has no
  `lang`, because the generator prepends attributes and the first one wins.
  `LanguagePreference` no longer overwrites it on `/vi` and `/zh`: until 2026-10-31
  it marked every Vietnamese page `en` the moment it hydrated.
- **No Chinese web font.** Several megabytes, and each device has one. `index.css`
  sets the stack, looser line spacing, and no italics, which a browser fakes.
- Glossary, so the pages stay consistent: 购房要约 Offer to Purchase · 买卖合同 P&S ·
  贷款预批 pre-approval · 验房 inspection · 银行估价 appraisal · 过户 closing · 定金
  deposit · 附加条件 contingency · 产权 title · 地契 deed · 地契税 deed excise · 契约登记处
  Registry of Deeds · 估税价值 assessed value · 买方经纪 buyer's agent · 卖方经纪 listing
  agent · 化粪池 septic · 含铅油漆 lead paint · 两户住宅 two-family · 三层楼 triple-decker ·
  社区（village）a Newton village, never 村区 · Open House（开放日）· 殖民风格 Colonial ·
  世纪中期 / 二十世纪中期 mid-century, never 中世纪 · 外地搬来的买家 relocation buyers ·
  口碑很好的公立学校 well-regarded schools (no rankings) · 长期基本面 long-term
  fundamentals · 办公室位于 Newton, for where Maggie works (not 常驻).
  Buying is goufang and selling shoufang in URLs, because "maifang" is both.

### Moving from Connecticut (`/relocation` and four posts)

Kevin was born and raised in Connecticut and lived in South Windsor for 25 years
before moving up in the early 2020s (`SITE.roots`, his words of 2026-10-31). He
asked on 2026-10-31 why the page was not being found. Search Console, Aug 25 to
Oct 29: 109 impressions, no clicks, and no search containing "Connecticut" had
shown the site at all. The page was logistics only and never said where he is
from. It was rewritten on 2026-11-06 around his story and the question people
actually search, which is WHY move, with four posts that each own one question
(`connecticutPosts` in blogData.ts: taxes, work, schools, selling the CT house).

- **Every figure is in [ctToMa.ts](src/data/ctToMa.ts) with its period and
  source**, and the page lists every source at its foot. The posts repeat the same
  figures in prose: change one there and search the posts for it. What could not
  be read at its source was left out (RMV deadlines, a 2024 Census income figure,
  the DLS table), not filled in from aggregators.
- **One source for both states wherever there is one**: Zillow's home value index
  for prices, BLS QCEW for jobs and pay, NAEP for schools (the two states' own tests
  are different exams and must never be set side by side).
- **The property-tax point is the one a Connecticut native makes**: a CT mill rate
  is on 70% of value (C.G.S. § 12-62a), a MA rate on 100%. Compare bills, not rates.
- **No town or school is ranked or called good for families or safe.** Familial
  status is protected; that is steering. Schools are compared at state level and
  the reader is sent to DESE profiles and CT EdSight.
- **Kevin is not licensed in Connecticut.** Nothing offers to list or sell a CT
  house: he refers the sale to a CT-licensed agent (unnamed, at his request; he
  wants people to talk to him first) and coordinates the timing. No referral fees.
- **The honest costs stay in**: CT home values (South Windsor ~$440k against Newton
  ~$1.48M), the $2M MA estate tax against CT's $15M, MA biotech's 2025 job losses,
  CT's higher finance pay. They are why the rest is believable.
- **Crumbling foundations are named** (state estimate, the CT disclosure form's
  pyrrhotite question, CFSIC, the conveyance-tax exemption), factually and without
  saying any town is affected. Kevin approved this with the plan.
- **The checklist is on the page.** It sat behind an email form whose success
  message said "check your email for the checklist" when nothing ever sent one. The
  form now asks only what Kevin answers himself.
- **The byline's date, `guideArticle()`'s `dateModified` and `RELOCATION_UPDATED`
  in routes.mjs are one claim.** Move all three when the text really changes, and
  none otherwise.

## The calculator (`HomeCalculator`)

- **One calculator in three places**: every listing page (`ListingPayment`),
  `/calculator`, and `/vi/cong-cu-tinh-toan`. Three views — living in it, renting
  it out, selling it. Until 2026-09-27 `/calculator` ran a separate
  `RealEstateCalculators` (sliders in cards, own arithmetic, 147 i18n keys, no
  PMI or cap rate) and listings had no seller view; it was deleted. The
  arithmetic is in [@/lib/mortgage](src/lib/mortgage.ts) and
  [@/lib/sellerProceeds](src/lib/sellerProceeds.ts); the component owns only UI.
- **Its words are literal strings in
  [copy.tsx](src/components/calculator/copy.tsx), never `t()`**, with the
  language passed as a prop — that is what lets `/vi/cong-cu-tinh-toan`
  prerender a working Vietnamese calculator instead of linking to an English
  one. One `CalculatorCopy` interface types both languages, so a label added to
  one and forgotten in the other fails the build. `/calculator` follows the
  toggle after mount; a listing page is always English, like the rest of it.
- **The seed says where each number came from** (listing, missing, or example),
  and the hints follow it. On `/calculator` every opening figure is an example
  and the intro says so before any number does.
- **The Massachusetts deed excise is $2.28 per $500 of price** (c.64D §1 plus
  the 14% surtax; DOR Directive 95-4, checked 2026-09-27), customarily the
  seller's. Barnstable County's rate is NOT modelled — official sources disagree
  on it — and the UI sends Cape sellers to their attorney. Commission opens at
  `SITE.assumedSellerCommissionRate`, dated and labelled as an assumption.

## Design system

The site ran **two** visual systems for months and was unified on 2026-08-27. Anything
new must join the one system rather than start a third.

### Two column widths, and only two

`theme.container` caps at 1400px, but every page also applies `px-4`, which beats the
container's own `2rem` padding (utilities layer beats components layer) — so an uncapped
page runs body text to ~1368px. Nothing on this site should. Every page picks one of:

- **`max-w-4xl` (896px) — prose.** Landing pages, `/vi/*`, blog posts, town guides,
  `/about`, the legal pages. Reading measure is the constraint.
- **`max-w-6xl` (1152px) — wide.** `/properties`, `/buyer`, `/seller`, `/blog`,
  `/neighborhoods`, `/testimonials`, `/contact`, `/calculator`, `/first-time-buyers`,
  the FAQ body. These carry card grids, tables, or the roadmap's sticky-sidebar layout,
  which at 896px squeezes the step-detail columns to ~38 characters.

A component that opens its own `container mx-auto px-4` — `BuyerResources`,
`SellerResources`, `RealEstateCalculators` — must respect the same cap, or it renders
wider than the page containing it.

### Colour tokens

Defined once in [tailwind.config.ts](tailwind.config.ts), with the full allow/deny table
in a comment there. The short version:

- `ink` `#1a1a1a` — text on light. `ink-deep` `#0d0d0f` — the dark surface.
  `bone` `#faf8f5` — the warm light surface.
- **Champagne has two values and they are not interchangeable.** `champagne` `#c5a572`
  is 8.31:1 on `ink-deep` but **2.33:1 on white** — it fails WCAG at every size on a
  light surface, so on light it may only be a *non-text mark* (`bg-champagne` rules,
  `decoration-champagne`, `marker:text-champagne`, borders, rings).
  `champagne-ink` `#8c6b35` is the same hue at 4.92:1 on white and is what text on a
  light surface uses — links, active nav labels, eyebrows. It is 3.94:1 on `ink-deep`,
  so it never goes there.
- Three real failures shipped before this rule existed: the homepage About subtitle,
  the ordered-list numerals on every blog post, and the FAQ contact card, whose links
  got *less* legible on hover.

**Colour that carries meaning is exempt from champagne**: the amber review stars, the
blue `important-notice` panels on `/buyer` and `/seller`, form-error red, and the
blue/purple `ACCENTS` in [Roadmap.tsx](src/components/Roadmap.tsx) — that pair is the
only thing telling the buyer and seller guides apart at a glance, which champagne alone
cannot do. Recolouring a signal to the brand accent deletes the signal.

### Two faces, and the homepage uses only one of them

`font-display` is Playfair Display and `font-sans` is Inter; both load from the
one Google Fonts stylesheet in [index.html](index.html), so choosing between them
costs no request.

The landing-page heroes are set in the serif. **The homepage is not** — as of
2026-09-13 there is no `font-display` anywhere on it, verified against the built
`dist/index.html`. The h1 is full caps at display size over a photograph, and
Playfair is a high-contrast transitional serif: at that size its hairlines and
ball terminals are doing a great deal of work against a moving background, where
Inter's even weight simply reads. It also takes the LCP element off the serif.
The section h2s — About, Stats, the market strip, Recent closings, Reviews,
Contact — went with it, because a
serif heading between two sans ones reads as a page assembled from two designs,
which this site genuinely was until 2026-08-27.

**All five are letterspaced, and positive tracking is the point.** Caps are one
height with flat sidebearings, so a line of them at a text face's default fit
reads as a wall; the h1 carried `tracking-tight`, which is tuned for mixed-case
display type and is exactly wrong here. Section h2s take `tracking-widest`
(0.1em) and the h1 `tracking-wider` (0.05em) — tracking comes DOWN as size goes
up, and the h1 is half again their size (52px against 36px; it was 7xl until
2026-10-29, when the skyline took the bottom of the hero and Kevin found the
copy pressed up against the navbar — at 52px the line sets in two). Both stay well short of the 0.15–0.3em the
eyebrows use, so the hierarchy between an eyebrow and a heading survives. The
h1's leading went up alongside it: letterspaced caps need the extra air or the
block closes back up vertically.

Every one of these strings is already uppercase in `en.json` **and** `vi.json`,
so the tracking is not applied to mixed-case text in either language.

**The h1 is the page title's words, "NEWTON & GREATER BOSTON REAL ESTATE AGENT"**
(2026-11-06), with the name and brokerage in the eyebrow and the subtitle naming
the engineering background, four towns and both languages. "YOUR TRUSTED REAL
ESTATE PARTNER IN GREATER BOSTON" named no town and no service anyone searches
for. The four buttons are one line on a laptop and two pairs on a phone: two
rows of two pushed the skyline below the fold at 1280x720. The homepage body
also links to the market reports (`HomeMarket`, from summary.json) and three
closings (`HomeClosings`), which it did not before.

Related: `.numeral` in [index.css](src/index.css) exists because Playfair ships
old-style figures, so no number goes in the display face either.

### The homepage skyline and the button sheen

Kevin asked on 2026-10-29 for the hero animation of his Entry Only and Livo
sites (`HouseArt`: one house drawn in line, windows lit), "but spectacular".
[HeroSkyline.tsx](src/components/HeroSkyline.tsx) is Greater Boston at
nightfall: Boston across the Charles in the middle, his kind of houses on either
side, drawn stroke by stroke, then lit, then left moving (traffic on the Zakim,
a sail, twinkling windows, a swaying sign).

- **It is in the flow under the copy, not laid over the photograph.** The copy
  centres in whatever height the skyline leaves, so the two never collide at
  any window size; the hero's `min-h-screen` still holds. The extra bottom
  gradient in [Hero.tsx](src/components/Hero.tsx) is what keeps the photo's
  own lines out of the drawing's sky.
- **The viewBox is 2400 wide and sliced from the bottom centre**
  (`xMidYMax slice`), so a phone sees the river and the towers and a desktop
  gets the houses too. Anything that matters on a phone goes within ~350 units
  of x=1200.
- **Everything is CSS from the prerendered HTML** (`.sk-*` in index.css;
  timing in inline `--d`/`--t`/`--p`), the same rule as `.enter`. The text is
  NOT animated: the h1 is the LCP element, and fading it in would delay LCP by
  the fade.
- **The windows, stars and reflections come from a seeded generator**, so the
  server and the browser write the same markup. Swapping it for `Math.random()`
  is a hydration failure on the homepage.
- **`.btn-pill` carries the Entry Only sheen** (a band of light on hover and
  focus), so every button on the site has it (see "One button"); the homepage CTA also
  glints once at 5.4 s (`btn-pill-glint`), as the drawing finishes. That rule's
  `transition` shorthand used to REPLACE each button's `transition-colors` —
  the hover colours snapped until it listed them itself.

### One chrome

[PageShell.tsx](src/components/PageShell.tsx) owns the dark hero, breadcrumbs, eyebrow,
h1, lede, credential strip and CTA band. `LandingPage`, `ViPage`, `/about` and `/faq`
sit on top of it; before this each had hand-copied the same class strings, and the dark
CTA band alone existed in four places. It also makes the BreadcrumbList rule structural:
the shell renders the visible trail and emits `breadcrumbs(crumbs)` from the same array,
or renders neither — there is no longer a way to ship one without the other.

**A page's body must go through `ShellSection`, not straight into `PageShell`'s
children.** `PageShell` renders `{children}` raw — it owns the hero, not the
column — so a page that passes its body directly renders full-bleed: no
horizontal padding, and no `max-w-*` cap, which is exactly the uncapped ~1368px
measure the two-widths rule exists to prevent. `/apply` and `/rentals` did that
until 2026-09-13, and it showed up as the application's sticky section index
sitting against the window while the same form inside `AdminShell` looked right.
`ShellSection` takes `width`, `className` and `inner`, so a page with its own
background or spacing still goes through it rather than hand-rolling
`container px-4`.

Padding lives in `PageShell` alone: its three containers are
`px-4 sm:px-6 lg:px-8`. `px-4` on its own is what every page used to carry, and
it OVERRIDES the container's configured `2rem` (utilities beat components), so
the configured gutter had never applied anywhere. `/faq` still hand-rolls
`container px-4` around the same sticky-sidebar layout and so keeps the old 16px.

**A dark button highlights in champagne, never in a different black.**
`bg-ink-deep text-white hover:bg-champagne hover:text-ink-deep` is the pair on
every dark button on a light surface. The admin's body buttons carried
`hover:bg-black/80` — a hover nobody could see — until 2026-10-08.

### One button

**Every button with words on it is one pill, from `pill()` in
[src/lib/pill.ts](src/lib/pill.ts) or from [`<Button>`](src/components/ui/button.tsx),
which reads the same tones.** Kevin found on 2026-10-30 that some buttons shone and
some did not. A browser walk of the built site put it at 113 of 237: each page had
its own copy of the class string, so the sheen reached only the ones written after
it existed, the contact forms had a white bar along the bottom instead, and sign-in,
the CRM and the kiosks were square-cornered. Never write a button's classes by hand,
and never pass `<Button>` its own colours: `cn()` lets them win over the tone.

- **A tone must end its hover on a colour a white band shows up on.** The sheen is
  white, so on an outline over a white page it runs and nobody can see it. That is
  why an outline fills with champagne on hover rather than only changing its border.
  Check a new tone by eye, frozen mid-sweep — the `getAnimations()` of a hovered
  button include the `::after` transition, which can be paused — because a check
  that the animation RAN passes on a band nobody can see.
- **`btn-pill-light` means "on a light surface"**: a lighter shadow and a
  champagne-ink focus ring. `pillTab()` is a tab in a rounded track, which shines
  but does not lift out of it (`btn-pill-flat`).
- **Pills are the things pressed to do something, and the options that look like
  them.** No sheen on: icon-only buttons, text links, tiles (the town and profile
  links on `/about`, `NearbyTowns`), removable filter chips, small segments of a
  switch ($ / %, Today / Tomorrow, a rehab line's tier), the FAQ's section index,
  the `/auth` Sign In / Sign Up tabs, form fields. A `<Button>` that opens a picker
  among inputs takes `variant="field"`, which is the old square outline, so it still
  reads as a field.

**An admin list is [AdminList](src/components/admin/AdminList.tsx), never a
`<table>` in an `AdminCard`.** The card is `overflow-hidden`, so on a phone a
table's right-hand columns were cut off, not scrolled — an application's status,
a tour's date, when a client was last active (Kevin, 2026-10-18). AdminList is a
grid on a wide screen and restacks each row on a phone, every cell carrying its
own label. A row with `to` is one real link, so it can hold no other link or
button. Applications, Showings and Client activity use it; Lockboxes, Properties
and CRM contacts still use the shadcn `Table`, which scrolls sideways instead.
Those views are query strings, which ScrollToTop deliberately ignores, so
[useViewScroll](src/hooks/useViewScroll.ts) takes a page back to the top when
its view changes — not on Back.

The navbar is `fixed` at `h-20`. Pages that clear it use `pt-20`; pages whose dark hero
deliberately runs *under* it use `pt-32`. `pt-16` is the old wrong value.

## Content rules

- **Do not bulk-generate blog posts.** The corpus previously carried 100
  machine-generated "daily" posts (one per calendar day Jan 11 – Apr 20 2026,
  built by rotating 25 topic templates and appending "· Note N"). At 58% of all
  blog URLs of five templated paragraphs each, that is precisely the pattern
  Google's scaled-content-abuse policy targets. They were retired on 2026-08-26.
  A small corpus of substantial posts outranks hundreds of thin ones.
- Every retired slug has a 301 to its nearest surviving post.
  [scripts/retired-blog-slugs.json](scripts/retired-blog-slugs.json) is the
  **source of truth**; run `node scripts/generate-blog-redirects.mjs` to apply
  it. **Never hand-edit the redirects in vercel.json** — the two would drift and
  retired URLs would start 404ing. Several live posts are redirect targets;
  deleting one strands the URLs pointing at it.
- **Never fabricate.** No invented market statistics, sale counts, dollar
  figures, awards, or credentials that aren't independently verifiable. Cite a
  source for any strong claim, and give the year for any statutory or tax figure.
  The relocation FAQ points at the MA DOR and CT OPM rate tables rather than
  restating percentages nobody can check.
- **`getRelatedPosts`** ([blogData.ts](src/data/blogData.ts)) ranks by shared
  distinctive words, with ties broken by a slug hash rather than recency.
  Recency is the tempting tiebreak and the wrong one: it sends every
  zero-overlap post to the same newest few, concentrating inbound links on a
  handful and orphaning the rest.
- **Never advise waiving a home inspection.** Since 2025-10-15, [760 CMR
  74.00](https://www.mass.gov/info-details/residential-home-inspections) (from the
  Affordable Homes Act, c. 150 of the Acts of 2024) bars a Massachusetts seller or
  listing agent from conditioning acceptance of an offer on an inspection waiver, or
  accepting an offer that requires one. Six posts recommended it as a competitive
  tactic until 2026-08-28; they were corrected and now point at
  `massachusetts-home-inspection-waiver-law`. A buyer may still decline to inspect
  once under agreement as their own uninfluenced decision — that is the only version
  that is still accurate. Waiving the *appraisal* or *financing* contingency is
  unaffected and is still discussed throughout.
- **Review / AggregateRating schema is intentionally not implemented.** Google
  disregards self-serving review markup on an organization's own page regardless
  of authenticity, and publishing unverifiable testimonials as machine-readable
  review claims carries manual-action risk plus FTC exposure (16 CFR Part 465).
  Verified Google Business Profile reviews are the correct vehicle.

## Gotchas

- **`main` moves by itself on the 3rd and the 25th of every month**, when the
  market-reports workflow commits that month's reports and the places workflow
  the month's restaurants (and on the 25th of January, April, July and October
  the roads workflow the quarter's roads). Fetch and rebase before pushing, and
  build the commit-on-no-branch recipe on top of `origin/main`, not on a local
  `main` that is a month behind.
- **Adding an npm dependency means rebuilding the dev container.**
  [docker-compose.yml](docker-compose.yml) mounts `- /app/node_modules` as an
  anonymous volume, which deliberately MASKS the host's `node_modules` so a macOS
  install cannot leak into the Linux container — and therefore installing on the
  host is invisible inside it. The symptom is Vite's
  `Failed to resolve import "<pkg>"` from a file that is plainly correct, with a
  `/app/...` path in the trace. `docker compose up --build` (the Dockerfile runs
  `npm install` at build time) or `docker compose exec app npm install`.
- **resend@3.1.0 takes `reply_to`, not `replyTo`.** That version posts the
  options to Resend's API unchanged, and the API knows only `reply_to`, so a
  `replyTo` is silently dropped and replies go to the From address
  (contact@kevinhoang.co). Deno's type check says so (`deno check`, with only
  `supabase/functions` mounted — the repo's package.json confuses it).
  `showing-schedule`, `rental-application-submitted` and
  `rental-application-invite` passed `replyTo` until 2026-10-28, so replies to
  the schedule went to contact@ and a reply to an application notice never
  reached the applicant.
- **The anon key writes to NO table, and a new table does not change that.**
  `20261028120000_tighten_access` revoked INSERT/UPDATE/DELETE/TRUNCATE from
  anon on every table in public and in postgres's default privileges, so RLS is
  no longer the only lock. A feature that truly needs a signed-out write must
  `GRANT` it on purpose — and almost always belongs in an edge function
  instead, as all three public forms are. Reads are still left to RLS.
- **`idx_sync_runs.error` is not public.** The table stays readable (MLS PIN
  requires the "last updated" date) through COLUMN grants that leave `error`
  out: its messages carried Kevin's MLS PIN user id. `select=*` with the anon
  key is now refused; select the columns by name.
- **The site sends `X-Frame-Options: DENY`** (vercel.json), so no page of it
  can be framed by another site — the admin pages included. The in-page
  previews are `srcDoc` frames, which the header does not touch; framing one
  of the site's own URLs would need SAMEORIGIN.
- **Profile pictures live in the `avatars` bucket, which no migration made
  until 2026-10-29** — so every upload on `/profile` failed.
  `20261030100000_avatars_bucket` makes it: public to READ (a picture is a plain
  `<img src>`), 2 MB, JPEG/PNG/WebP, and every write scoped to the caller's own
  `<user id>/` folder. Listing is that same scope, so nobody can page through
  other accounts' folders. The page uploads a 512px JPEG of the crop, drawn from
  the photo's own pixels with the dialog's zoom and rotation applied (the old
  canvas took on-screen crop coordinates as photo pixels, and ignored both). It
  is saved as `user_metadata.custom_avatar_url`, NOT `avatar_url`: Supabase
  rewrites `avatar_url` with the Google picture on every Google sign-in.
- **Leaked-password protection (HaveIBeenPwned) is a Pro-plan setting**; this
  project is on the free tier, so the dashboard has no switch for it.
- **The CRM was readable — and writable — with the public key until
  2026-10-28.** Contacts, their emails and phones, the contact-form messages,
  the open-house sign-ins and the nine `pm_*` property-management tables
  (`pm_users` has a `password_hash`, `pm_owners` a `tax_id`; they were from a
  property-management app Kevin stopped, and were dropped on 2026-10-29 by
  `20261030110000_drop_property_management`). Closed by
  `20261028100000_close_public_crm_reads`. Three things to keep true, because
  each was one of the holes:
  - **The live database had drifted from the migrations.** "Allow all
    operations on contact_<x>" TO anon, RLS off on `contact_sources` and every
    `pm_*` table, and the `pm_*` tables themselves — none of it is in any
    migration; it was made in the dashboard. So reading migrations says nothing
    about what is live: `SUPABASE_ACCESS_TOKEN= npx --no-install supabase db
    dump --linked --schema public` does, and a count with the anon key
    (`select=id`, `Range: 0-0`, `Prefer: count=exact`, no fields) is the check.
    `supabase/tests/04_crm_live_state.sql` is that dump's version of these
    tables, and `crm_privacy_before.sql` proves it reproduces the leak.
  - **A view runs as its owner and the owner skips RLS.** `contacts_view` and
    both message views are `security_invoker` now; without it they hand every
    row to anyone with SELECT on the view, whatever the tables' policies say.
    **A `CREATE OR REPLACE VIEW` of them must restate
    `WITH (security_invoker = true)`**, and the test asserts it.
  - **Nothing public may read or write these tables.** The three forms post
    to edge functions on the service-role key, and the two kiosks fetch their
    previous-address lists only once `isAdmin` is true. A new public feature
    that needs CRM data goes through an edge function, never a policy for anon.
- **A migration version must be UNIQUE, or `supabase db push` is permanently
  blocked.** Two files shared `20240320000000` until 2026-09-13. The remote
  history records one row per version, so the second file could never pair with
  one, showed as pending forever, and — its version sorting before the last
  applied migration — made every push demand `--include-all`. Renaming it to a
  free version and repairing it fixed it. `ls supabase/migrations | sed 's/_.*//'
  | sort | uniq -d` should print nothing.
- **`supabase db push` answering `unexpected login role status 401` means a
  stale token, not a missing password.** The CLI loads the repo's `.env`, and
  the `SUPABASE_ACCESS_TOKEN` there (expired as of 2026-10-06) overrides the
  CLI's own stored login for the `db` and `migration` commands. Prefix them with
  an empty value — `SUPABASE_ACCESS_TOKEN= npx supabase db push` — and the stored
  login is used instead. `functions deploy` and `gen types` need the same prefix
  once that variable is exported into the shell.
- **A migration applied by hand in the SQL editor still has to be recorded.**
  `supabase migration repair --status applied <version>` writes the history row
  without re-running the file; otherwise the CLI keeps offering to apply it and
  the same "inserted before the last migration" refusal comes back.

- `npm run build` runs `typecheck` first, and that is load-bearing: the old
  `vite build` skipped `tsc` entirely, which masked a real bug (the CRM contact
  CSV exported a blank "Sources" column because it read `contact.sources` after
  the field was renamed to `source`).
- **Conversion tracking is delegated, not per-anchor.**
  [Analytics.tsx](src/components/Analytics.tsx) listens on `document` for clicks
  on any `tel:`, `sms:` or `SITE.appointmentUrl` link — there are ~25 across 12
  files and no two share a className, so wrapping each would risk a styling
  regression per site and silently miss any added later. Event names and the
  referrer classifier live in [src/lib/analytics.ts](src/lib/analytics.ts);
  `traffic_source` must be registered as a GA4 custom dimension or it is
  collected but not reportable. See [ANALYTICS_SETUP.md](ANALYTICS_SETUP.md).
  **No tool can report the query behind an AI-assistant visit** — assistants send
  no query and often no referrer, so `ai_*` counts are a floor, not a measurement.
- **Every phone field formats through `formatPhoneInput()` in
  [phone.ts](src/lib/phone.ts), and none may set `maxLength`.** A pasted
  "+1 (203) 379-8682" came out as a different number until 2026-10-09, for two
  reasons that hid each other. The country code was kept as the first digit and
  the number cut to ten from the front (120-337-9868). And five fields carried
  `maxLength={12}`, which the browser applies to pasted text BEFORE `onChange`
  runs, so the formatter was handed "+1 (203) 379". `phoneDigits()` drops a
  leading 1 — no North American area code starts with one — and there were six
  private copies of the formatter, now one. `node scripts/phone-check.ts`
  covers the function; the `maxLength` half only shows in a real browser.
- **Both contact forms submit through
  [src/lib/submitContact.ts](src/lib/submitContact.ts).** There are two forms —
  `components/Contact.tsx` on the homepage and `pages/Contact.tsx` on /contact —
  and they had diverged badly: /contact's `onSubmit` was a `setTimeout` that
  showed the success toast and reset the fields **without sending anything**, so
  every message written on the page the navbar and footer link to was discarded
  while its sender was told it had been delivered. One transport now, so a fix to
  either reaches both. `generate_lead` fires only after a genuine success.
  It sends the page's path, so the email to Kevin says which form it was.
- **The contact email is [_shared/contactMessage.ts](supabase/functions/_shared/contactMessage.ts)**,
  in the valuation request's layout: the page it came from, the person's name,
  how to reach them, the message with its line breaks, and Reply / Call / Text
  pills. Tables and inline styles only: the old one was a `<style>` block, flexbox
  and emoji buttons, which Gmail drops (Kevin, 2026-11-06: "looks terrible").
  `reply_to` is the person on every form now, not only the Chinese one. The path
  is kept only if it is a plain path, because it becomes a link.
- **Analytics ship disabled.** [Analytics.tsx](src/components/Analytics.tsx) is
  driven by `SITE.ga4Id` / `SITE.gscVerification`; nothing is injected while they
  are empty. GA is configured `send_page_view: false` with a manual page_view on
  route change, because the app is client-routed after hydration.
- **Kevin, test copies and automated browsers send GA4 nothing, since
  2026-11-06.** Kevin looked at GA4 on 2026-11-05 and thought most of it was
  him; about half was. Three causes, three fixes:
  - **GA4's "page changes based on browser history events" is OFF in the
    property (Admin → Data streams → Enhanced measurement → Page views →
    advanced) and must stay off.** With it on, gtag sends its own page_view on
    every in-app navigation: every page was counted twice, and `/admin` (which
    `isInternalPath` suppresses in OUR page_view) still logged 118 views of
    /admin/applications in a month.
  - **The boot script decides before `gtag('config')`** (`gaBootScript` in
    [analytics.ts](src/lib/analytics.ts)): any host but kevinhoang.co, a
    `navigator.webdriver` browser, or a browser carrying `kh_not_counted` sets
    `window['ga-disable-<id>']`, Google's own opt-out, which stops every hit
    including the automatic ones. `localhost` had sent ~80 views a month, and
    every Playwright check of the live site was a "visitor".
  - **A browser that has ever signed in as admin is marked** (`kh_not_counted`
    in localStorage, by an effect in Analytics.tsx) and stays marked after
    sign-out. An in-app browser (Gmail, Instagram) has its own storage and is
    not reached.
  A Playwright check that wants to see a hit leave must override
  `navigator.webdriver` and route `**/g/collect**` to abort, so it proves the
  attempt without sending one. `accounts.google.com` and the Supabase host are
  listed as unwanted referrals in the tag settings, so a sign-in round trip no
  longer starts a "referral" visit.
- Images: every Unsplash URL must carry `?auto=format&fit=crop&w=<size>&q=<n>` —
  a bare `images.unsplash.com/photo-…` serves a multi-MB original, and the
  homepage hero (the LCP element) was exactly that. Below-the-fold `<img>` tags
  get `loading="lazy" decoding="async"`.
- **`src/integrations/supabase/types.ts` is generated — never hand-edit it.**
  Regenerate after any schema change:
  ```bash
  npx supabase login
  npx supabase gen types typescript --project-id zvipgykolpoxukyjgffx \
    > src/integrations/supabase/types.ts
  ```
  It described only 8 of the 29 tables and views until 2026-08-27, and the mock
  client in [client.ts](src/integrations/supabase/client.ts) was cast `as any`,
  which collapsed the exported `supabase` union to `any` — so **no Supabase call
  anywhere in the app was type-checked**. That cast is now
  `as unknown as SupabaseClient<Database>`; keep it that way. Letting either
  regress turns the whole data layer back into `any`, which is how the CRM CSV
  shipped a blank "Sources" column after `contact.sources` became `source`.
- **`/complete-profile`: the `profiles` table DOES exist.** This entry used to
  say it did not, and that was wrong — checked against the live project on
  2026-09-13, where `public.profiles` exists (empty) with exactly the columns
  [ProfileCompletion.tsx](src/components/ProfileCompletion.tsx) writes, and the
  regenerated `types.ts` now describes it. So the `untypedSupabase` escape hatch
  in that file is removable and the page may simply work; what has never been
  decided is whether a person belongs in `profiles` or in `contacts` with the
  `contact_*` tables, which is the data-model call. `Auth.tsx` navigates here
  after signup, so it is a live path either way.
- **`@supabase/supabase-js` is pinned to `~2.57.4`, and that ceiling is
  load-bearing.** From roughly 2.11x of `@supabase/realtime-js` onward the `ws`
  fallback was dropped in favour of a native `WebSocket`, which Node 20 does not
  have. Since `AuthProvider` sits in the root layout, `createClient()` runs
  during static generation, so a newer version fails the build outright with
  "Node.js 20 detected without native WebSocket support" — on the first page, not
  at runtime. Lifting the pin means moving the build to Node 22+ (here, in
  `docker-compose.yml`, and in Vercel's project settings) or passing an explicit
  `transport` to the client. 2.57.4 carries `@supabase/auth-js` 2.71.1, which is
  what clears CVE-2025-48370.
- **There are two `useAuth` implementations, and the login page uses the one
  you would not expect.** `src/contexts/AuthContext.tsx` owns the session,
  `isAdmin`, and the avatar, and every component reads it via
  `@/contexts/AuthContext`. But [Auth.tsx](src/pages/Auth.tsx) imports
  `../hooks/useAuth` instead — a standalone hook with its own `signIn`,
  `signUp`, `signInWithGoogle` and a duplicate copy of the OAuth
  `sessionStorage` dance. It is not dead code, so it survived the dead-code
  sweep. It is also not currently a bug: `Auth.tsx` destructures only the three
  action functions, never the hook's `user`/`loading`, which is fortunate
  because that local `user` state has no `onAuthStateChange` subscription and
  is write-only. The risk is drift — a fix to the redirect logic in one copy
  will not reach the other. Consolidating means moving `Auth.tsx` onto the
  context and reconciling the return shapes (`{data, error}` with errors caught
  vs. the raw Supabase result), which changes the login path and needs testing
  against a real project.
- **React Router is held at 6.x by `vite-react-ssg`**, whose peer range is
  `react-router-dom ^6.14.1` even at 0.9.2 — it has no React Router 7 support at
  all. Two advisories (CVE-2026-53666, CVE-2026-53669) are fixed only in 7.18.0
  and therefore cannot be resolved without replacing the SSG engine. Neither is
  reachable here: the open-redirect needs attacker-controlled input reaching
  `navigate()`, and the only dynamic target is `oauth_return_path`, built from
  `window.location.pathname` (always browser-normalised, always leading `/`) on a
  route that has no SPA rewrite and so 404s before React mounts. The
  `deserializeErrors()` injection needs attacker-influenced hydration data; ours
  is a build-time literal baked into each prerendered file.
