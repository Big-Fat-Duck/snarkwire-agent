import fs from "node:fs/promises";
import path from "node:path";
import { Readability } from "@mozilla/readability";
import * as cheerio from "cheerio";
import { JSDOM } from "jsdom";
import { chromium } from "playwright";
import type { ArticlePayload, SourceImage } from "../types.js";
import { absoluteUrl, clipText, compactWhitespace, ensureDir, extensionFromMime, unique } from "./utils.js";
import { fetchBinary, fetchText } from "./http.js";

function extractPublishedAt($: cheerio.CheerioAPI): string | undefined {
  const selectors = [
    'meta[property="article:published_time"]',
    'meta[name="pubdate"]',
    'meta[name="publish-date"]',
    'meta[name="date"]',
    'time[datetime]'
  ];

  for (const selector of selectors) {
    const value = $(selector).first().attr("content") || $(selector).first().attr("datetime");
    if (value) return value;
  }

  return undefined;
}

function collectImageUrls($: cheerio.CheerioAPI, pageUrl: string): string[] {
  const candidates = [
    $('meta[property="og:image"]').attr("content"),
    $('meta[name="twitter:image"]').attr("content"),
    ...$("img")
      .toArray()
      .map((node) => $(node).attr("src") || $(node).attr("data-src") || $(node).attr("data-original"))
  ];

  return unique(
    candidates
      .map((candidate) => absoluteUrl(candidate, pageUrl))
      .filter((candidate): candidate is string => Boolean(candidate))
      .filter((candidate) => !candidate.endsWith(".svg"))
      .slice(0, 8)
  );
}

async function downloadImages(
  imageUrls: string[],
  runDir: string,
  runId: string,
  limit: number
): Promise<SourceImage[]> {
  const outputDir = path.join(runDir, "source-images");
  await ensureDir(outputDir);

  const results: SourceImage[] = [];

  for (const [index, imageUrl] of imageUrls.slice(0, limit).entries()) {
    try {
      const { buffer, mimeType } = await fetchBinary(imageUrl);
      const ext = extensionFromMime(mimeType);
      const fileName = `source-${index + 1}.${ext}`;
      const localPath = path.join(outputDir, fileName);
      await fs.writeFile(localPath, buffer);

      results.push({
        index: index + 1,
        sourceUrl: imageUrl,
        localPath,
        previewPath: `/runs/${runId}/source-images/${fileName}`,
        mimeType,
        dataUrl: `data:${mimeType};base64,${buffer.toString("base64")}`
      });
    } catch {
      continue;
    }
  }

  return results;
}

function parseArticle(pageUrl: string, html: string): Omit<ArticlePayload, "url" | "host" | "images"> {
  const dom = new JSDOM(html, { url: pageUrl });
  const parsed = new Readability(dom.window.document).parse();
  const $ = cheerio.load(html);

  const title =
    compactWhitespace(
      parsed?.title ||
        $('meta[property="og:title"]').attr("content") ||
        $("title").first().text() ||
        "Untitled article"
    ) || "Untitled article";

  const description = compactWhitespace(
    parsed?.excerpt ||
      $('meta[name="description"]').attr("content") ||
      $('meta[property="og:description"]').attr("content") ||
      ""
  );

  const rawText =
    parsed?.textContent ||
    $("article").text() ||
    $("main").text() ||
    $("body").text() ||
    "";

  return {
    title,
    description,
    byline: parsed?.byline || undefined,
    publishedAt: extractPublishedAt($),
    contentText: clipText(compactWhitespace(rawText), 16_000),
    contentHtml: parsed?.content || "",
    imageUrls: collectImageUrls($, pageUrl)
  };
}

async function renderArticleHtml(url: string): Promise<string | undefined> {
  const browserCandidates = [
    process.env.PLAYWRIGHT_BROWSER_PATH,
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
  ].filter((value): value is string => Boolean(value));

  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;

  try {
    for (const executablePath of browserCandidates) {
      try {
        await fs.access(executablePath);
        browser = await chromium.launch({
          headless: true,
          executablePath
        });
        break;
      } catch {
        continue;
      }
    }

    browser ||= await chromium.launch({ headless: true });

    const page = await browser.newPage();
    await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 30_000
    });
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
    return await page.content();
  } catch {
    return undefined;
  } finally {
    await browser?.close().catch(() => undefined);
  }
}

export async function fetchArticlePayload(params: {
  url: string;
  runDir: string;
  runId: string;
  imageLimit: number;
}): Promise<ArticlePayload> {
  const html = await fetchText(params.url);
  let parsed = parseArticle(params.url, html);

  if (parsed.contentText.length < 300 || parsed.title === "Untitled article") {
    const renderedHtml = await renderArticleHtml(params.url);
    if (renderedHtml) {
      const renderedParsed = parseArticle(params.url, renderedHtml);
      if (renderedParsed.contentText.length > parsed.contentText.length) {
        parsed = renderedParsed;
      }
    }
  }

  const imageUrls = parsed.imageUrls;
  const images = await downloadImages(imageUrls, params.runDir, params.runId, params.imageLimit);

  return {
    url: params.url,
    host: new URL(params.url).hostname,
    title: parsed.title,
    description: parsed.description,
    byline: parsed.byline,
    publishedAt: parsed.publishedAt,
    contentText: parsed.contentText,
    contentHtml: parsed.contentHtml,
    imageUrls,
    images
  };
}
