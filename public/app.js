const form = document.getElementById("analyze-form");
const submitButton = document.getElementById("submit");
const statusEl = document.getElementById("status");
const resultsEl = document.getElementById("results");
const articleSummaryEl = document.getElementById("article-summary");
const insightGridEl = document.getElementById("insight-grid");
const redditListEl = document.getElementById("reddit-list");
const commentListEl = document.getElementById("comment-list");
const bonusGridEl = document.getElementById("bonus-grid");

let activePollTimer = null;
let activeRunId = null;

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function setStatus(message, kind = "working", withSpinner = false) {
  statusEl.className = `status ${kind}`;
  statusEl.innerHTML = `${withSpinner ? '<span class="spinner" aria-hidden="true"></span>' : ""}<span class="status-copy">${escapeHtml(message)}</span>`;
}

function setSubmitState(isWorking) {
  submitButton.disabled = isWorking;
  submitButton.textContent = isWorking ? "Working..." : "Run the agent";
}

function stopPolling() {
  if (activePollTimer) {
    clearTimeout(activePollTimer);
    activePollTimer = null;
  }
  activeRunId = null;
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
  const redditAngles = insight.redditSearchAngles?.length ? insight.redditSearchAngles : result.redditQueries;
  const cards = [
    ["Summary", [insight.summary]],
    ["Humor hooks", insight.humorHooks],
    ["Core viewpoints", insight.coreViewpoints],
    ["Controversies", insight.controversies],
    ["Image read", insight.imageFindings],
    ["Reddit search angles", redditAngles]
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
                <p class="meta">r/${escapeHtml(item.subreddit)} · score ${item.score} · replies ${item.replies}</p>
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
                <p class="meta">Option ${index + 1} · ${escapeHtml(item.style)} · risk ${escapeHtml(item.riskLevel)}</p>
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
  const imageJob = result.imageJob;

  if (imageJob?.requested && imageJob.state === "pending") {
    blocks.push(`
      <section class="mini-card pending">
        <h3>Generated image</h3>
        <div class="pending-row">
          <span class="spinner" aria-hidden="true"></span>
          <div>
            <p>Comments are ready. The matching image is still rendering.</p>
            <p class="meta">${escapeHtml(imageJob.message)}</p>
          </div>
        </div>
      </section>
    `);
  }

  if (result.imagePlan) {
    blocks.push(`
      <section class="mini-card">
        <h3>Image concept</h3>
        <p><strong>Caption:</strong> ${escapeHtml(result.imagePlan.caption)}</p>
        <p><strong>Scene:</strong> ${escapeHtml(result.imagePlan.altText)}</p>
        <p class="meta"><strong>Prompt used for generation:</strong> ${escapeHtml(result.imagePlan.prompt)}</p>
      </section>
    `);
  }

  if (result.generatedImage) {
    const previewPath = result.generatedImage.previewPath;
    const remoteUrl = result.generatedImage.remoteUrl;
    blocks.push(`
      <section class="mini-card">
        <h3>Generated image</h3>
        ${
          previewPath
            ? `<img class="wide-image" src="${escapeHtml(previewPath)}" alt="Generated reaction image" />`
            : remoteUrl
              ? `<p><a href="${escapeHtml(remoteUrl)}" target="_blank" rel="noreferrer">Open generated image</a></p>`
              : `<p class="muted">${escapeHtml(result.generatedImage.error || imageJob?.message || "Image generation did not return an asset.")}</p>`
        }
      </section>
    `);
  } else if (imageJob?.requested && imageJob.state === "error") {
    blocks.push(`
      <section class="mini-card">
        <h3>Generated image</h3>
        <p class="muted">${escapeHtml(imageJob.message)}</p>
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

function renderAll(result) {
  renderArticle(result);
  renderInsights(result);
  renderReddit(result);
  renderComments(result);
  renderBonus(result);
  resultsEl.classList.remove("hidden");
}

async function pollRun(runId) {
  activeRunId = runId;

  try {
    const response = await fetch(`/api/runs/${encodeURIComponent(runId)}`);
    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.error || "Could not refresh the run.");
    }

    if (activeRunId !== runId) {
      return;
    }

    renderBonus(result);

    if (result.imageJob?.state === "pending") {
      setStatus("Comments are ready. Generating the matching image...", "working", true);
      activePollTimer = setTimeout(() => {
        void pollRun(runId);
      }, 2500);
      return;
    }

    if (result.imageJob?.state === "ready") {
      setStatus("Comments and matching image are ready.", "success");
      stopPolling();
      return;
    }

    if (result.imageJob?.state === "error") {
      setStatus(`Comments are ready. Image generation stopped: ${result.imageJob.message}`, "notice");
      stopPolling();
      return;
    }

    setStatus("Agent run finished.", "success");
    stopPolling();
  } catch (error) {
    if (activeRunId !== runId) {
      return;
    }

    setStatus(
      error instanceof Error
        ? `Comments are ready. Live image refresh paused: ${error.message}`
        : "Comments are ready. Live image refresh paused.",
      "notice"
    );
    stopPolling();
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  stopPolling();
  resultsEl.classList.add("hidden");
  setSubmitState(true);
  setStatus("Reading the article, learning from Reddit, and writing comments...", "working", true);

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

    renderAll(result);

    if (result.imageJob?.state === "pending") {
      setStatus("Comments are ready. Generating the matching image...", "working", true);
      void pollRun(result.runId);
    } else if (result.imageJob?.state === "error") {
      setStatus(`Comments are ready. Image generation stopped: ${result.imageJob.message}`, "notice");
    } else {
      setStatus("Agent run finished.", "success");
    }
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Unknown error.", "error");
  } finally {
    setSubmitState(false);
  }
});
