import fs from "node:fs/promises";
import OpenAI from "openai";
import type { RuntimeConfig } from "../config.js";

export type ModelInputPart =
  | {
      type: "input_text";
      text: string;
    }
  | {
      type: "input_image";
      image_url: string;
    };

export interface PromptSectionSpec {
  key: string;
  kind: "text" | "list";
  description: string;
  optional?: boolean;
}

function createClient(config: RuntimeConfig): OpenAI {
  return new OpenAI({
    apiKey: config.openaiApiKey,
    baseURL: config.openaiBaseUrl
  });
}

function formatImageApiError(status: number, rawBody: string): string {
  try {
    const parsed = JSON.parse(rawBody);
    const message =
      parsed?.error?.message || parsed?.message || parsed?.error || parsed?.detail || rawBody;
    return `Image API ${status}: ${String(message).trim()}`;
  } catch {
    const compact = rawBody.replace(/\s+/g, " ").trim();
    if (!compact) {
      return `Image API ${status}: empty error body.`;
    }

    if (compact.startsWith("<!DOCTYPE") || compact.startsWith("<html")) {
      return `Image API ${status}: upstream gateway returned HTML instead of JSON.`;
    }

    return `Image API ${status}: ${compact.slice(0, 240)}`;
  }
}

function readOutputText(response: any): string {
  if (typeof response?.output_text === "string" && response.output_text.trim()) {
    return response.output_text;
  }

  const output = Array.isArray(response?.output) ? response.output : [];
  const fragments: string[] = [];

  for (const item of output) {
    const content = Array.isArray(item?.content) ? item.content : [];
    for (const part of content) {
      if (typeof part?.text === "string") {
        fragments.push(part.text);
      }
    }
  }

  return fragments.join("\n").trim();
}

function buildSectionInstructions(sections: PromptSectionSpec[]): string {
  const formatBlock = sections
    .map((section) => {
      const placeholder =
        section.kind === "list" ? "- item 1\n- item 2" : `<${section.description.toLowerCase()}>`;
      return `===${section.key}===\n${placeholder}`;
    })
    .join("\n\n");

  return [
    "Return plain text only.",
    "Do not return JSON.",
    "Do not wrap anything in markdown fences.",
    "Use exactly these section headers, in this exact order:",
    ...sections.map((section) => `- ${section.key}: ${section.description}`),
    "Follow this exact output skeleton:",
    formatBlock
  ].join("\n");
}

function extractSectionMap(raw: string, sections: PromptSectionSpec[]): Record<string, string> {
  const normalized = raw.replace(/\r\n/g, "\n").trim();
  const sectionKeys = new Set(sections.map((section) => section.key));
  const headerPattern = /^={3,}\s*([A-Z0-9_]+)\s*={3,}\s*$/gm;
  const matches = [...normalized.matchAll(headerPattern)].filter((match) =>
    sectionKeys.has(match[1] || "")
  );

  if (!matches.length) {
    return {};
  }

  const values: Record<string, string> = {};

  for (let index = 0; index < matches.length; index += 1) {
    const match = matches[index];
    const key = match[1];
    const start = (match.index ?? 0) + match[0].length;
    const end = matches[index + 1]?.index ?? normalized.length;
    values[key] = normalized.slice(start, end).trim();
  }

  return values;
}

function hasRequiredSections(
  values: Record<string, string>,
  sections: PromptSectionSpec[]
): boolean {
  return sections.every((section) => section.optional || Boolean(values[section.key]?.trim()));
}

async function requestSectionedText(params: {
  client: OpenAI;
  config: RuntimeConfig;
  systemPrompt: string;
  userParts: ModelInputPart[];
  sections: PromptSectionSpec[];
  maxOutputTokens?: number;
  retryNote?: string;
}): Promise<string> {
  const response = await params.client.responses.create({
    model: params.config.openaiModel,
    input: [
      {
        role: "system",
        content: [
          {
            type: "input_text",
            text: [
              params.systemPrompt,
              buildSectionInstructions(params.sections),
              params.retryNote || ""
            ]
              .filter(Boolean)
              .join("\n\n")
          }
        ]
      },
      {
        role: "user",
        content: params.userParts
      }
    ],
    max_output_tokens: params.maxOutputTokens ?? 1_600
  } as any);

  return readOutputText(response);
}

export async function runSectionedPrompt(params: {
  config: RuntimeConfig;
  systemPrompt: string;
  userParts: ModelInputPart[];
  sections: PromptSectionSpec[];
  maxOutputTokens?: number;
}): Promise<Record<string, string>> {
  const client = createClient(params.config);

  const firstPass = await requestSectionedText({
    client,
    config: params.config,
    systemPrompt: params.systemPrompt,
    userParts: params.userParts,
    sections: params.sections,
    maxOutputTokens: params.maxOutputTokens
  });
  const firstParsed = extractSectionMap(firstPass, params.sections);
  if (hasRequiredSections(firstParsed, params.sections)) {
    return firstParsed;
  }

  const secondPass = await requestSectionedText({
    client,
    config: params.config,
    systemPrompt: params.systemPrompt,
    userParts: params.userParts,
    sections: params.sections,
    maxOutputTokens: params.maxOutputTokens,
    retryNote:
      "Your previous answer did not follow the required section format. Rewrite the answer now using only the exact section headers above."
  });
  const secondParsed = extractSectionMap(secondPass, params.sections);
  if (hasRequiredSections(secondParsed, params.sections)) {
    return secondParsed;
  }

  const preview = secondPass || firstPass;
  throw new Error(
    `Model response did not match the required section format. Preview: ${preview.slice(0, 320)}`
  );
}

export async function tryGenerateImage(params: {
  config: RuntimeConfig;
  prompt: string;
  outputPath: string;
}): Promise<{ localPath?: string; remoteUrl?: string; error?: string }> {
  const apiKey = params.config.openaiImageApiKey || params.config.openaiApiKey;
  const baseUrl =
    params.config.openaiImageBaseUrl ||
    params.config.openaiBaseUrl ||
    "https://api.openai.com/v1";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), params.config.imageRequestTimeoutMs);

  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/images/generations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: params.config.openaiImageModel,
        prompt: params.prompt,
        n: 1,
        size: "1024x1024"
      }),
      signal: controller.signal
    });
    const rawBody = await response.text();

    if (!response.ok) {
      return {
        error: formatImageApiError(response.status, rawBody)
      };
    }

    const payload = JSON.parse(rawBody);
    const first = payload?.data?.[0];
    if (!first) {
      return { error: "Image API returned no image payload." };
    }

    if (first.b64_json) {
      await fs.writeFile(params.outputPath, Buffer.from(first.b64_json, "base64"));
      return { localPath: params.outputPath };
    }

    if (first.url) {
      return { remoteUrl: first.url };
    }

    return { error: "Image API returned an unsupported payload shape." };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return {
        error: `Image API timed out after ${Math.round(params.config.imageRequestTimeoutMs / 1000)}s.`
      };
    }

    return {
      error: error instanceof Error ? error.message : "Unknown image generation error."
    };
  } finally {
    clearTimeout(timeout);
  }
}
