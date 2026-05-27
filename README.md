# SnarkWire Agent

SnarkWire Agent is a multimodal news-comment assistant that can:

- read article text and source images
- detect the joke targets, hot takes, and controversy hooks
- search Reddit for high-performing related comments
- write original "god-tier" comments in multiple styles
- design or generate a matching reaction image
- attempt an on-page reply with Playwright automation

## Why this repo exists

The project is built for the "news comment Agent" task: given a news URL, it understands the post, studies winning Reddit comment patterns, and drafts fresh comments that are optimized for engagement instead of sounding templated.

## Stack

- Node.js 24
- TypeScript
- OpenAI-compatible text API via `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_MODEL`
- OpenAI-compatible image API via `OPENAI_IMAGE_API_KEY`, `OPENAI_IMAGE_BASE_URL`, `OPENAI_IMAGE_MODEL`
- Playwright for optional direct reply automation
- Express for a local dashboard

## Features

1. Multimodal article understanding
   - extracts title, summary, full article text, and top images
   - falls back to a real browser render when static HTML is too thin
   - retries blocked pages with your local logged-in browser profile when available
   - sends both text and images into the model
   - returns summary, humor hooks, core claims, and controversy angles
2. Reddit pattern mining
   - uses public Reddit JSON endpoints first
   - falls back to PullPush Reddit archive data when Reddit blocks script traffic
   - retrieves relevant posts and top comments
   - scores comments by relevance and engagement
   - distills reusable "god comment" patterns
3. Original comment generation
   - writes several original comments in different styles
   - defaults to Simplified Chinese output
   - keeps style inspiration separate from direct copying
4. Bonus image support
   - generates an image concept for the best comment
   - can call a separate image endpoint with its own API key and base URL
5. Bonus direct reply
   - launches Playwright
   - looks for comment entry points and reply fields
   - can fill only, or fill plus submit when explicitly requested

## Quick start

1. Install dependencies:

```bash
npm install
```

2. Copy env vars:

```bash
copy .env.example .env
```

3. Fill in your own values:

- text generation:
  - `OPENAI_API_KEY`
  - `OPENAI_BASE_URL`
  - `OPENAI_MODEL`
- image generation:
  - `OPENAI_IMAGE_API_KEY`
  - `OPENAI_IMAGE_BASE_URL`
  - `OPENAI_IMAGE_MODEL`
  - `IMAGE_REQUEST_TIMEOUT_MS` optional, defaults to `90000`
- browser-based article fallback:
  - `ARTICLE_BROWSER_USE_LOCAL_PROFILE` optional, defaults to `true`
  - `ARTICLE_BROWSER_CHANNEL` optional, usually `msedge` or `chrome`
  - `ARTICLE_BROWSER_PROFILE_NAME` optional, defaults to `Default`
  - `ARTICLE_BROWSER_USER_DATA_DIR` optional, override the detected browser user-data folder

If a site returns `401`, `403`, `412`, or `429`, the agent first tries to render the page with Playwright using your local browser profile. This can reuse logged-in sessions, but Chrome or Edge may need to be closed first if the profile is locked by a running browser.

If `OPENAI_IMAGE_API_KEY` or `OPENAI_IMAGE_BASE_URL` is omitted, image generation falls back to the text API settings.

If the image endpoint is slower or less compatible than the text endpoint, the agent now returns a clear image error instead of waiting indefinitely. Text comment generation still completes.

No real key is stored in the repository. `.env` is ignored by git.

## Run the local dashboard

```bash
npm run start
```

Open [http://localhost:3030](http://localhost:3030).

## Run the CLI

Analyze a URL and generate comments:

```bash
npm run cli -- analyze "https://www.ainvest.com/news/apple-100-billion-investment-sparks-market-rally-offers-glimpse-trump-tariff-carveout-framework-2508/"
```

Generate a matching image too:

```bash
npm run cli -- analyze "URL" --image
```

Attempt browser automation without submitting:

```bash
npm run cli -- analyze "URL" --auto-reply
```

Attempt browser automation and actually submit:

```bash
npm run cli -- analyze "URL" --auto-reply --submit
```

Output artifacts are written to `runs/<run-id>/`:

- `result.json`
- `reply-kit.md`
- downloaded source images
- generated reaction image when available
- browser screenshot for reply attempts

## API

`POST /api/analyze`

Example body:

```json
{
  "url": "https://example.com/news",
  "language": "zh-CN",
  "generateImage": true,
  "autoReply": false,
  "submitReply": false
}
```

## Notes on direct reply

- `autoReply` is opt-in.
- `submitReply` is separate from `autoReply` to prevent accidental posting.
- Some sites hide comments behind login, iframe widgets, or unsupported editors. The script records what it found and saves a screenshot even when it cannot submit.

## Repository layout

```text
public/          local dashboard
src/
  lib/           fetchers, AI, Reddit, reply automation
  cli.ts         terminal entry
  pipeline.ts    end-to-end orchestration
  server.ts      local HTTP server
runs/            generated artifacts
```

## Safe secrets policy

- real secrets live only in environment variables
- `.env` is ignored
- no credentials are written into code, JSON, or screenshots intentionally
