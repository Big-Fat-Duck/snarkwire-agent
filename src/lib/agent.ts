import type { RuntimeConfig } from "../config.js";
import type {
  ArticleInsight,
  ArticlePayload,
  GeneratedComment,
  GeneratedImagePlan,
  PatternSummary,
  ReferenceComment
} from "../types.js";
import { clipText, compactWhitespace } from "./utils.js";
import { runSectionedPrompt, type ModelInputPart } from "./openai.js";

const SUMMARY_FALLBACK = "The article presents the topic clearly, but the model did not return a stable summary.";
const COMMENT_FALLBACK =
  "The sharpest part of this story is that the rules seem to bend fastest for whoever can spend the most money.";
const IMAGE_CAPTION_FALLBACK = "Money talks, and the gate suddenly opens.";
const IMAGE_SCENE_FALLBACK =
  "A clean editorial illustration showing a small company stopped with a tax bill while a giant corporation is waved through a gate after presenting an investment plan.";

function splitListBlock(value: string): string[] {
  const trimmed = value.trim();
  if (!trimmed) return [];

  const numbered = [...trimmed.matchAll(/(?:^|\n)\s*\d+[.):-]\s*/g)];
  if (numbered.length >= 2) {
    const positions = numbered.map((match) => (match.index ?? 0) + match[0].length);
    return positions
      .map((start, index) => {
        const end = numbered[index + 1]?.index ?? trimmed.length;
        return trimmed.slice(start, end).trim();
      })
      .filter(Boolean);
  }

  const lines = trimmed
    .split(/\r?\n+/)
    .map((line) => line.replace(/^\s*[-*+]\s*/, "").trim())
    .filter(Boolean);

  if (lines.length >= 2) {
    return lines;
  }

  return [trimmed];
}

function sectionText(
  sections: Record<string, string>,
  key: string,
  fallback = ""
): string {
  const value = compactWhitespace(sections[key] || "");
  return value || fallback;
}

function sectionList(
  sections: Record<string, string>,
  key: string,
  limit = 6,
  fallback: string[] = []
): string[] {
  const value = sections[key];
  if (!value) {
    return fallback;
  }

  const items = splitListBlock(value)
    .map((item) => compactWhitespace(item))
    .filter(Boolean);

  return items.length ? items.slice(0, limit) : fallback;
}

function riskLevelForStyle(style: string): "low" | "medium" | "high" {
  return style === "provocative" ? "high" : "medium";
}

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

function buildFallbackImagePlan(params: {
  article: ArticlePayload;
  comment: GeneratedComment;
  language: string;
}): GeneratedImagePlan {
  const cleanTitle = clipText(compactWhitespace(params.article.title), 140);
  const cleanDescription = clipText(compactWhitespace(params.article.description || ""), 220);
  const cleanComment = clipText(compactWhitespace(params.comment.text), 180);

  const altText =
    `A minimalist editorial reaction image for "${cleanTitle}": ` +
    "a small company is left holding a tax bill while a giant corporation presents an investment plan at a special pass gate.";

  return {
    caption: clipText(params.comment.headline || IMAGE_CAPTION_FALLBACK, 90),
    prompt: [
      `Create one coherent reaction image for this news story: "${cleanTitle}".`,
      cleanDescription ? `Article context: ${cleanDescription}.` : "",
      `Comment to amplify: "${cleanComment}".`,
      `Core takeaway / caption: "${clipText(params.comment.headline || cleanComment, 120)}".`,
      `Exact scene to depict: ${altText}.`,
      "Use the exact scene description above as the main composition.",
      "Use one clear visual metaphor, not a collage.",
      "Do not substitute a generic politician-vs-CEO portrait unless the scene description explicitly asks for that.",
      "Do not invent split-screen face-offs, flags, or unrelated props unless the scene description explicitly asks for them.",
      "Editorial illustration or cinematic news art, bold composition, high contrast, polished lighting.",
      "Avoid watermarks, UI chrome, screenshots, or meme text overlays unless absolutely necessary.",
      `Any visible text should be in ${params.language}.`
    ]
      .filter(Boolean)
      .join(" "),
    altText
  };
}

function buildGenerationPrompt(params: {
  article: ArticlePayload;
  comment: GeneratedComment;
  language: string;
  caption?: string;
  scene?: string;
  artDirection?: string;
}): string {
  const cleanTitle = clipText(compactWhitespace(params.article.title), 140);
  const cleanDescription = clipText(compactWhitespace(params.article.description || ""), 220);
  const cleanComment = clipText(compactWhitespace(params.comment.text), 180);
  const cleanCaption = clipText(compactWhitespace(params.caption || ""), 120);
  const cleanScene = clipText(compactWhitespace(params.scene || ""), 320);
  const cleanDirection = clipText(compactWhitespace(params.artDirection || ""), 220);

  return [
    `Create one coherent reaction image for this news story: "${cleanTitle}".`,
    cleanDescription ? `Article context: ${cleanDescription}.` : "",
    `Comment to amplify: "${cleanComment}".`,
    cleanCaption ? `Core takeaway / caption: "${cleanCaption}".` : "",
    cleanScene ? `Exact scene to depict: ${cleanScene}.` : `Exact scene to depict: ${IMAGE_SCENE_FALLBACK}`,
    cleanDirection ? `Extra art direction: ${cleanDirection}.` : "",
    "Use the exact scene description above as the main composition.",
    "Use one clear visual metaphor, not a collage.",
    "Do not substitute a generic politician-vs-CEO portrait unless the scene description explicitly asks for that.",
    "Do not invent split-screen face-offs, flags, or unrelated props unless the scene description explicitly asks for them.",
    "Editorial illustration or cinematic news art, bold composition, high contrast, polished lighting.",
    "Avoid watermarks, UI chrome, screenshots, or meme text overlays unless absolutely necessary.",
    `Any visible text should be in ${params.language}.`
  ]
    .filter(Boolean)
    .join(" ");
}

export async function analyzeArticle(params: {
  config: RuntimeConfig;
  article: ArticlePayload;
  language: string;
}): Promise<ArticleInsight> {
  const sections = await runSectionedPrompt({
    config: params.config,
    systemPrompt: [
      "You are a sharp internet culture analyst for a news-comment agent.",
      `Write all natural-language fields in ${params.language}.`,
      "Read both article text and images.",
      "Be concrete, internet-aware, and specific to this exact story.",
      "If the images are blank, generic, or not useful, say so plainly in IMAGE_FINDINGS."
    ].join(" "),
    userParts: buildArticleParts(params.article),
    sections: [
      { key: "SUMMARY", kind: "text", description: "one concise summary paragraph" },
      { key: "HUMOR_HOOKS", kind: "list", description: "2 to 6 specific humor or sarcasm hooks" },
      { key: "CORE_VIEWPOINTS", kind: "list", description: "2 to 6 core viewpoints or claims" },
      { key: "CONTROVERSIES", kind: "list", description: "2 to 6 controversy or tension points" },
      { key: "IMAGE_FINDINGS", kind: "list", description: "1 to 4 image observations" },
      {
        key: "REDDIT_SEARCH_ANGLES",
        kind: "list",
        description: "3 to 6 search angles that could find similar Reddit discussions"
      },
      { key: "AUDIENCE_LENS", kind: "text", description: "one sentence about how online audiences will read it" }
    ],
    maxOutputTokens: 1_400
  });

  const summary = sectionText(sections, "SUMMARY", SUMMARY_FALLBACK);

  return {
    summary,
    humorHooks: sectionList(sections, "HUMOR_HOOKS", 6),
    coreViewpoints: sectionList(sections, "CORE_VIEWPOINTS", 6),
    controversies: sectionList(sections, "CONTROVERSIES", 6),
    imageFindings: sectionList(sections, "IMAGE_FINDINGS", 6),
    redditSearchAngles: sectionList(sections, "REDDIT_SEARCH_ANGLES", 5),
    audienceLens: sectionText(sections, "AUDIENCE_LENS", summary)
  };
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

  const sections = await runSectionedPrompt({
    config: params.config,
    systemPrompt: [
      "You are reverse-engineering why internet comments outperform others.",
      `Write all fields in ${params.language}.`,
      "Focus on structure, compression, contrast, timing, and audience bait.",
      "Do not copy source wording or reward plagiarism."
    ].join(" "),
    userParts: [
      {
        type: "input_text",
        text: [
          `Article title: ${params.article.title}`,
          `Article summary: ${params.article.description || params.article.title}`,
          "",
          referenceBlock
        ].join("\n")
      }
    ],
    sections: [
      { key: "WINNING_PATTERNS", kind: "list", description: "2 to 6 winning structural patterns" },
      { key: "REUSABLE_MOVES", kind: "list", description: "2 to 6 reusable rhetorical moves" },
      { key: "TONE_RISKS", kind: "list", description: "1 to 4 tone or safety risks" },
      { key: "DO_NOT_COPY", kind: "list", description: "1 to 4 things that should not be copied verbatim" }
    ],
    maxOutputTokens: 1_000
  });

  return {
    winningPatterns: sectionList(sections, "WINNING_PATTERNS", 6, ["Use contrast and compression."]),
    reusableMoves: sectionList(sections, "REUSABLE_MOVES", 6, ["Turn the article into one clean visual metaphor."]),
    toneRisks: sectionList(sections, "TONE_RISKS", 6, ["Avoid copying Reddit references verbatim."]),
    doNotCopy: sectionList(sections, "DO_NOT_COPY", 6, ["Do not lift lines directly from source comments."])
  };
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

  const sections = await runSectionedPrompt({
    config: params.config,
    systemPrompt: [
      "You write original high-engagement comments for news posts.",
      `Default to ${params.language}.`,
      "Stay concise, sharp, internet-native, and specific to this exact story.",
      "Do not copy Reddit wording. Use inspiration only.",
      "Each item should be one to three sentences and optimized for replies."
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
    ],
    sections: [
      { key: "PROVOCATIVE", kind: "list", description: "1 or 2 provocative comment options" },
      { key: "ONE_LINE_SUMMARY", kind: "list", description: "1 or 2 one-line-summary comment options" },
      { key: "CLEVER_JOKE", kind: "list", description: "1 or 2 clever-joke comment options" },
      { key: "REFLECTIVE_QUESTION", kind: "list", description: "1 or 2 reflective-question comment options" }
    ],
    maxOutputTokens: 1_200
  });

  const groups: Array<{ style: string; key: string }> = [
    { style: "provocative", key: "PROVOCATIVE" },
    { style: "one-line summary", key: "ONE_LINE_SUMMARY" },
    { style: "clever joke", key: "CLEVER_JOKE" },
    { style: "reflective question", key: "REFLECTIVE_QUESTION" }
  ];

  const comments = groups.flatMap(({ style, key }) =>
    sectionList(sections, key, 2).map((text, index) => ({
      style,
      headline: `${style} ${index + 1}`,
      text,
      whyItWorks: `It uses the ${style} lane to invite replies.`,
      riskLevel: riskLevelForStyle(style)
    }))
  );

  if (comments.length) {
    return comments.slice(0, 6);
  }

  return [
    {
      style: "fallback",
      headline: "Fallback comment",
      text: COMMENT_FALLBACK,
      whyItWorks: "It gives the pipeline a usable comment even when the model format slips.",
      riskLevel: "medium"
    }
  ];
}

export async function planReactionImage(params: {
  config: RuntimeConfig;
  article: ArticlePayload;
  comment: GeneratedComment;
  language: string;
}): Promise<GeneratedImagePlan> {
  const sections = await runSectionedPrompt({
    config: params.config,
    systemPrompt: [
      "You are an art director for a reaction image that amplifies a witty news comment.",
      `Write the caption and scene description in ${params.language}.`,
      "Make the scene specific and drawable.",
      "Prefer one clean visual metaphor over multiple competing ideas."
    ].join(" "),
    userParts: [
      {
        type: "input_text",
        text: [
          `Article title: ${params.article.title}`,
          `Article summary: ${params.article.description || params.article.title}`,
          `Chosen comment style: ${params.comment.style}`,
          `Chosen comment: ${params.comment.text}`
        ].join("\n")
      }
    ],
    sections: [
      { key: "CAPTION", kind: "text", description: "one concise caption or takeaway" },
      { key: "SCENE", kind: "text", description: "one concrete scene description for the image" },
      {
        key: "ART_DIRECTION",
        kind: "text",
        description: "short art direction notes for lighting, style, and composition"
      }
    ],
    maxOutputTokens: 900
  });

  const fallback = buildFallbackImagePlan(params);
  const caption = sectionText(sections, "CAPTION", fallback.caption || IMAGE_CAPTION_FALLBACK);
  const scene = sectionText(sections, "SCENE", fallback.altText || IMAGE_SCENE_FALLBACK);
  const artDirection = sectionText(
    sections,
    "ART_DIRECTION",
    "Editorial illustration, bold composition, high contrast, polished lighting."
  );
  const prompt = buildGenerationPrompt({
    article: params.article,
    comment: params.comment,
    language: params.language,
    caption,
    scene,
    artDirection
  });

  return {
    caption,
    prompt,
    altText: scene
  };
}
