import fs from "node:fs/promises";
import path from "node:path";

const STOPWORDS = new Set([
  "the",
  "and",
  "that",
  "with",
  "from",
  "this",
  "have",
  "into",
  "their",
  "about",
  "after",
  "while",
  "where",
  "there",
  "would",
  "could",
  "should"
]);

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

export function clipText(value: string, max = 12000): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max)}\n...[truncated]`;
}

export function compactWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}

export function absoluteUrl(candidate: string | undefined, baseUrl: string): string | undefined {
  if (!candidate) return undefined;
  try {
    return new URL(candidate, baseUrl).toString();
  } catch {
    return undefined;
  }
}

export function timestampTag(date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, "-");
}

export async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}

export function extensionFromMime(mimeType: string): string {
  if (mimeType.includes("png")) return "png";
  if (mimeType.includes("webp")) return "webp";
  if (mimeType.includes("gif")) return "gif";
  return "jpg";
}

export function stripCodeFence(raw: string): string {
  return raw
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

export function extractJsonString(raw: string): string {
  const cleaned = stripCodeFence(raw);
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return cleaned.slice(firstBrace, lastBrace + 1);
  }

  const firstBracket = cleaned.indexOf("[");
  const lastBracket = cleaned.lastIndexOf("]");
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    return cleaned.slice(firstBracket, lastBracket + 1);
  }

  return cleaned;
}

export function tokenize(value: string): string[] {
  return unique(
    value
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .map((item) => item.trim())
      .filter((item) => item.length >= 3 && !STOPWORDS.has(item))
  );
}

export function scoreTokenOverlap(a: string[], b: string[]): number {
  const setB = new Set(b);
  return a.reduce((score, token) => score + (setB.has(token) ? 1 : 0), 0);
}

export function buildFallbackQueries(title: string, summary: string): string[] {
  const tokens = tokenize(`${title} ${summary}`).slice(0, 8);
  const chunks = [
    tokens.slice(0, 4).join(" "),
    tokens.slice(2, 6).join(" "),
    `${tokens.slice(0, 3).join(" ")} news reddit`
  ];
  return unique(chunks.filter(Boolean));
}

export function normalizeRedditQuery(value: string): string {
  const trimmed = compactWhitespace(value);
  if (!trimmed) return "";

  const quoted = trimmed.match(/[“"]([^”"]+)[”"]/);
  if (quoted?.[1]) {
    return compactWhitespace(quoted[1]);
  }

  const slashSplit = trimmed.split(/\s+\/\s+/)[0] || trimmed;
  return compactWhitespace(
    slashSplit
      .replace(/^search\s+/i, "")
      .replace(/^搜索\s*/u, "")
      .replace(/[“”"]/g, "")
  );
}

export async function writeJson(filePath: string, data: unknown): Promise<void> {
  await ensureDir(path.dirname(filePath));
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), "utf8");
}

export async function writeText(filePath: string, data: string): Promise<void> {
  await ensureDir(path.dirname(filePath));
  await fs.writeFile(filePath, data, "utf8");
}
