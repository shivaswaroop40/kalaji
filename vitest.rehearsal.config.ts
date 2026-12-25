import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// `npm run rehearse`: plays scripted conversations through the real bot logic and the real
// Sarvam models, with Telegram and Cloudflare stood in for. It spends API credits, so it is
// kept out of `npm test`.
export default defineConfig({
  resolve: { alias: { "cloudflare:workers": fileURLToPath(new URL("./test/rehearsal/workers-stub.ts", import.meta.url)) } },
  test: { include: ["test/rehearsal/*.live.ts"], testTimeout: 600_000, fileParallelism: false },
});
