import type { ArticlePayload, ReferenceComment } from "../types.js";
import { fetchJson } from "./http.js";
import { buildFallbackQueries, clipText, scoreTokenOverlap, tokenize, unique } from "./utils.js";

interface RedditListing<T> {
  data: {
    children: Array<{ data: T }>;
  };
}

interface RedditPostData {
  id: string;
  title: string;
  subreddit: string;
  permalink: string;
}

interface RedditCommentData {
  body?: string;
  score?: number;
  replies?: RedditListing<RedditCommentData> | string;
  permalink?: string;
}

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
}

function flattenComments(children: Array<{ data: RedditCommentData }>, bag: RedditCommentData[] = []): RedditCommentData[] {
  for (const child of children) {
    bag.push(child.data);
    if (child.data.replies && typeof child.data.replies !== "string") {
      flattenComments(child.data.replies.data.children, bag);
    }
  }
  return bag;
}

function scoreReference(params: {
  articleTokens: string[];
  queryTokens: string[];
  comment: RedditCommentData;
}): number {
  const body = params.comment.body || "";
  const bodyTokens = tokenize(body);
  const overlap = scoreTokenOverlap(params.articleTokens, bodyTokens);
  const queryOverlap = scoreTokenOverlap(params.queryTokens, bodyTokens);
  const score = params.comment.score || 0;
  const replies =
    params.comment.replies && typeof params.comment.replies !== "string"
      ? params.comment.replies.data.children.length
      : 0;

  return score + replies * 3 + overlap * 12 + queryOverlap * 8;
}

export async function fetchRedditReferences(params: {
  article: ArticlePayload;
  queries: string[];
  searchLimit: number;
  commentsPerPost: number;
}): Promise<ReferenceComment[]> {
  const articleTokens = tokenize(`${params.article.title} ${params.article.description} ${params.article.contentText}`);
  const fallbackQueries = buildFallbackQueries(params.article.title, params.article.description);
  const queries = unique([...params.queries, ...fallbackQueries]).slice(0, 4);
  const results: ReferenceComment[] = [];

  for (const query of queries) {
    try {
      const searchUrl =
        `https://www.reddit.com/search.json?q=${encodeURIComponent(query)}` +
        `&sort=relevance&t=year&limit=${params.searchLimit}`;

      const search = await fetchJson<RedditListing<RedditPostData>>(searchUrl);
      const posts = search.data.children.map((item) => item.data);

      for (const post of posts) {
        try {
          const commentsUrl = `https://www.reddit.com${post.permalink}.json?limit=${params.commentsPerPost}&sort=top`;
          const listing = await fetchJson<[unknown, RedditListing<RedditCommentData>]>(commentsUrl);
          const comments = flattenComments(listing[1].data.children)
            .filter((comment) => comment.body && !comment.body.startsWith("[removed]") && !comment.body.startsWith("[deleted]"))
            .sort((left, right) => {
              const leftScore = scoreReference({
                articleTokens,
                queryTokens: tokenize(query),
                comment: left
              });
              const rightScore = scoreReference({
                articleTokens,
                queryTokens: tokenize(query),
                comment: right
              });
              return rightScore - leftScore;
            })
            .slice(0, 3);

          for (const comment of comments) {
            const replies =
              comment.replies && typeof comment.replies !== "string"
                ? comment.replies.data.children.length
                : 0;

            results.push({
              subreddit: post.subreddit,
              postTitle: post.title,
              body: clipText(comment.body || "", 600),
              score: comment.score || 0,
              replies,
              permalink: comment.permalink
                ? `https://www.reddit.com${comment.permalink}`
                : `https://www.reddit.com${post.permalink}`,
              reason: `Matched Reddit search angle: "${query}".`
            });
          }
        } catch {
          continue;
        }
      }
    } catch {
      continue;
    }
  }

  const deduped = new Map<string, ReferenceComment>();
  for (const item of results) {
    const key = `${item.subreddit}:${item.body}`;
    const existing = deduped.get(key);
    if (!existing || item.score > existing.score) {
      deduped.set(key, item);
    }
  }

  const topResults = [...deduped.values()].sort((left, right) => right.score - left.score).slice(0, 8);
  if (topResults.length) {
    return topResults;
  }

  return fetchPullPushReferences(params.article, queries);
}

async function fetchPullPushReferences(article: ArticlePayload, queries: string[]): Promise<ReferenceComment[]> {
  const articleTokens = tokenize(`${article.title} ${article.description} ${article.contentText}`);
  const rawComments: PullPushComment[] = [];

  for (const query of queries.slice(0, 4)) {
    try {
      const url =
        `https://api.pullpush.io/reddit/search/comment/?q=${encodeURIComponent(query)}` +
        `&size=8&sort=desc&sort_type=score`;
      const response = await fetchJson<PullPushResponse<PullPushComment>>(url);
      rawComments.push(...response.data);
    } catch {
      continue;
    }
  }

  const submissionIds = unique(
    rawComments
      .map((comment) => comment.link_id?.replace(/^t3_/, ""))
      .filter((value): value is string => Boolean(value))
      .slice(0, 20)
  );

  const titleMap = new Map<string, string>();

  if (submissionIds.length) {
    try {
      const submissions = await fetchJson<PullPushResponse<PullPushSubmission>>(
        `https://api.pullpush.io/reddit/search/submission/?ids=${submissionIds.join(",")}`
      );
      for (const item of submissions.data) {
        if (item.id && item.title) {
          titleMap.set(item.id, item.title);
        }
      }
    } catch {
      // Ignore and fall back to generic titles.
    }
  }

  const references = rawComments
    .filter((comment) => comment.body && !comment.body.startsWith("[removed]") && !comment.body.startsWith("[deleted]"))
    .map((comment) => {
      const linkId = comment.link_id?.replace(/^t3_/, "") || "";
      const queryTokens = tokenize(queries.join(" "));
      const overlap = scoreTokenOverlap(articleTokens, tokenize(comment.body || ""));

      return {
        subreddit: comment.subreddit || "unknown",
        postTitle: titleMap.get(linkId) || "Reddit thread",
        body: clipText(comment.body || "", 600),
        score: comment.score || 0,
        replies: 0,
        permalink: comment.permalink
          ? `https://www.reddit.com${comment.permalink}`
          : "https://www.reddit.com",
        reason: `Matched PullPush Reddit archive with overlap ${overlap} for "${queries[0]}".`
      } satisfies ReferenceComment;
    })
    .sort((left, right) => right.score - left.score);

  const deduped = new Map<string, ReferenceComment>();
  for (const item of references) {
    const key = `${item.subreddit}:${item.body}`;
    if (!deduped.has(key)) deduped.set(key, item);
  }

  return [...deduped.values()].slice(0, 8);
}
