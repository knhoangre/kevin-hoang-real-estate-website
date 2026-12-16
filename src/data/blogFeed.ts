/**
 * The blog, as a list a server can read: /data/blog-posts.json.
 *
 * Written by the build (`ssgOptions.onFinished` in vite.config.ts) into dist/,
 * and read once a day by the `google-business-posts` edge function, which
 * shares one post a day to Kevin's Google Business Profile (Kevin, 2026-12-16).
 * An edge function cannot import the site's bundle, so it reads the live site,
 * the way `market-email` reads /data/market-latest.json.
 *
 * Only what a post on Google needs: no body. The order is the blog's own
 * (newest first, posts of one date in their written order), and the function
 * relies on it to break ties. `readFeed()` in
 * supabase/functions/_shared/googleBusinessPosts.ts is the other side of this
 * shape, and `node scripts/google-posts-check.ts` reads this list through it.
 */
import { blogPosts, toIsoDate } from './blogData.ts';

export interface BlogFeedPost {
  slug: string;
  title: string;
  excerpt: string;
  image: string;
  /** "2026-11-06", from the post's display date. */
  published: string;
}

export const blogFeed = (): { posts: BlogFeedPost[] } => ({
  posts: blogPosts.map((post) => ({
    slug: post.slug,
    title: post.title,
    excerpt: post.excerpt,
    image: post.image,
    published: toIsoDate(post.date) ?? '',
  })),
});
