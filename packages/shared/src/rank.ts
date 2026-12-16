import type { RawPost } from './schemas.js';

/** Raw engagement per platform (see docs/ARCHITECTURE.md section 9). */
export function engagement(post: RawPost): number {
  const m = post.metrics;
  switch (post.platform) {
    case 'x':
      return (m.likes ?? 0) + 2 * (m.reposts ?? 0) + (m.replies ?? 0);
    case 'reddit':
    case 'hn':
      return (m.score ?? 0) + 0.5 * (m.replies ?? 0);
    case 'github':
      return m.score ?? 0;
  }
}

export function ageHours(createdAt: string, now: Date): number {
  return Math.max(0, (now.getTime() - new Date(createdAt).getTime()) / 3_600_000);
}

/**
 * 1 / (age + 2)^1.5, scaled by 2^1.5 so a brand-new post is exactly 1.
 * Scaling does not change ordering; it keeps scores in 0..1.
 */
export function recencyDecay(ageH: number): number {
  return Math.pow(2 / (ageH + 2), 1.5);
}

export interface RankedPost {
  post: RawPost;
  score: number;
  engagement: number;
  ageHours: number;
}

/**
 * Score = normalizedEngagement * recencyDecay * sourceWeight.
 * Engagement is log-scaled and normalized by the platform's max in this batch,
 * so X and Reddit numbers are comparable. Returned sorted by score, descending.
 */
export function rankPosts(
  posts: RawPost[],
  now: Date,
  weightFor: (post: RawPost) => number = () => 1,
): RankedPost[] {
  const logs = posts.map((p) => Math.log10(1 + engagement(p)));
  const maxByPlatform = new Map<string, number>();
  posts.forEach((p, i) => {
    maxByPlatform.set(p.platform, Math.max(maxByPlatform.get(p.platform) ?? 0, logs[i] ?? 0));
  });

  return posts
    .map((post, i) => {
      const max = maxByPlatform.get(post.platform) ?? 0;
      const norm = max > 0 ? (logs[i] ?? 0) / max : 0;
      const age = ageHours(post.createdAt, now);
      return {
        post,
        engagement: engagement(post),
        ageHours: age,
        score: norm * recencyDecay(age) * weightFor(post),
      };
    })
    .sort((a, b) => b.score - a.score);
}
