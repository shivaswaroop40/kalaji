import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

// The list sent on /start and /help is written by hand. This keeps it from falling behind the router.
const src = readFileSync(fileURLToPath(new URL("../src/chat.ts", import.meta.url).href), "utf8");
const body = src.slice(src.indexOf("function help(owner: boolean)"));
const list = body.slice(0, body.indexOf("\n}\n"));

it("the list names every command the bot answers", () => {
  const router = src.slice(src.indexOf('if (text.startsWith("/start")) return this.onStart'), src.indexOf('if (text.startsWith("/")) return void'));
  const commands = [...new Set([...router.matchAll(/text(?: === |\.startsWith\()"(\/[a-z]+)"/g)].map((m) => m[1]))].filter((c) => c !== "/start");
  expect(commands.length).toBeGreaterThanOrEqual(11);
  for (const c of commands) expect(list, c).toContain(`"${c} `);
});

it("the list fits in one Telegram message and promises no calls", () => {
  expect(list.length).toBeLessThan(3800);
  expect(list).toContain("never your audio");
  expect(list).toContain("can't make, join or record a call");
});
