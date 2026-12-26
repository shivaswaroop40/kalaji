// Creates the Sarvam Managed Agent that Kalaji asks, on Sunday, which one matter to raise first.
// The agent lives on Sarvam; this repository holds its instructions (agent/AGENT.md) and settings (agent/agent.json).
//
//   SARVAM_API_KEY=... node scripts/agent.mjs            create it, deploy it, print its id
//   SARVAM_API_KEY=... node scripts/agent.mjs <agentId>  ask an existing one a sample question
//
// Put the id it prints in wrangler.toml as WEEKLY_AGENT_ID.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

const BASE = "https://chat.sarvamclaw.sarvam.ai";
const key = process.env.SARVAM_API_KEY;
if (!key) throw new Error("SARVAM_API_KEY is not set");
// Managed Agents takes the same key as the rest of Sarvam, as a bearer token and with this origin header.
const headers = { Authorization: `Bearer ${key}`, "X-Panja-Origin": "managed_agents", "content-type": "application/json" };

async function call(method, path, body) {
  const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  if (!res.ok) throw new Error(`${method} ${path} returned ${res.status}: ${text.slice(0, 400)}`);
  return json ?? text;
}

let agentId = process.argv[2];
if (!agentId) {
  const settings = JSON.parse(readFileSync(new URL("../agent/agent.json", import.meta.url), "utf8"));
  const made = await call("POST", "/v2/agents", { name: "kalaji-weekly", instructions: readFileSync(new URL("../agent/AGENT.md", import.meta.url), "utf8"), model: settings.model });
  agentId = made.id ?? made.data?.id;
  console.log("created", JSON.stringify(made).slice(0, 500));
  const version = await call("POST", `/v2/agents/${agentId}/versions`, { note: "first version" });
  console.log("version", JSON.stringify(version).slice(0, 300));
  const live = await call("POST", `/v2/agents/${agentId}/deploy`, { version: version.version ?? version.data?.version ?? 1 });
  console.log("deployed", JSON.stringify(live).slice(0, 300));
}

// One sample turn, with invented matters and no names.
const session = await call("POST", "/v1/conversations", { agentId });
const sessionId = session.id ?? session.data?.id;
const started = Date.now();
const turn = await call("POST", "/v1/responses", {
  id: sessionId, agentId, stream: false,
  message: { id: randomUUID(), role: "user", parts: [{ type: "text", text: "1. vegetable garden, a question due in 6 days\n2. heart check-up that was skipped, due tomorrow\n3. new job, started last week" }] },
});
console.log("turn", JSON.stringify(turn).slice(0, 400));
const responseId = turn.id ?? turn.responseId ?? turn.data?.id ?? turn.response?.id;
for (let i = 0; i < 30; i++) {
  await new Promise((r) => setTimeout(r, 1500));
  const got = await call("GET", `/v1/conversations/${sessionId}/responses/${responseId}`);
  const status = got.status ?? got.data?.status;
  if (status && status !== "in_progress") {
    console.log("answer after", Date.now() - started, "ms:", JSON.stringify(got).slice(0, 900));
    break;
  }
}
console.log("agent id:", agentId, "session:", sessionId);
