import path from "node:path";
import { chromium } from "playwright";
import type { RuntimeConfig } from "../config.js";
import type { ReplyAttempt } from "../types.js";
import { ensureDir } from "./utils.js";

const ENTRY_SELECTORS = [
  'button:has-text("Comment")',
  'button:has-text("Reply")',
  'a:has-text("Comment")',
  'a:has-text("Reply")',
  'button:has-text("Join the discussion")'
];

const FIELD_SELECTORS = [
  'textarea[placeholder*="comment" i]',
  'textarea[aria-label*="comment" i]',
  'textarea',
  '[contenteditable="true"][role="textbox"]',
  '[contenteditable="true"]'
];

const SUBMIT_SELECTORS = [
  'button:has-text("Post")',
  'button:has-text("Submit")',
  'button:has-text("Reply")',
  'button:has-text("Comment")',
  'input[type="submit"]'
];

async function tryFirstVisible(page: any, selectors: string[]): Promise<any | undefined> {
  for (const selector of selectors) {
    const locator = page.locator(selector).first();
    if (await locator.count()) {
      return locator;
    }
  }
  return undefined;
}

export async function attemptReply(params: {
  config: RuntimeConfig;
  url: string;
  commentText: string;
  runDir: string;
  runId: string;
  submit: boolean;
}): Promise<ReplyAttempt> {
  const notes: string[] = [];
  const screenshotPath = path.join(params.runDir, "reply-attempt.png");
  await ensureDir(path.dirname(screenshotPath));

  let browser: any;
  let context: any;

  try {
    await ensureDir(params.config.autoReplyProfileDir);
    browser = await chromium.launch({
      headless: !params.submit,
      channel: params.config.autoReplyBrowserChannel
    });
    context = await browser.newContext();
    const page = await context.newPage();

    await page.goto(params.url, {
      waitUntil: "domcontentloaded",
      timeout: 25_000
    });

    const entry = await tryFirstVisible(page, ENTRY_SELECTORS);
    if (entry) {
      try {
        await entry.click({ timeout: 3_000 });
        notes.push("Opened a visible comment entry point.");
      } catch {
        notes.push("Found a comment entry point but could not click it.");
      }
    }

    const field = await tryFirstVisible(page, FIELD_SELECTORS);
    if (!field) {
      await page.screenshot({ path: screenshotPath, fullPage: true });
      notes.push("No visible comment field detected on the page.");
      return {
        attempted: true,
        submitRequested: params.submit,
        submitted: false,
        commentFieldFound: false,
        submitButtonFound: false,
        screenshotPath,
        screenshotPreviewPath: `/runs/${params.runId}/reply-attempt.png`,
        notes
      };
    }

    const tagName = await field.evaluate((node: Element) => node.tagName.toLowerCase());
    if (tagName === "textarea" || tagName === "input") {
      await field.fill(params.commentText);
    } else {
      await field.click();
      await page.keyboard.type(params.commentText);
    }
    notes.push("Filled the comment field.");

    const submitButton = await tryFirstVisible(page, SUBMIT_SELECTORS);
    const submitButtonFound = Boolean(submitButton);

    if (params.submit && submitButton) {
      await submitButton.click({ timeout: 5_000 });
      notes.push("Clicked the submit button.");
    } else if (params.submit) {
      notes.push("Submit was requested, but no visible submit button was found.");
    } else {
      notes.push("Dry run only. Submit button was not clicked.");
    }

    await page.screenshot({ path: screenshotPath, fullPage: true });

    return {
      attempted: true,
      submitRequested: params.submit,
      submitted: params.submit && submitButtonFound,
      commentFieldFound: true,
      submitButtonFound,
      screenshotPath,
      screenshotPreviewPath: `/runs/${params.runId}/reply-attempt.png`,
      notes
    };
  } catch (error) {
    notes.push(error instanceof Error ? error.message : "Unknown reply automation error.");
    return {
      attempted: true,
      submitRequested: params.submit,
      submitted: false,
      commentFieldFound: false,
      submitButtonFound: false,
      notes
    };
  } finally {
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }
}
