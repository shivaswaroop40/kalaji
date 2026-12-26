export interface Env {
  CHAT: DurableObjectNamespace;
  IP_LIMIT: RateLimit; // per visitor, on everything that is not Telegram
  CHAT_LIMIT: RateLimit; // per Telegram chat

  // Secrets (wrangler secret put …)
  SARVAM_API_KEY: string;
  TELEGRAM_BOT_TOKEN: string;
  WEBHOOK_SECRET: string; // Telegram sends this back in a header on every update
  SETUP_CODE: string; // "/start <code>" makes a chat the owner of this copy

  // Plain settings (wrangler.toml)
  HOME_TZ: string;
  THEIR_TZ: string;
  PUBLIC_DEMO?: string; // "true" lets anyone run /demo with the invented family
  PUBLIC_OPEN?: string; // "true" lets anyone use the whole bot for their own family, within the guest limits below
  GUEST_MEMO_CAP?: string; // notes a guest may send in a day
  GUEST_TURN_CAP?: string; // messages and button taps a guest may send in a day
  DAILY_PUBLIC_CAP?: string; // calls to Sarvam across all guests, per day
  GUEST?: string; // set by a chat's own store while it serves someone other than the owner; not a setting
  DAILY_MEMO_CAP?: string;
  DAILY_DEMO_CAP?: string; // demos started by people other than the owner, per day
  DAILY_GLOBAL_CAP?: string; // calls to Sarvam across everyone, per day
  WEEKLY_AGENT_ID?: string; // the Sarvam Managed Agent asked, on Sunday, which one matter to raise first (scripts/agent.mjs makes it)
  TTS_MODEL?: string;
  TTS_SPEAKER?: string;
  TTS_PACE?: string;
}

export function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
