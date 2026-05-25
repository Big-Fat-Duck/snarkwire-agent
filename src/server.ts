import express from "express";
import path from "node:path";
import { z } from "zod";
import { OUTPUT_ROOT, getMissingEnv, getRuntimeConfig } from "./config.js";
import { runAgent } from "./pipeline.js";

const app = express();
const requestSchema = z.object({
  url: z.string().url(),
  language: z.string().trim().min(2).max(20).optional(),
  generateImage: z.boolean().optional(),
  autoReply: z.boolean().optional(),
  submitReply: z.boolean().optional()
});

app.use(express.json({ limit: "2mb" }));
app.use("/runs", express.static(OUTPUT_ROOT));
app.use(express.static(path.resolve(process.cwd(), "public")));

app.get("/api/health", (_req, res) => {
  res.json({
    ok: getMissingEnv().length === 0,
    missingEnv: getMissingEnv()
  });
});

app.post("/api/analyze", async (req, res) => {
  try {
    requestSchema.parse(req.body);
    const payload = requestSchema.parse(req.body);
    const result = await runAgent(payload.url, payload);
    res.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown server error.";
    res.status(500).json({ error: message });
  }
});

app.get("/{*path}", (_req, res) => {
  res.sendFile(path.resolve(process.cwd(), "public/index.html"));
});

const port = (() => {
  try {
    return getRuntimeConfig().port;
  } catch {
    return Number(process.env.PORT || 3030);
  }
})();

app.listen(port, () => {
  console.log(`SnarkWire Agent is running at http://localhost:${port}`);
});
