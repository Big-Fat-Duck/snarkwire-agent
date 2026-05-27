import dotenv from "dotenv";
import path from "node:path";

dotenv.config({ quiet: true });

function normalizeOpenAIBaseUrl(input: string | undefined): string | undefined {
  const raw = input?.trim();
  if (!raw) return undefined;

  try {
    const url = new URL(raw);
    if (url.pathname === "/" || url.pathname === "") {
      url.pathname = "/v1";
      return url.toString().replace(/\/$/, "");
    }

    return raw.replace(/\/$/, "");
  } catch {
    return raw.replace(/\/$/, "");
  }
}

export interface RuntimeConfig {
  openaiApiKey: string;
  openaiBaseUrl?: string;
  openaiModel: string;
  openaiImageApiKey?: string;
  openaiImageBaseUrl?: string;
  openaiImageModel: string;
  imageRequestTimeoutMs: number;
  outputLanguage: string;
  port: number;
  outputRoot: string;
  articleImageLimit: number;
  redditSearchLimit: number;
  redditCommentsPerPost: number;
  articleBrowserChannel?: "chrome" | "msedge";
  articleBrowserUserDataDir?: string;
  articleBrowserProfileName: string;
  articleBrowserUseLocalProfile: boolean;
  autoReplyBrowserChannel?: "chrome" | "msedge";
  autoReplyProfileDir: string;
}

export const OUTPUT_ROOT = path.resolve(process.cwd(), "runs");

function normalizeBrowserChannel(input: string | undefined): "chrome" | "msedge" | undefined {
  const raw = input?.trim();
  return raw === "chrome" || raw === "msedge" ? raw : undefined;
}

function resolveOptionalPath(input: string | undefined): string | undefined {
  const raw = input?.trim();
  return raw ? path.resolve(process.cwd(), raw) : undefined;
}

function parseBoolean(input: string | undefined, fallback: boolean): boolean {
  const raw = input?.trim().toLowerCase();
  if (!raw) return fallback;
  if (["1", "true", "yes", "on"].includes(raw)) return true;
  if (["0", "false", "no", "off"].includes(raw)) return false;
  return fallback;
}

export function getRuntimeConfig(): RuntimeConfig {
  const openaiApiKey = process.env.OPENAI_API_KEY?.trim();
  const openaiModel = process.env.OPENAI_MODEL?.trim();

  if (!openaiApiKey) {
    throw new Error("Missing OPENAI_API_KEY in the environment.");
  }

  if (!openaiModel) {
    throw new Error("Missing OPENAI_MODEL in the environment.");
  }

  const autoReplyBrowserChannel = normalizeBrowserChannel(process.env.AUTO_REPLY_BROWSER_CHANNEL);
  const articleBrowserChannel =
    normalizeBrowserChannel(process.env.ARTICLE_BROWSER_CHANNEL) || autoReplyBrowserChannel;

  return {
    openaiApiKey,
    openaiBaseUrl: normalizeOpenAIBaseUrl(process.env.OPENAI_BASE_URL),
    openaiModel,
    openaiImageApiKey: process.env.OPENAI_IMAGE_API_KEY?.trim() || undefined,
    openaiImageBaseUrl: normalizeOpenAIBaseUrl(process.env.OPENAI_IMAGE_BASE_URL),
    openaiImageModel: process.env.OPENAI_IMAGE_MODEL?.trim() || "gpt-image-1",
    imageRequestTimeoutMs: Number(process.env.IMAGE_REQUEST_TIMEOUT_MS || 90_000),
    outputLanguage: process.env.OUTPUT_LANGUAGE?.trim() || "zh-CN",
    port: Number(process.env.PORT || 3030),
    outputRoot: OUTPUT_ROOT,
    articleImageLimit: Number(process.env.ARTICLE_IMAGE_LIMIT || 3),
    redditSearchLimit: Number(process.env.REDDIT_SEARCH_LIMIT || 5),
    redditCommentsPerPost: Number(process.env.REDDIT_COMMENTS_PER_POST || 12),
    articleBrowserChannel,
    articleBrowserUserDataDir: resolveOptionalPath(process.env.ARTICLE_BROWSER_USER_DATA_DIR),
    articleBrowserProfileName: process.env.ARTICLE_BROWSER_PROFILE_NAME?.trim() || "Default",
    articleBrowserUseLocalProfile: parseBoolean(process.env.ARTICLE_BROWSER_USE_LOCAL_PROFILE, true),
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
