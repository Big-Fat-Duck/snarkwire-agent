import { runAgent } from "./pipeline.js";

function printUsage(): void {
  console.log(`
Usage:
  npm run cli -- analyze "<url>" [--lang=zh-CN] [--image] [--auto-reply] [--submit]
`);
}

function flagValue(args: string[], prefix: string): string | undefined {
  const match = args.find((item) => item.startsWith(`${prefix}=`));
  return match?.slice(prefix.length + 1);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (!args.length || args.includes("--help") || args.includes("-h")) {
    printUsage();
    return;
  }

  const command = args[0];
  if (command !== "analyze") {
    printUsage();
    throw new Error(`Unknown command: ${command}`);
  }

  const url = args.find((item, index) => index > 0 && !item.startsWith("--"));
  if (!url) {
    printUsage();
    throw new Error("Missing URL.");
  }

  const result = await runAgent(url, {
    language: flagValue(args, "--lang"),
    generateImage: args.includes("--image") ? true : undefined,
    autoReply: args.includes("--auto-reply"),
    submitReply: args.includes("--submit")
  });

  console.log(
    JSON.stringify(
      {
        runId: result.runId,
        title: result.article.title,
        comments: result.comments.map((item) => ({
          style: item.style,
          text: item.text
        })),
        runDir: result.runDir
      },
      null,
      2
    )
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
