import fs from "node:fs/promises";
import OpenAI from "openai";
import { z } from "zod";
import type { RuntimeConfig } from "../config.js";
import { extractJsonString } from "./utils.js";

export type ModelInputPart =
  | {
      type: "input_text";
      text: string;
    }
  | {
      type: "input_image";
      image_url: string;
    };

function createClient(config: RuntimeConfig): OpenAI {
  return new OpenAI({
    apiKey: config.openaiApiKey,
    baseURL: config.openaiBaseUrl
  });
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

export async function runStructuredPrompt<T>(params: {
  config: RuntimeConfig;
  schema: z.ZodType<T>;
  systemPrompt: string;
  userParts: ModelInputPart[];
  maxOutputTokens?: number;
}): Promise<T> {
  const client = createClient(params.config);
  const response = await client.responses.create({
    model: params.config.openaiModel,
    input: [
      {
        role: "system",
        content: [
          {
            type: "input_text",
            text: `${params.systemPrompt}\nReturn strict JSON only. Do not wrap it in markdown fences.`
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

  const raw = readOutputText(response);
  const parsed = JSON.parse(extractJsonString(raw));
  return params.schema.parse(parsed);
}

export async function tryGenerateImage(params: {
  config: RuntimeConfig;
  prompt: string;
  outputPath: string;
}): Promise<{ localPath?: string; remoteUrl?: string; error?: string }> {
  try {
    const client = createClient(params.config);
    const response = await client.images.generate({
      model: params.config.openaiImageModel,
      prompt: params.prompt,
      size: "1024x1024"
    } as any);

    const first = response.data?.[0];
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
    return {
      error: error instanceof Error ? error.message : "Unknown image generation error."
    };
  }
}
