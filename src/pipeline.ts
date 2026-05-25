import path from "node:path";
import type { AgentResult, AgentRunOptions, GeneratedImageAsset } from "./types.js";
import { getRuntimeConfig } from "./config.js";
import { analyzeArticle, distillRedditPatterns, generateOriginalComments, planReactionImage } from "./lib/agent.js";
import { fetchArticlePayload } from "./lib/article.js";
import { tryGenerateImage } from "./lib/openai.js";
import { fetchRedditReferences } from "./lib/reddit.js";
import { attemptReply } from "./lib/reply.js";
import { buildFallbackQueries, ensureDir, slugify, timestampTag, unique, writeJson, writeText } from "./lib/utils.js";

function buildReplyKit(result: AgentResult): string {
  const lines = [
    `# SnarkWire Reply Kit`,
    ``,
    `- Run ID: ${result.runId}`,
    `- URL: ${result.article.url}`,
    `- Title: ${result.article.title}`,
    ``,
    `## Summary`,
    result.insight.summary,
    ``,
    `## Best Comments`
  ];

  for (const [index, comment] of result.comments.entries()) {
    lines.push(
      ``,
      `### Option ${index + 1} - ${comment.style}`,
      comment.text,
      ``,
      `Why it works: ${comment.whyItWorks}`
    );
  }

  if (result.imagePlan) {
    lines.push(
      ``,
      `## Image Concept`,
      `Caption: ${result.imagePlan.caption}`,
      `Alt text: ${result.imagePlan.altText}`,
      ``,
      result.imagePlan.prompt
    );
  }

  if (result.replyAttempt) {
    lines.push(``, `## Reply Attempt`, result.replyAttempt.notes.join(" | "));
  }

  return lines.join("\n");
}

export async function runAgent(url: string, options: AgentRunOptions = {}): Promise<AgentResult> {
  const config = getRuntimeConfig();
  const language = options.language?.trim() || config.outputLanguage;
  const provisionalSlug = slugify(new URL(url).hostname) || "news";
  const runId = `${timestampTag()}-${provisionalSlug}`;
  const runDir = path.join(config.outputRoot, runId);
  const runWebPath = `/runs/${runId}/`;

  await ensureDir(runDir);

  const article = await fetchArticlePayload({
    url,
    runDir,
    runId,
    imageLimit: config.articleImageLimit
  });

  const insight = await analyzeArticle({
    config,
    article,
    language
  });

  const redditQueries = unique([
    ...insight.redditSearchAngles,
    ...buildFallbackQueries(article.title, insight.summary)
  ]).slice(0, 5);

  const redditReferences = await fetchRedditReferences({
    article,
    queries: redditQueries,
    searchLimit: config.redditSearchLimit,
    commentsPerPost: config.redditCommentsPerPost
  });

  const patternSummary = await distillRedditPatterns({
    config,
    article,
    references: redditReferences,
    language
  });

  const comments = await generateOriginalComments({
    config,
    article,
    insight,
    patternSummary,
    references: redditReferences,
    language
  });

  let imagePlan = undefined;
  let generatedImage: GeneratedImageAsset | undefined;
  if (options.generateImage ?? true) {
    imagePlan = await planReactionImage({
      config,
      article,
      comment: comments[0],
      language
    });

    const imagePath = path.join(runDir, "reaction-image.png");
    const imageResult = await tryGenerateImage({
      config,
      prompt: imagePlan.prompt,
      outputPath: imagePath
    });

    generatedImage = {
      prompt: imagePlan.prompt,
      localPath: imageResult.localPath,
      previewPath: imageResult.localPath ? `${runWebPath}reaction-image.png` : undefined,
      remoteUrl: imageResult.remoteUrl,
      error: imageResult.error
    };
  }

  const replyAttempt =
    options.autoReply && comments[0]
      ? await attemptReply({
          config,
          url,
          commentText: comments[0].text,
          runDir,
          runId,
          submit: Boolean(options.submitReply)
        })
      : undefined;

  const result: AgentResult = {
    runId,
    runDir,
    runWebPath,
    createdAt: new Date().toISOString(),
    language,
    article,
    insight,
    redditQueries,
    redditReferences,
    patternSummary,
    comments,
    imagePlan,
    generatedImage,
    replyAttempt
  };

  await writeJson(path.join(runDir, "result.json"), result);
  await writeText(path.join(runDir, "reply-kit.md"), buildReplyKit(result));

  return result;
}
