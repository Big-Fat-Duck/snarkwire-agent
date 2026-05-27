import fs from "node:fs/promises";
import path from "node:path";
import { Readability } from "@mozilla/readability";
import * as cheerio from "cheerio";
import { JSDOM } from "jsdom";
import { chromium, type BrowserContext } from "playwright";
import type { RuntimeConfig } from "../config.js";
import type { ArticlePayload, SourceImage } from "../types.js";
import { absoluteUrl, clipText, compactWhitespace, ensureDir, extensionFromMime, unique } from "./utils.js";
import { fetchBinary, fetchText, HttpError } from "./http.js";

const BROWSER_FALLBACK_STATUSES = new Set([401, 403, 412, 429]);
const DEFAULT_VIEWPORT = { width: 1440, height: 900 };
const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";

type BrowserChannel = "chrome" | "msedge";

type BrowserInstall = {
  channel: BrowserChannel;
  executablePath: string;
  userDataDir: string;
};

type RenderedArticle = {
  html?: string;
  status?: number;
  usedLocalProfile: boolean;
  localProfileUnavailableReason?: string;
};

function extractPublishedAt($: cheerio.CheerioAPI): string | undefined {
  const selectors = [
    'meta[property="article:published_time"]',
    'meta[name="pubdate"]',
    'meta[name="publish-date"]',
    'meta[name="date"]',
    "time[datetime]"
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

function looksLikeBlockedPage(html: string): boolean {
  const normalized = compactWhitespace(html).toLowerCase();
  return (
    normalized.includes('"code":40362') ||
    normalized.includes("$_ss=window['$_ss']") ||
    normalized.includes("precondition failed") ||
    normalized.includes("captcha") ||
    normalized.includes("challenge") ||
    normalized.includes("access denied")
  );
}

function wasBrowserBlocked(status: number | undefined, html: string | undefined): boolean {
  return (typeof status === "number" && status >= 400) || Boolean(html && looksLikeBlockedPage(html));
}

function browserBlockedMessage(
  url: string,
  directStatus: number | undefined,
  browserStatus: number | undefined,
  usedLocalProfile: boolean,
  localProfileUnavailableReason?: string
): string {
  const profileLabel = usedLocalProfile ? " using your local browser profile" : "";
  const browserStatusText = browserStatus ? ` (browser status ${browserStatus})` : "";
  const localProfileNote =
    !usedLocalProfile && localProfileUnavailableReason
      ? ` Local browser profile reuse was unavailable: ${localProfileUnavailableReason}.`
      : "";
  if (directStatus) {
    return `The site returned ${directStatus} to direct fetch and also blocked Playwright browser capture${profileLabel}${browserStatusText} for ${url}.${localProfileNote}`;
  }

  return `The site blocked browser-based article capture${profileLabel}${browserStatusText} for ${url}. Try opening it in your own logged-in browser first, or use a different source URL.${localProfileNote}`;
}

function getBrowserInstalls(config: RuntimeConfig): BrowserInstall[] {
  const preferred = config.articleBrowserChannel || config.autoReplyBrowserChannel || "msedge";
  const ordered = unique<BrowserChannel>([preferred, "msedge", "chrome"]);
  const localAppData = process.env.LOCALAPPDATA || "";

  return ordered.map((channel) => ({
    channel,
    executablePath:
      channel === "msedge"
        ? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
        : "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    userDataDir:
      config.articleBrowserUserDataDir ||
      path.join(localAppData, channel === "msedge" ? "Microsoft\\Edge\\User Data" : "Google\\Chrome\\User Data")
  }));
}

async function pathExists(targetPath: string | undefined): Promise<boolean> {
  if (!targetPath) return false;
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function hardenContext(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => undefined });
    Object.defineProperty(navigator, "languages", { get: () => ["zh-CN", "zh", "en-US", "en"] });
    Object.defineProperty(navigator, "platform", { get: () => "Win32" });
  });
}

async function collectRenderedHtml(context: BrowserContext, url: string): Promise<RenderedArticle> {
  const page = context.pages()[0] || (await context.newPage());
  const response = await page.goto(url, {
    waitUntil: "domcontentloaded",
    timeout: 30_000
  });
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
  await page.waitForTimeout(1_500).catch(() => undefined);

  try {
    return {
      html: await page.content(),
      status: response?.status(),
      usedLocalProfile: false
    };
  } catch {
    return {
      status: response?.status(),
      usedLocalProfile: false
    };
  }
}

async function renderWithLocalProfile(
  config: RuntimeConfig,
  url: string
): Promise<{ rendered?: RenderedArticle; unavailableReason?: string }> {
  if (!config.articleBrowserUseLocalProfile) {
    return { unavailableReason: "disabled by ARTICLE_BROWSER_USE_LOCAL_PROFILE=false" };
  }

  const profileName = config.articleBrowserProfileName || "Default";
  let foundCandidate = false;
  let hadLaunchFailure = false;

  for (const install of getBrowserInstalls(config)) {
    if (!(await pathExists(install.executablePath)) || !(await pathExists(install.userDataDir))) {
      continue;
    }

    foundCandidate = true;

    let context: BrowserContext | undefined;
    try {
      context = await chromium.launchPersistentContext(install.userDataDir, {
        executablePath: install.executablePath,
        headless: true,
        ignoreDefaultArgs: ["--enable-automation"],
        userAgent: BROWSER_USER_AGENT,
        locale: "zh-CN",
        viewport: DEFAULT_VIEWPORT,
        extraHTTPHeaders: {
          "accept-language": "zh-CN,zh;q=0.9,en;q=0.8"
        },
        args: [
          "--disable-blink-features=AutomationControlled",
          `--profile-directory=${profileName}`
        ]
      });
      await hardenContext(context);
      const rendered = await collectRenderedHtml(context, url);
      return {
        rendered: {
          ...rendered,
          usedLocalProfile: true
        }
      };
    } catch {
      hadLaunchFailure = true;
      continue;
    } finally {
      await context?.close().catch(() => undefined);
    }
  }

  if (!foundCandidate) {
    return { unavailableReason: "no matching local browser profile directory was found" };
  }

  if (hadLaunchFailure) {
    return { unavailableReason: "the local Chrome or Edge profile appears to be locked by a running browser" };
  }

  return { unavailableReason: "Playwright could not open the selected local browser profile" };
}

async function renderWithFreshBrowser(config: RuntimeConfig, url: string): Promise<RenderedArticle> {
  const installs = getBrowserInstalls(config);
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let context: BrowserContext | undefined;

  try {
    for (const install of installs) {
      try {
        if (!(await pathExists(install.executablePath))) {
          continue;
        }

        browser = await chromium.launch({
          headless: true,
          executablePath: install.executablePath
        });
        break;
      } catch {
        continue;
      }
    }

    browser ||= await chromium.launch({ headless: true });
    context = await browser.newContext({
      userAgent: BROWSER_USER_AGENT,
      locale: "zh-CN",
      viewport: DEFAULT_VIEWPORT,
      extraHTTPHeaders: {
        "accept-language": "zh-CN,zh;q=0.9,en;q=0.8"
      }
    });
    await hardenContext(context);
    return await collectRenderedHtml(context, url);
  } catch {
    return { usedLocalProfile: false };
  } finally {
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }
}

async function renderArticleHtml(config: RuntimeConfig, url: string): Promise<RenderedArticle> {
  const localProfileResult = await renderWithLocalProfile(config, url);
  if (localProfileResult.rendered) {
    return localProfileResult.rendered;
  }

  const fresh = await renderWithFreshBrowser(config, url);
  return {
    ...fresh,
    localProfileUnavailableReason: localProfileResult.unavailableReason
  };
}

export async function fetchArticlePayload(params: {
  config: RuntimeConfig;
  url: string;
  runDir: string;
  runId: string;
  imageLimit: number;
}): Promise<ArticlePayload> {
  let html: string | undefined;

  try {
    html = await fetchText(params.url);
  } catch (error) {
    if (error instanceof HttpError && BROWSER_FALLBACK_STATUSES.has(error.status)) {
      const rendered = await renderArticleHtml(params.config, params.url);
      if (!rendered.html) {
        throw error;
      }
      if (wasBrowserBlocked(rendered.status, rendered.html)) {
        throw new Error(
          browserBlockedMessage(
            params.url,
            error.status,
            rendered.status,
            rendered.usedLocalProfile,
            rendered.localProfileUnavailableReason
          )
        );
      }
      html = rendered.html;
    } else {
      throw error;
    }
  }

  let parsed = parseArticle(params.url, html);

  if (parsed.contentText.length < 300 || parsed.title === "Untitled article") {
    const rendered = await renderArticleHtml(params.config, params.url);
    if (rendered.html) {
      if (wasBrowserBlocked(rendered.status, rendered.html)) {
        throw new Error(
          browserBlockedMessage(
            params.url,
            undefined,
            rendered.status,
            rendered.usedLocalProfile,
            rendered.localProfileUnavailableReason
          )
        );
      }

      const renderedParsed = parseArticle(params.url, rendered.html);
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
