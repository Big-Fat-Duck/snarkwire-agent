import dotenv from "dotenv";
import path from "node:path";

dotenv.config({ quiet: true });

export interface RuntimeConfig {
  openaiApiKey: string;
  openaiBaseUrl?: string;
  openaiModel: string;
  openaiImageModel: string;
  outputLanguage: string;
  port: number;
  outputRoot: string;
  articleImageLimit: number;
  redditSearchLimit: number;
  redditCommentsPerPost: number;
  autoReplyBrowserChannel?: "chrome" | "msedge";
  autoReplyProfileDir: string;
}

export const OUTPUT_ROOT = path.resolve(process.cwd(), "runs");

export function getRuntimeConfig(): RuntimeConfig {
  const openaiApiKey = process.env.OPENAI_API_KEY?.trim();
  const openaiModel = process.env.OPENAI_MODEL?.trim();

  if (!openaiApiKey) {
    throw new Error("Missing OPENAI_API_KEY in the environment.");
  }

  if (!openaiModel) {
    throw new Error("Missing OPENAI_MODEL in the environment.");
  }

  const channel = process.env.AUTO_REPLY_BROWSER_CHANNEL?.trim();
  const autoReplyBrowserChannel =
    channel === "chrome" || channel === "msedge" ? channel : undefined;

  return {
    openaiApiKey,
    openaiBaseUrl: process.env.OPENAI_BASE_URL?.trim() || undefined,
    openaiModel,
    openaiImageModel: process.env.OPENAI_IMAGE_MODEL?.trim() || "gpt-image-1",
    outputLanguage: process.env.OUTPUT_LANGUAGE?.trim() || "zh-CN",
    port: Number(process.env.PORT || 3030),
    outputRoot: OUTPUT_ROOT,
    articleImageLimit: Number(process.env.ARTICLE_IMAGE_LIMIT || 3),
    redditSearchLimit: Number(process.env.REDDIT_SEARCH_LIMIT || 5),
    redditCommentsPerPost: Number(process.env.REDDIT_COMMENTS_PER_POST || 12),
    autoReplyBrowserChannel,
    autoReplyProfileDir: path.resolve(
      process.cwd(),
      process.env.AUTO_REPLY_PROFILE_DIR?.trim() || ".local/browser-profile"
    )
  };
}

export function getMissingEnv(): string[] {
  const missing: string[] = [];
  if (!process.env.OPENAI_API_KEY?.trim()) missing.push("OPENAI_API_KEY");
  if (!process.env.OPENAI_MODEL?.trim()) missing.push("OPENAI_MODEL");
  return missing;
}
