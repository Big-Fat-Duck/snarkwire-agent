const form = document.getElementById("analyze-form");
const statusEl = document.getElementById("status");
const resultsEl = document.getElementById("results");
const articleSummaryEl = document.getElementById("article-summary");
const insightGridEl = document.getElementById("insight-grid");
const redditListEl = document.getElementById("reddit-list");
const commentListEl = document.getElementById("comment-list");
const bonusGridEl = document.getElementById("bonus-grid");

function setStatus(message, kind = "working") {
  statusEl.textContent = message;
  statusEl.className = `status ${kind}`;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderList(items) {
  if (!items || !items.length) {
    return "<p class=\"muted\">No items.</p>";
  }
  return `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`;
}

function renderArticle(result) {
  const article = result.article;
  const firstImage = article.images?.[0];
  articleSummaryEl.innerHTML = `
    <div class="article-card">
      <div>
        <p class="meta">${escapeHtml(article.host)}</p>
        <h3>${escapeHtml(article.title)}</h3>
        <p>${escapeHtml(article.description || "No description found.")}</p>
        <p class="meta">Run folder: <a href="${escapeHtml(result.runWebPath)}" target="_blank" rel="noreferrer">${escapeHtml(result.runId)}</a></p>
      </div>
      ${
        firstImage?.previewPath
          ? `<img src="${escapeHtml(firstImage.previewPath)}" alt="Source article preview" />`
          : ""
      }
    </div>
  `;
}

function renderInsights(result) {
  const insight = result.insight;
  const cards = [
    ["Summary", [insight.summary]],
    ["Humor hooks", insight.humorHooks],
    ["Core viewpoints", insight.coreViewpoints],
    ["Controversies", insight.controversies],
    ["Image read", insight.imageFindings],
    ["Reddit search angles", result.redditQueries]
  ];

  insightGridEl.innerHTML = cards
    .map(
      ([title, items]) => `
        <section class="mini-card">
          <h3>${escapeHtml(title)}</h3>
          ${renderList(items)}
        </section>
      `
    )
    .join("");
}

function renderReddit(result) {
  redditListEl.innerHTML =
    result.redditReferences?.length
      ? result.redditReferences
          .map(
            (item) => `
              <article class="comment-card">
                <p class="meta">r/${escapeHtml(item.subreddit)} • score ${item.score} • replies ${item.replies}</p>
                <h3>${escapeHtml(item.postTitle)}</h3>
                <p>${escapeHtml(item.body)}</p>
                <p class="meta">${escapeHtml(item.reason)}</p>
                <a href="${escapeHtml(item.permalink)}" target="_blank" rel="noreferrer">Open reference</a>
              </article>
            `
          )
          .join("")
      : "<p class=\"muted\">No Reddit references were found.</p>";
}

function renderComments(result) {
  commentListEl.innerHTML =
    result.comments?.length
      ? result.comments
          .map(
            (item, index) => `
              <article class="comment-card">
                <p class="meta">Option ${index + 1} • ${escapeHtml(item.style)} • risk ${escapeHtml(item.riskLevel)}</p>
                <h3>${escapeHtml(item.headline)}</h3>
                <p>${escapeHtml(item.text)}</p>
                <p class="meta">${escapeHtml(item.whyItWorks)}</p>
              </article>
            `
          )
          .join("")
      : "<p class=\"muted\">No comments generated.</p>";
}

function renderBonus(result) {
  const blocks = [];

  if (result.imagePlan) {
    blocks.push(`
      <section class="mini-card">
        <h3>Image concept</h3>
        <p><strong>Caption:</strong> ${escapeHtml(result.imagePlan.caption)}</p>
        <p>${escapeHtml(result.imagePlan.altText)}</p>
        <p class="meta">${escapeHtml(result.imagePlan.prompt)}</p>
      </section>
    `);
  }

  if (result.generatedImage) {
    blocks.push(`
      <section class="mini-card">
        <h3>Generated image</h3>
        ${
          result.generatedImage.previewPath
            ? `<img class="wide-image" src="${escapeHtml(result.generatedImage.previewPath)}" alt="Generated reaction image" />`
            : `<p class="muted">${escapeHtml(result.generatedImage.error || "Image generation did not return an asset.")}</p>`
        }
      </section>
    `);
  }

  if (result.replyAttempt) {
    const attempt = result.replyAttempt;
    blocks.push(`
      <section class="mini-card">
        <h3>Reply automation</h3>
        <p>${attempt.submitted ? "Reply submitted." : attempt.attempted ? "Reply attempted." : "No reply attempt."}</p>
        <p class="meta">${escapeHtml(attempt.notes.join(" | "))}</p>
        ${
          attempt.screenshotPreviewPath
            ? `<img class="wide-image" src="${escapeHtml(attempt.screenshotPreviewPath)}" alt="Reply attempt screenshot" />`
            : ""
        }
      </section>
    `);
  }

  bonusGridEl.innerHTML = blocks.length ? blocks.join("") : "<p class=\"muted\">No bonus outputs.</p>";
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  resultsEl.classList.add("hidden");
  setStatus("Reading the article, learning from Reddit, and writing comments...", "working");

  const payload = {
    url: document.getElementById("url").value,
    language: document.getElementById("language").value,
    generateImage: document.getElementById("generateImage").checked,
    autoReply: document.getElementById("autoReply").checked,
    submitReply: document.getElementById("submitReply").checked
  };

  try {
    const response = await fetch("/api/analyze", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify(payload)
    });

    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.error || "Request failed.");
    }

    renderArticle(result);
    renderInsights(result);
    renderReddit(result);
    renderComments(result);
    renderBonus(result);
    resultsEl.classList.remove("hidden");
    setStatus("Agent run finished.", "success");
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Unknown error.", "error");
  }
});
