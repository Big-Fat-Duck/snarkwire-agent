import type { ArticlePayload, ReferenceComment } from "../types.js";
import { fetchJson } from "./http.js";
import {
  buildFallbackQueries,
  clipText,
  normalizeRedditQuery,
  scoreTokenOverlap,
  tokenize,
  unique
} from "./utils.js";

interface PullPushResponse<T> {
  data: T[];
}

interface PullPushComment {
  body?: string;
  score?: number;
  subreddit?: string;
  permalink?: string;
  link_id?: string;
}

interface PullPushSubmission {
  id?: string;
  title?: string;
  subreddit?: string;
  permalink?: string;
  score?: number;
  num_comments?: number;
}

interface RankedPost {
  id: string;
  title: string;
  subreddit: string;
  permalink: string;
  score: number;
  numComments: number;
  query: string;
  rank: number;
  titleOverlap: number;
  queryOverlap: number;
}

function isUsableComment(body: string | undefined): body is string {
  if (!body) return false;
  if (body.startsWith("[removed]") || body.startsWith("[deleted]")) return false;
  return body.trim().length >= 40;
}

function scorePost(params: {
  articleTokens: string[];
  queryTokens: string[];
  title: string;
  score: number;
  numComments: number;
}): {
  rank: number;
  titleOverlap: number;
  queryOverlap: number;
} {
  const titleTokens = tokenize(params.title);
  const titleOverlap = scoreTokenOverlap(params.articleTokens, titleTokens);
  const queryOverlap = scoreTokenOverlap(params.queryTokens, titleTokens);
  const popularity =
    Math.log10(Math.max(params.score, 0) + 10) * 10 +
    Math.log10(Math.max(params.numComments, 0) + 10) * 6;

  return {
    rank: titleOverlap * 18 + queryOverlap * 24 + popularity,
    titleOverlap,
    queryOverlap
  };
}

function scoreComment(params: {
  queryTokens: string[];
  body: string;
  score: number;
}): number {
  const bodyTokens = tokenize(params.body);
  const queryOverlap = scoreTokenOverlap(params.queryTokens, bodyTokens);
  return queryOverlap * 4 + Math.log10(Math.max(params.score, 0) + 10) * 12;
}

async function searchPostsByQuery(
  article: ArticlePayload,
  queries: string[]
): Promise<RankedPost[]> {
  const articleTokens = tokenize(`${article.title} ${article.description}`);
  const found: RankedPost[] = [];

  for (const query of queries.slice(0, 6)) {
    try {
      const url =
        `https://api.pullpush.io/reddit/search/submission/?q=${encodeURIComponent(query)}` +
        `&size=10&sort=desc&sort_type=score`;
      const response = await fetchJson<PullPushResponse<PullPushSubmission>>(url);

      for (const post of response.data) {
        if (!post.id || !post.title || !post.subreddit || !post.permalink) {
          continue;
        }

        const metrics = scorePost({
          articleTokens,
          queryTokens: tokenize(query),
          title: post.title,
          score: post.score || 0,
          numComments: post.num_comments || 0
        });

        found.push({
          id: post.id,
          title: post.title,
          subreddit: post.subreddit,
          permalink: post.permalink,
          score: post.score || 0,
          numComments: post.num_comments || 0,
          query,
          rank: metrics.rank,
          titleOverlap: metrics.titleOverlap,
          queryOverlap: metrics.queryOverlap
        });
      }
    } catch {
      continue;
    }
  }

  const bestById = new Map<string, RankedPost>();
  for (const post of found) {
    const existing = bestById.get(post.id);
    if (!existing || post.rank > existing.rank) {
      bestById.set(post.id, post);
    }
  }

  return [...bestById.values()]
    .sort((left, right) => right.rank - left.rank || right.score - left.score || right.numComments - left.numComments)
    .slice(0, 5);
}

async function fetchTopCommentsForPosts(posts: RankedPost[]): Promise<ReferenceComment[]> {
  const references: ReferenceComment[] = [];

  for (const post of posts) {
    try {
      const url =
        `https://api.pullpush.io/reddit/search/comment/?link_id=${post.id}` +
        `&size=12&sort=desc&sort_type=score`;
      const response = await fetchJson<PullPushResponse<PullPushComment>>(url);
      const topComments = response.data
        .filter((item) => isUsableComment(item.body))
        .sort(
          (left, right) =>
            scoreComment({
              queryTokens: tokenize(post.query),
              body: right.body || "",
              score: right.score || 0
            }) -
              scoreComment({
                queryTokens: tokenize(post.query),
                body: left.body || "",
                score: left.score || 0
              }) ||
            (right.score || 0) - (left.score || 0)
        )
        .slice(0, 3);

      for (const comment of topComments) {
        references.push({
          subreddit: post.subreddit,
          postTitle: post.title,
          body: clipText(comment.body || "", 600),
          score: comment.score || 0,
          replies: 0,
          permalink: comment.permalink
            ? `https://www.reddit.com${comment.permalink}`
            : `https://www.reddit.com${post.permalink}`,
          reason:
            `Top comment pulled from a Reddit post surfaced by the search angle "${post.query}". ` +
            `Post title overlap ${post.titleOverlap}, query overlap ${post.queryOverlap}, ` +
            `post score ${post.score}, comments ${post.numComments}.`
        });
      }
    } catch {
      continue;
    }
  }

  const deduped = new Map<string, ReferenceComment>();
  for (const reference of references) {
    const key = `${reference.subreddit}:${reference.postTitle}:${reference.body}`;
    const existing = deduped.get(key);
    if (!existing || reference.score > existing.score) {
      deduped.set(key, reference);
    }
  }

  return [...deduped.values()]
    .sort((left, right) => right.score - left.score || right.replies - left.replies)
    .slice(0, 8);
}

export async function fetchRedditReferences(params: {
  article: ArticlePayload;
  queries: string[];
  searchLimit: number;
  commentsPerPost: number;
}): Promise<ReferenceComment[]> {
  const queries = unique([
    ...params.queries.map((item) => normalizeRedditQuery(item)).filter(Boolean),
    ...buildFallbackQueries(params.article.title, params.article.description)
  ]).slice(0, 8);

  const posts = await searchPostsByQuery(params.article, queries);
  if (!posts.length) {
    return [];
  }

  return fetchTopCommentsForPosts(posts);
}
