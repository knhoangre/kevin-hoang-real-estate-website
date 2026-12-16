import type { RouteRecord } from 'vite-react-ssg';
import App from './App';
import PrivatePage from './components/PrivatePage';
import RouteError from './components/RouteError';
import type { MarketIndex, MarketIndexTown, MarketReport } from './lib/market';
import type { ZhTownGuideData } from './pages/zh/ZhTownGuide';
import marketIndexJson from './data/market/index.json';

/**
 * Route table for vite-react-ssg.
 *
 * This replaced a JSX <Routes> tree, which the static generator cannot walk.
 * Every route is code-split: `lazy` maps our default exports onto react-router's
 * expected `Component` named export, and `entry` points at the source file so
 * the generator can resolve that route's CSS and avoid a flash of unstyled
 * content before hydration.
 *
 * IMPORTANT: adding a route here is only half the job. It must also be added to
 * scripts/routes.mjs, or it will be missing from the sitemap — and because
 * Vercel checks the filesystem before applying rewrites, a route with no
 * prerendered file 404s on hard refresh even though in-app navigation works.
 */
const page = (
  path: string,
  importer: () => Promise<{ default: React.ComponentType }>,
  entry: string
): RouteRecord => ({
  path,
  lazy: async () => ({ Component: (await importer()).default }),
  entry,
});

/** Same as `page`, but wraps the component so the route carries `noindex`. */
const privatePage = (
  path: string,
  title: string,
  importer: () => Promise<{ default: React.ComponentType }>,
  entry: string
): RouteRecord => ({
  path,
  lazy: async () => {
    const Component = (await importer()).default;
    return {
      Component: () => (
        <PrivatePage title={title}>
          <Component />
        </PrivatePage>
      ),
    };
  },
  entry,
});

/**
 * The market reports: one route per town page and one per monthly post, read
 * from the index scripts/sync-market.ts writes.
 *
 * Each report is its own lazily loaded module, and each route loads only its
 * own — sixteen towns times a growing number of months would otherwise ride in
 * one chunk to every market page. That is also why these are explicit records
 * and not one `market/:slug/:month` route with a loader: vite-react-ssg ships
 * every page's loader data in ONE manifest file.
 *
 * The page is handed its report as a prop, so its first render is the whole
 * page, on the server and in the hydrating browser alike.
 */
const marketIndex = marketIndexJson as MarketIndex;
const marketReports = import.meta.glob<{ default: MarketReport }>('./data/market/*/*.json');

const marketPage = (
  path: string,
  entry: MarketIndexTown,
  month: string,
  importer: () => Promise<{ default: React.ComponentType<{ report: MarketReport; entry: MarketIndexTown }> }>,
  source: string
): RouteRecord => ({
  path,
  lazy: async () => {
    const [{ default: Page }, { default: report }] = await Promise.all([
      importer(),
      marketReports[`./data/market/${entry.slug}/${month}.json`](),
    ]);
    return { Component: () => <Page report={report} entry={entry} /> };
  },
  entry: source,
});

const marketRoutes: RouteRecord[] = marketIndex.towns.flatMap((entry) => [
  marketPage(`market/${entry.slug}`, entry, entry.latest, () => import('./pages/MarketTown'), 'src/pages/MarketTown.tsx'),
  ...entry.posts.map((p) =>
    marketPage(`market/${entry.slug}/${p.month}`, entry, p.month, () => import('./pages/MarketMonth'), 'src/pages/MarketMonth.tsx')
  ),
]);

/**
 * The Chinese town guides: one route per town, for the market pages' reason. Each
 * loads only its own text, and its guide is a prop, so its first render is the
 * whole page. Their English pairs are /neighborhoods/<slug>.
 */
const zhTownGuides = import.meta.glob<{ default: ZhTownGuideData }>('./data/zh/towns/*.ts');

const zhTownRoutes: RouteRecord[] = Object.keys(zhTownGuides).map((file) => {
  const slug = file.replace('./data/zh/towns/', '').replace('.ts', '');
  return {
    path: `zh/quyu/${slug}`,
    lazy: async () => {
      const [{ default: Page }, { default: guide }] = await Promise.all([
        import('./pages/zh/ZhTownGuide'),
        zhTownGuides[file](),
      ]);
      return { Component: () => <Page guide={guide} /> };
    },
    entry: 'src/pages/zh/ZhTownGuide.tsx',
  };
});

export const routes: RouteRecord[] = [
  {
    path: '/',
    element: <App />,
    // A page whose script will not load — a tab left open across a deploy —
    // reloads itself once here instead of ending on the router's developer
    // screen. See RouteError.
    errorElement: <RouteError />,
    entry: 'src/App.tsx',
    children: [
      // Loaded lazily like every sibling. Rendering the index eagerly while its
      // siblings resolve lazily makes the homepage hydrate against a tree React
      // has not finished resolving.
      {
        index: true,
        lazy: async () => ({ Component: (await import('./pages/Index')).default }),
        entry: 'src/pages/Index.tsx',
      },

      // --- Commercial landing pages -------------------------------------
      // Each owns ONE axis and none may reuse another's <h1>/<h2> strings.
      // Convergent pages compete for the same query and neither ranks.
      //   /needham-real-estate-agent    intent  — "who do I hire"
      //   /home-valuation               seller intent
      //   /vietnamese-speaking-...      language
      //   /relocation                   origin market (CT -> MA)
      // The town guides under /neighborhoods stay purely informational.
      page(
        'needham-real-estate-agent',
        () => import('./pages/NeedhamAgent'),
        'src/pages/NeedhamAgent.tsx'
      ),
      page('home-valuation', () => import('./pages/HomeValuation'), 'src/pages/HomeValuation.tsx'),
      page(
        'vietnamese-speaking-real-estate-agent',
        () => import('./pages/VietnameseAgent'),
        'src/pages/VietnameseAgent.tsx'
      ),
      page(
        'chinese-speaking-real-estate-agent',
        () => import('./pages/ChineseAgent'),
        'src/pages/ChineseAgent.tsx'
      ),
      page('relocation', () => import('./pages/Relocation'), 'src/pages/Relocation.tsx'),
      // Maggie Li, the person, as /about is Kevin; the page above is the language.
      page('maggie-li', () => import('./pages/MaggieLi'), 'src/pages/MaggieLi.tsx'),

      // --- The person ----------------------------------------------------
      // Owns the PERSON axis, distinct from the four service pages above.
      // #kevin is referenced as author on every post and as the agent's
      // employee; this is the page that describes him.
      page('about', () => import('./pages/About'), 'src/pages/About.tsx'),

      // --- Guides and evergreen content ---------------------------------
      page('buyer', () => import('./pages/Buyer'), 'src/pages/Buyer.tsx'),
      page('seller', () => import('./pages/Seller'), 'src/pages/Seller.tsx'),
      page(
        'first-time-buyers',
        () => import('./pages/FirstTimeBuyers'),
        'src/pages/FirstTimeBuyers.tsx'
      ),
      page('faq', () => import('./pages/FAQPage'), 'src/pages/FAQPage.tsx'),
      page('calculator', () => import('./pages/Calculator'), 'src/pages/Calculator.tsx'),
      page('testimonials', () => import('./pages/Testimonials'), 'src/pages/Testimonials.tsx'),
      page('properties', () => import('./pages/PropertiesList'), 'src/pages/PropertiesList.tsx'),
      {
        // One page per closing, expanded from the committed snapshot. These
        // were `#listing-<slug>` fragments on /properties until now, which
        // nothing could rank, cite or link to as a subject of its own — and
        // they are the only first-party evidence on the site.
        path: 'properties/:slug',
        lazy: async () => ({ Component: (await import('./pages/PropertyDetail')).default }),
        entry: 'src/pages/PropertyDetail.tsx',
        getStaticPaths: async () => {
          const { soldListings } = await import('./data/soldListings');
          return soldListings.map((l) => `/properties/${l.slug}`);
        },
      },
      page('contact', () => import('./pages/Contact'), 'src/pages/Contact.tsx'),

      // --- Town guides ---------------------------------------------------
      page('neighborhoods', () => import('./pages/Neighborhoods'), 'src/pages/Neighborhoods.tsx'),
      {
        path: 'neighborhoods/:slug',
        lazy: async () => ({ Component: (await import('./pages/NeighborhoodDetail')).default }),
        entry: 'src/pages/NeighborhoodDetail.tsx',
        // Expands the dynamic segment into one prerendered page per town.
        getStaticPaths: async () => {
          const { neighborhoods } = await import('./data/neighborhoodData');
          return neighborhoods.map((n) => `/neighborhoods/${n.slug}`);
        },
      },

      // --- Market reports --------------------------------------------------
      // What homes sell for, town by town, month by month. See marketRoutes.
      page('market', () => import('./pages/Market'), 'src/pages/Market.tsx'),
      ...marketRoutes,

      // --- Blog ----------------------------------------------------------
      page('blog', () => import('./pages/Blog'), 'src/pages/Blog.tsx'),
      {
        path: 'blog/:slug',
        lazy: async () => ({ Component: (await import('./pages/BlogPost')).default }),
        entry: 'src/pages/BlogPost.tsx',
        getStaticPaths: async () => {
          const { blogPosts } = await import('./data/blogData');
          return blogPosts.map((p) => `/blog/${p.slug}`);
        },
      },

      // --- Vietnamese ------------------------------------------------------
      // Real prerendered routes, NOT the language toggle. The toggle swaps copy
      // after hydration, so no Vietnamese text existed in any prerendered
      // document and no crawler had ever seen a word of it. These are paired
      // with their English counterparts by src/lib/viRoutes.ts, which feeds the
      // reciprocal hreflang on both sides.
      page('vi', () => import('./pages/vi/ViHome'), 'src/pages/vi/ViHome.tsx'),
      page('vi/mua-nha', () => import('./pages/vi/ViBuy'), 'src/pages/vi/ViBuy.tsx'),
      page('vi/ban-nha', () => import('./pages/vi/ViSell'), 'src/pages/vi/ViSell.tsx'),
      page(
        'vi/dinh-gia-nha',
        () => import('./pages/vi/ViValuation'),
        'src/pages/vi/ViValuation.tsx'
      ),
      page(
        'vi/cau-hoi-thuong-gap',
        () => import('./pages/vi/ViFaq'),
        'src/pages/vi/ViFaq.tsx'
      ),
      page('vi/khu-vuc', () => import('./pages/vi/ViAreas'), 'src/pages/vi/ViAreas.tsx'),
      page('vi/gioi-thieu', () => import('./pages/vi/ViAbout'), 'src/pages/vi/ViAbout.tsx'),
      page(
        'vi/chuyen-den-massachusetts',
        () => import('./pages/vi/ViRelocation'),
        'src/pages/vi/ViRelocation.tsx'
      ),
      page(
        'vi/danh-gia',
        () => import('./pages/vi/ViTestimonials'),
        'src/pages/vi/ViTestimonials.tsx'
      ),
      page(
        'vi/cong-cu-tinh-toan',
        () => import('./pages/vi/ViCalculator'),
        'src/pages/vi/ViCalculator.tsx'
      ),
      page('vi/lien-he', () => import('./pages/vi/ViContact'), 'src/pages/vi/ViContact.tsx'),
      page('vi/bai-viet', () => import('./pages/vi/ViBlog'), 'src/pages/vi/ViBlog.tsx'),
      page(
        'vi/dich-vu-tieng-viet',
        () => import('./pages/vi/ViServices'),
        'src/pages/vi/ViServices.tsx'
      ),
      page('vi/mua-nha-lan-dau', () => import('./pages/vi/ViFirstTime'), 'src/pages/vi/ViFirstTime.tsx'),
      page('vi/thi-truong', () => import('./pages/vi/ViMarket'), 'src/pages/vi/ViMarket.tsx'),
      page('vi/dich-vu-tieng-trung', () => import('./pages/vi/ViChinese'), 'src/pages/vi/ViChinese.tsx'),
      page('vi/maggie-li', () => import('./pages/vi/ViMaggie'), 'src/pages/vi/ViMaggie.tsx'),

      // --- Chinese ---------------------------------------------------------
      // The same arrangement, for readers of Chinese, paired by src/lib/zhRoutes.ts.
      // Kevin does not speak Chinese: every button on these reaches Maggie Li.
      page('zh', () => import('./pages/zh/ZhHome'), 'src/pages/zh/ZhHome.tsx'),
      page('zh/maggie-li', () => import('./pages/zh/ZhMaggie'), 'src/pages/zh/ZhMaggie.tsx'),
      page('zh/zhongwen-fuwu', () => import('./pages/zh/ZhServices'), 'src/pages/zh/ZhServices.tsx'),
      page('zh/goufang', () => import('./pages/zh/ZhBuy'), 'src/pages/zh/ZhBuy.tsx'),
      page('zh/shoufang', () => import('./pages/zh/ZhSell'), 'src/pages/zh/ZhSell.tsx'),
      page('zh/shouci-goufang', () => import('./pages/zh/ZhFirstTime'), 'src/pages/zh/ZhFirstTime.tsx'),
      page('zh/gujia', () => import('./pages/zh/ZhValuation'), 'src/pages/zh/ZhValuation.tsx'),
      page('zh/changjian-wenti', () => import('./pages/zh/ZhFaq'), 'src/pages/zh/ZhFaq.tsx'),
      page('zh/guanyu', () => import('./pages/zh/ZhAbout'), 'src/pages/zh/ZhAbout.tsx'),
      page('zh/banjia-mazhou', () => import('./pages/zh/ZhRelocation'), 'src/pages/zh/ZhRelocation.tsx'),
      page('zh/pingjia', () => import('./pages/zh/ZhTestimonials'), 'src/pages/zh/ZhTestimonials.tsx'),
      page('zh/jisuanqi', () => import('./pages/zh/ZhCalculator'), 'src/pages/zh/ZhCalculator.tsx'),
      page('zh/lianxi', () => import('./pages/zh/ZhContact'), 'src/pages/zh/ZhContact.tsx'),
      page('zh/wenzhang', () => import('./pages/zh/ZhBlog'), 'src/pages/zh/ZhBlog.tsx'),
      page('zh/quyu', () => import('./pages/zh/ZhAreas'), 'src/pages/zh/ZhAreas.tsx'),
      page('zh/shichang', () => import('./pages/zh/ZhMarket'), 'src/pages/zh/ZhMarket.tsx'),
      page('zh/yuenanyu-fuwu', () => import('./pages/zh/ZhVietnamese'), 'src/pages/zh/ZhVietnamese.tsx'),
      ...zhTownRoutes,

      // --- IDX search ------------------------------------------------------
      // NOT prerendered with content and NOT indexed. These are the only routes
      // on the site serving syndicated MLS data rather than first-party
      // content: MLS PIN's rules require an IDX display be non-indexable, and
      // the SEO case agrees — it is the same data thousands of other agent
      // sites publish. /search/:listing additionally needs the one
      // narrowly-scoped rewrite in vercel.json, because an MLS number cannot be
      // prerendered.
      page('search', () => import('./pages/Search'), 'src/pages/Search.tsx'),
      {
        // The segment is "<address words>-<MLS number>", or the number alone
        // for a link sent before the address was added. src/lib/listingUrl.ts.
        path: 'search/:listing',
        lazy: async () => ({ Component: (await import('./pages/SearchListing')).default }),
        entry: 'src/pages/SearchListing.tsx',
        // ONE path, and it is not a listing. There are 22,000 active listings
        // and the set changes hourly, so none of them is prerendered — but the
        // page's LOADING state is, as /search/listing, and that document is
        // what the rewrite in vercel.json serves for every listing URL. The
        // browser hydrates it as the same component in the same state, then
        // fetches the listing.
        //
        // The rewrite used to serve /search's own document here. That is a
        // different page: hydration failed on every listing opened (React #418
        // and #423), the HTML was thrown away, and the search page flashed up
        // before the home.
        //
        // vercel.json takes no `comment` keys — Vercel validates it against a
        // schema that rejects unknown properties — so the reasoning lives in
        // CLAUDE.md under "Routing / 404 model".
        getStaticPaths: () => ['/search/listing'],
      },

      // --- Legal ----------------------------------------------------------
      page('privacy-policy', () => import('./pages/PrivacyPolicy'), 'src/pages/PrivacyPolicy.tsx'),
      page(
        'terms-of-service',
        () => import('./pages/TermsOfService'),
        'src/pages/TermsOfService.tsx'
      ),
      page('disclaimer', () => import('./pages/Disclaimer'), 'src/pages/Disclaimer.tsx'),

      // --- Private / gated -------------------------------------------------
      // Prerendered but noindex. See the header comment in PrivatePage.tsx for
      // why these are not simply excluded from the prerender set.
      privatePage('auth', 'Sign In', () => import('./pages/Auth'), 'src/pages/Auth.tsx'),
      privatePage(
        'auth/callback',
        'Signing In',
        () => import('./pages/AuthCallback'),
        'src/pages/AuthCallback.tsx'
      ),
      privatePage('profile', 'Your Profile', () => import('./pages/Profile'), 'src/pages/Profile.tsx'),
      privatePage(
        'complete-profile',
        'Complete Your Profile',
        () => import('./components/ProfileCompletion'),
        'src/components/ProfileCompletion.tsx'
      ),
      privatePage('open-house', 'Open House Sign In', () => import('./pages/OpenHouse'), 'src/pages/OpenHouse.tsx'),
      privatePage('events', 'Event Sign In', () => import('./pages/Events'), 'src/pages/Events.tsx'),
      // --- Rental applications ---------------------------------------------
      // /apply/:token cannot be prerendered — tokens are created at runtime —
      // so it has no getStaticPaths and depends on the second scoped rewrite in
      // vercel.json. The /apply shell is what that rewrite serves, and it is
      // the same component with the same first render, which is why hydrating
      // it for a token works. Both are noindex: an application form must never
      // be indexed.
      privatePage('apply', 'Rental Application', () => import('./pages/RentalApply'), 'src/pages/RentalApply.tsx'),
      {
        path: 'apply/:token',
        lazy: async () => {
          const Component = (await import('./pages/RentalApply')).default;
          return {
            Component: () => (
              <PrivatePage title="Rental Application">
                <Component />
              </PrivatePage>
            ),
          };
        },
        entry: 'src/pages/RentalApply.tsx',
      },
      // The applicant's own applications. The detail view is `?id=` on this
      // route rather than /rentals/:id, so it needs no rewrite of its own.
      privatePage('rentals', 'Your Rentals', () => import('./pages/Rentals'), 'src/pages/Rentals.tsx'),
      // A signed-in visitor's saved homes and recommendations. Prerendered as a
      // shell and noindex: it is one person's own list, and the listings on it
      // are IDX content.
      privatePage('saved', 'Your Saved Homes', () => import('./pages/Saved'), 'src/pages/Saved.tsx'),
      // Homes for sale run as investments, for signed-in accounts. One home is
      // `?mls=` on this route rather than /investments/:mls, so it needs no
      // rewrite of its own. Prerendered as a shell and noindex, like /saved.
      privatePage('investments', 'Investment Analysis', () => import('./pages/Investments'), 'src/pages/Investments.tsx'),
      // Where the links in the monthly market email land. noindex: each URL is one
      // subscriber's token.
      privatePage('market-email', 'Market Report Email', () => import('./pages/MarketEmail'), 'src/pages/MarketEmail.tsx'),
      // The homes Kevin sent a client, with a map: /picks?k=<key>, made by Send
      // listings. A query parameter rather than /picks/<key>, so no rewrite.
      privatePage('picks', 'Homes picked for you', () => import('./pages/ListingPicks'), 'src/pages/ListingPicks.tsx'),

      privatePage('admin', 'Admin', () => import('./pages/AdminHome'), 'src/pages/AdminHome.tsx'),
      privatePage('admin/follow-up', 'Follow Up', () => import('./pages/FollowUp'), 'src/pages/FollowUp.tsx'),
      privatePage(
        'admin/follow-up/open-house',
        'Follow Up — Open House',
        () => import('./pages/FollowUp'),
        'src/pages/FollowUp.tsx'
      ),
      privatePage(
        'admin/follow-up/events',
        'Follow Up — Events',
        () => import('./pages/FollowUp'),
        'src/pages/FollowUp.tsx'
      ),
      privatePage(
        'admin/follow-up/messages',
        'Follow Up — Messages',
        () => import('./pages/FollowUp'),
        'src/pages/FollowUp.tsx'
      ),
      privatePage(
        'admin/properties',
        'Manage Properties',
        () => import('./pages/Properties'),
        'src/pages/Properties.tsx'
      ),
      privatePage(
        'admin/applications',
        'Rental Applications',
        () => import('./pages/AdminApplications'),
        'src/pages/AdminApplications.tsx'
      ),
      privatePage(
        'admin/showings',
        'Showings',
        () => import('./pages/AdminShowings'),
        'src/pages/AdminShowings.tsx'
      ),
      privatePage(
        'admin/send-listings',
        'Send Listings',
        () => import('./pages/AdminSendListings'),
        'src/pages/AdminSendListings.tsx'
      ),
      privatePage(
        'admin/activity',
        'Client Activity',
        () => import('./pages/AdminActivity'),
        'src/pages/AdminActivity.tsx'
      ),
      privatePage(
        'admin/visitors',
        'Website Visitors',
        () => import('./pages/AdminVisitors'),
        'src/pages/AdminVisitors.tsx'
      ),
      privatePage(
        'admin/google-posts',
        'Google Business Posts',
        () => import('./pages/AdminGooglePosts'),
        'src/pages/AdminGooglePosts.tsx'
      ),
      privatePage(
        'admin/lockboxes',
        'Lockboxes',
        () => import('./pages/Lockboxes'),
        'src/pages/Lockboxes.tsx'
      ),
      // Booklets and the expense and upgrade sheets. An open document is
      // `?doc=<id>` on this route, so it needs no rewrite of its own.
      privatePage(
        'admin/marketing',
        'Marketing',
        () => import('./pages/AdminMarketing'),
        'src/pages/AdminMarketing.tsx'
      ),
      // Any town's market report, built live — the public ones cover sixteen
      // towns and change monthly. `?town=` on this route, so no rewrite.
      privatePage('admin/market', 'Market Reports', () => import('./pages/AdminMarket'), 'src/pages/AdminMarket.tsx'),
      // Kevin's own renovation and building prices, which every investment
      // analysis on /investments starts from.
      privatePage('admin/costs', 'Renovation Prices', () => import('./pages/AdminCosts'), 'src/pages/AdminCosts.tsx'),
      privatePage('crm', 'CRM', () => import('./pages/CRMDashboard'), 'src/pages/CRMDashboard.tsx'),
      privatePage('crm/contacts', 'CRM Contacts', () => import('./pages/CRMContacts'), 'src/pages/CRMContacts.tsx'),
      privatePage('crm/deals', 'CRM Deals', () => import('./pages/CRMDeals'), 'src/pages/CRMDeals.tsx'),

      // Handles in-app navigation to a bad link. True unknown URLs never reach
      // React at all — Vercel serves public/404.html with a real HTTP 404.
      {
        path: '*',
        lazy: async () => ({ Component: (await import('./pages/NotFound')).default }),
        entry: 'src/pages/NotFound.tsx',
      },
    ],
  },
];
