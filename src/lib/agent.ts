import { z } from "zod";
import type { RuntimeConfig } from "../config.js";
import type {
  ArticleInsight,
  ArticlePayload,
  GeneratedComment,
  GeneratedImagePlan,
  PatternSummary,
  ReferenceComment
} from "../types.js";
import { clipText } from "./utils.js";
import { runStructuredPrompt, type ModelInputPart } from "./openai.js";

const articleInsightSchema = z.object({
  summary: z.string(),
  humorHooks: z.array(z.string()).min(2).max(6),
  coreViewpoints: z.array(z.string()).min(2).max(6),
  controversies: z.array(z.string()).min(1).max(6),
  imageFindings: z.array(z.string()).min(1).max(6),
  redditSearchAngles: z.array(z.string()).min(2).max(5),
  audienceLens: z.string()
});

const patternSummarySchema = z.object({
  winningPatterns: z.array(z.string()).min(2).max(6),
  reusableMoves: z.array(z.string()).min(2).max(6),
  toneRisks: z.array(z.string()).min(1).max(6),
  doNotCopy: z.array(z.string()).min(1).max(6)
});

const commentsSchema = z.object({
  comments: z.array(
    z.object({
      style: z.string(),
      headline: z.string(),
      text: z.string(),
      whyItWorks: z.string(),
      riskLevel: z.enum(["low", "medium", "high"])
    })
  ).min(4).max(6)
});

const imagePlanSchema = z.object({
  caption: z.string(),
  prompt: z.string(),
  altText: z.string()
});

function buildArticleParts(article: ArticlePayload): ModelInputPart[] {
  const parts: ModelInputPart[] = [
    {
      type: "input_text",
      text: [
        `URL: ${article.url}`,
        `Title: ${article.title}`,
        `Description: ${article.description || "N/A"}`,
        `Byline: ${article.byline || "N/A"}`,
        `Published: ${article.publishedAt || "N/A"}`,
        "",
        "Article text:",
        clipText(article.contentText, 12_000)
      ].join("\n")
    }
  ];

  for (const image of article.images) {
    parts.push({
      type: "input_image",
      image_url: image.dataUrl
    });
  }

  return parts;
}

export async function analyzeArticle(params: {
  config: RuntimeConfig;
  article: ArticlePayload;
  language: string;
}): Promise<ArticleInsight> {
  return runStructuredPrompt({
    config: params.config,
    schema: articleInsightSchema,
    systemPrompt: [
      "You are a sharp internet culture analyst for a news-comment agent.",
      `Write all natural-language fields in ${params.language}.`,
      "Read both article text and images.",
      "Find the joke targets, tension points, core claims, and controversy hooks.",
      "Produce Reddit-friendly search angles that can retrieve similar discussions."
    ].join(" "),
    userParts: buildArticleParts(params.article)
  });
}

export async function distillRedditPatterns(params: {
  config: RuntimeConfig;
  article: ArticlePayload;
  references: ReferenceComment[];
  language: string;
}): Promise<PatternSummary> {
  const referenceBlock = params.references.length
    ? params.references
        .map(
          (reference, index) =>
            `Reference ${index + 1}\n` +
            `Subreddit: r/${reference.subreddit}\n` +
            `Post: ${reference.postTitle}\n` +
            `Score: ${reference.score}\n` +
            `Replies: ${reference.replies}\n` +
            `Comment: ${reference.body}`
        )
        .join("\n\n")
    : "No Reddit references were found. Infer lightweight fallback patterns from internet-native commentary.";

  return runStructuredPrompt({
    config: params.config,
    schema: patternSummarySchema,
    systemPrompt: [
      "You are reverse-engineering why certain internet comments outperform others.",
      `Write all fields in ${params.language}.`,
      "Focus on structure, timing, contrast, compression, sarcasm, and audience bait.",
      "Do not praise plagiarism. Distinguish reusable moves from things that should not be copied."
    ].join(" "),
    userParts: [
      {
        type: "input_text",
        text: [
          `Article title: ${params.article.title}`,
          `Article summary: ${params.article.description}`,
          "",
          referenceBlock
        ].join("\n")
      }
    ]
  });
}

export async function generateOriginalComments(params: {
  config: RuntimeConfig;
  article: ArticlePayload;
  insight: ArticleInsight;
  patternSummary: PatternSummary;
  references: ReferenceComment[];
  language: string;
}): Promise<GeneratedComment[]> {
  const referenceBlock = params.references
    .slice(0, 5)
    .map(
      (reference, index) =>
        `Reference ${index + 1}: score ${reference.score}, subreddit r/${reference.subreddit}\n${reference.body}`
    )
    .join("\n\n");

  const response = await runStructuredPrompt({
    config: params.config,
    schema: commentsSchema,
    systemPrompt: [
      "You write original high-engagement comments for news posts.",
      `Default to ${params.language}.`,
      "The comments must be fresh, concise, internet-native, and non-generic.",
      "Return multiple styles: provocative, one-line summary, clever joke, and reflective question.",
      "Do not copy Reddit wording. Use inspiration only.",
      "Each comment should be one to three sentences and optimized for replies."
    ].join(" "),
    userParts: [
      {
        type: "input_text",
        text: [
          `Article: ${params.article.title}`,
          `Summary: ${params.insight.summary}`,
          `Humor hooks: ${params.insight.humorHooks.join(" | ")}`,
          `Core viewpoints: ${params.insight.coreViewpoints.join(" | ")}`,
          `Controversies: ${params.insight.controversies.join(" | ")}`,
          `Winning patterns: ${params.patternSummary.winningPatterns.join(" | ")}`,
          `Reusable moves: ${params.patternSummary.reusableMoves.join(" | ")}`,
          `Tone risks: ${params.patternSummary.toneRisks.join(" | ")}`,
          "",
          referenceBlock
        ].join("\n")
      }
    ]
  });

  return response.comments;
}

export async function planReactionImage(params: {
  config: RuntimeConfig;
  article: ArticlePayload;
  comment: GeneratedComment;
  language: string;
}): Promise<GeneratedImagePlan> {
  return runStructuredPrompt({
    config: params.config,
    schema: imagePlanSchema,
    systemPrompt: [
      "You are an art director for a reaction image that amplifies a witty news comment.",
      `Write the caption and alt text in ${params.language}.`,
      "The prompt itself may include English art-direction terms if helpful for image generation.",
      "Aim for a clean visual metaphor, not a cluttered meme dump."
    ].join(" "),
    userParts: [
      {
        type: "input_text",
        text: [
          `Article title: ${params.article.title}`,
          `Article summary: ${params.article.description}`,
          `Chosen comment style: ${params.comment.style}`,
          `Chosen comment: ${params.comment.text}`
        ].join("\n")
      }
    ]
  });
}
