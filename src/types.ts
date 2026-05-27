export interface SourceImage {
  index: number;
  sourceUrl: string;
  localPath: string;
  previewPath: string;
  mimeType: string;
  dataUrl: string;
}

export interface ArticlePayload {
  url: string;
  host: string;
  title: string;
  description: string;
  byline?: string;
  publishedAt?: string;
  contentText: string;
  contentHtml: string;
  imageUrls: string[];
  images: SourceImage[];
}

export interface ArticleInsight {
  summary: string;
  humorHooks: string[];
  coreViewpoints: string[];
  controversies: string[];
  imageFindings: string[];
  redditSearchAngles: string[];
  audienceLens: string;
}

export interface ReferenceComment {
  subreddit: string;
  postTitle: string;
  body: string;
  score: number;
  replies: number;
  permalink: string;
  reason: string;
}

export interface PatternSummary {
  winningPatterns: string[];
  reusableMoves: string[];
  toneRisks: string[];
  doNotCopy: string[];
}

export interface GeneratedComment {
  style: string;
  headline: string;
  text: string;
  whyItWorks: string;
  riskLevel: "low" | "medium" | "high";
}

export interface GeneratedImagePlan {
  caption: string;
  prompt: string;
  altText: string;
}

export interface GeneratedImageAsset {
  prompt: string;
  localPath?: string;
  previewPath?: string;
  remoteUrl?: string;
  error?: string;
}

export interface ImageJobStatus {
  requested: boolean;
  state: "pending" | "ready" | "error" | "skipped";
  message: string;
  startedAt?: string;
  completedAt?: string;
}

export interface ReplyAttempt {
  attempted: boolean;
  submitRequested: boolean;
  submitted: boolean;
  commentFieldFound: boolean;
  submitButtonFound: boolean;
  screenshotPath?: string;
  screenshotPreviewPath?: string;
  notes: string[];
}

export interface AgentResult {
  runId: string;
  runDir: string;
  runWebPath: string;
  createdAt: string;
  language: string;
  article: ArticlePayload;
  insight: ArticleInsight;
  redditQueries: string[];
  redditReferences: ReferenceComment[];
  patternSummary: PatternSummary;
  comments: GeneratedComment[];
  imagePlan?: GeneratedImagePlan;
  generatedImage?: GeneratedImageAsset;
  imageJob?: ImageJobStatus;
  replyAttempt?: ReplyAttempt;
}

export interface AgentRunOptions {
  language?: string;
  generateImage?: boolean;
  autoReply?: boolean;
  submitReply?: boolean;
}
