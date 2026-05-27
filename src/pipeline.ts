import path from "node:path";
import { getRuntimeConfig, type RuntimeConfig } from "./config.js";
import { analyzeArticle, distillRedditPatterns, generateOriginalComments, planReactionImage } from "./lib/agent.js";
import { fetchArticlePayload } from "./lib/article.js";
import { tryGenerateImage } from "./lib/openai.js";
import { fetchRedditReferences } from "./lib/reddit.js";
import { attemptReply } from "./lib/reply.js";
import type { AgentResult, AgentRunOptions, GeneratedImageAsset } from "./types.js";
import {
  buildFallbackQueries,
  ensureDir,
  normalizeRedditQuery,
  slugify,
  timestampTag,
  unique,
  writeJson,
  writeText
} from "./lib/utils.js";

const RESULT_FILE = "result.json";
const REPLY_KIT_FILE = "reply-kit.md";
const activeImageJobs = new Map<string, Promise<void>>();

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

async function persistResult(result: AgentResult): Promise<void> {
  await writeJson(path.join(result.runDir, RESULT_FILE), result);
  await writeText(path.join(result.runDir, REPLY_KIT_FILE), buildReplyKit(result));
}

async function buildTextFirstResult(
  url: string,
  options: AgentRunOptions = {}
): Promise<{
  config: RuntimeConfig;
  language: string;
  result: AgentResult;
}> {
  const config = getRuntimeConfig();
  const language = options.language?.trim() || config.outputLanguage;
  const provisionalSlug = slugify(new URL(url).hostname) || "news";
  const runId = `${timestampTag()}-${provisionalSlug}`;
  const runDir = path.join(config.outputRoot, runId);
  const runWebPath = `/runs/${runId}/`;

  await ensureDir(runDir);

  const article = await fetchArticlePayload({
    config,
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
    ...insight.redditSearchAngles.map((item) => normalizeRedditQuery(item)).filter(Boolean),
    ...buildFallbackQueries(article.title, insight.summary)
  ]).slice(0, 8);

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

  const imageRequested = options.generateImage ?? true;
  const now = new Date().toISOString();
  const result: AgentResult = {
    runId,
    runDir,
    runWebPath,
    createdAt: now,
    language,
    article,
    insight,
    redditQueries,
    redditReferences,
    patternSummary,
    comments,
    imageJob: imageRequested
      ? {
          requested: true,
          state: "pending",
          message: "Matching image is queued in the background.",
          startedAt: now
        }
      : {
          requested: false,
          state: "skipped",
          message: "Matching image was not requested."
        },
    replyAttempt
  };

  await persistResult(result);

  return {
    config,
    language,
    result
  };
}

async function runImagePhase(params: {
  config: RuntimeConfig;
  language: string;
  result: AgentResult;
}): Promise<void> {
  const { config, language, result } = params;

  if (!result.imageJob?.requested) {
    result.imageJob = {
      requested: false,
      state: "skipped",
      message: "Matching image was not requested."
    };
    await persistResult(result);
    return;
  }

  const bestComment = result.comments[0];
  if (!bestComment) {
    result.imageJob = {
      requested: true,
      state: "error",
      message: "No generated comment was available to turn into an image.",
      startedAt: result.imageJob.startedAt,
      completedAt: new Date().toISOString()
    };
    await persistResult(result);
    return;
  }

  try {
    const imagePlan = await planReactionImage({
      config,
      article: result.article,
      comment: bestComment,
      language
    });
    result.imagePlan = imagePlan;

    const imagePath = path.join(result.runDir, "reaction-image.png");
    const imageResult = await tryGenerateImage({
      config,
      prompt: imagePlan.prompt,
      outputPath: imagePath
    });

    const generatedImage: GeneratedImageAsset = {
      prompt: imagePlan.prompt,
      localPath: imageResult.localPath,
      previewPath: imageResult.localPath ? `${result.runWebPath}reaction-image.png` : undefined,
      remoteUrl: imageResult.remoteUrl,
      error: imageResult.error
    };

    result.generatedImage = generatedImage;
    result.imageJob = {
      requested: true,
      state: imageResult.localPath || imageResult.remoteUrl ? "ready" : "error",
      message:
        imageResult.error ||
        (imageResult.localPath || imageResult.remoteUrl
          ? "Matching image is ready."
          : "Image generation finished without an asset."),
      startedAt: result.imageJob.startedAt,
      completedAt: new Date().toISOString()
    };
  } catch (error) {
    result.imageJob = {
      requested: true,
      state: "error",
      message: error instanceof Error ? error.message : "Unknown image generation error.",
      startedAt: result.imageJob.startedAt,
      completedAt: new Date().toISOString()
    };
  }

  await persistResult(result);
}

function queueImagePhase(params: {
  config: RuntimeConfig;
  language: string;
  result: AgentResult;
}): void {
  if (activeImageJobs.has(params.result.runId)) {
    return;
  }

  const job = runImagePhase(params).finally(() => {
    activeImageJobs.delete(params.result.runId);
  });
  activeImageJobs.set(params.result.runId, job);
}

export async function runAgent(url: string, options: AgentRunOptions = {}): Promise<AgentResult> {
  const context = await buildTextFirstResult(url, options);
  if (context.result.imageJob?.requested) {
    await runImagePhase(context);
  }
  return context.result;
}

export async function runAgentTextFirst(
  url: string,
  options: AgentRunOptions = {}
): Promise<AgentResult> {
  const context = await buildTextFirstResult(url, options);
  if (context.result.imageJob?.requested) {
    queueImagePhase(context);
  }

  return context.result;
}
