# ಕಾಳಜಿ · Kalaji

*Kalaji* is Kannada for care.

You tell it once about someone: "Amma's test results come Thursday." On Thursday it reminds you, with the question to ask and a message ready to send in your language. A few hours later it asks you how it went.

It is a Telegram bot. You talk to it by voice note, in Kannada, Hindi, Tamil, Telugu, English or any mix of them.

Built for the Sarvam AI Year-End Hackathon, track **Call Family More**.

- Site: https://kalaji.dev
- One-minute demo: https://t.me/kalaji_sarvam_bot?start=demo (an invented family; the public bot does nothing else)

## What it does

| You | Kalaji |
|---|---|
| Send a voice note about someone | Saves it and tells you when it will remind you. Undo and Change sit under the message. |
| Do nothing | On the day, after the appointment is over: a spoken reminder, the question to ask, and a WhatsApp message drafted in your language. |
| Call or message them | Asks "ಹೇಗಾಯ್ತು?" (how did it go?) and keeps what you say for next time. |
| Say "calling Amma" | A short spoken briefing: what is open with her, and what she said last time. |
| Mention that someone is simply fine | Keeps it as a note with no reminder, and says it back before your next call. |
| Forward a message someone sent you | Reads it as their words and picks out what to follow up. |
| Reply "tomorrow evening" to a reminder | Moves it. |
| Mention a birthday | Brings it back every year. |
| Wait for Sunday | A spoken summary of the week: who you heard about, what is coming, who has gone quiet. |

Commands: `/people`, `/week`, `/brief <name>`, `/city <place>`, `/demo`, `/forget`.

## Sarvam models

| Model | Job |
|---|---|
| `saaras:v4` | Transcribes the voice note. It copes with Kannada and English in one sentence, and reports which language was spoken. When it is unsure of the language, its English rendering of the same audio is used alongside. |
| `sarvam-105b` | Pulls out who the memo is about, what is happening and when. Also applies corrections ("it's on Friday", "call me ನೀನು"). |
| `sarvam-prism` | Scores whether an item needs a follow-up at all, so "Thatha is fine" is never saved. |
| `mayura:v1` | Puts the question and the drafted message into the language you spoke. |
| `bulbul:v3` | Speaks the reminder, the briefing and the weekly summary. |

Some things are done in code on purpose. Dates the model gets wrong are corrected afterwards (`settleDate` in `src/time.ts`): a bare "Monday" is the coming Monday, and a day already past carries no date. The words of a reminder are fixed sentences filled with what you confirmed, then translated. An earlier version let the model write them freely and it invented an operation that had not happened. For the same reason an entry is dropped when none of its words appear in what you said (`grounded` in `src/sarvam.ts`).

## How it is built

```
Telegram  →  Cloudflare Worker  →  one Durable Object per chat  →  Sarvam
             (src/index.ts)        (src/chat.ts, SQLite + one alarm)
```

- `src/index.ts`: the webhook. Checks Telegram's secret header, accepts private chats only, applies rate limits.
- `src/chat.ts`: everything one person's Kalaji knows and does. Each chat has its own SQLite database. A single alarm is the clock: it works through incoming messages, sends the reminders that are due and asks how they went.
- `src/sarvam.ts`: every call to Sarvam.
- `src/time.ts`: time zones, choosing an hour when both people are awake, date corrections.
- `src/ogg.ts`: splits long voice notes, because one transcription request takes at most 30 seconds.
- `site/`: the landing page.

## Run your own copy

You need a Cloudflare account, a Sarvam API key and a Telegram bot token from [@BotFather](https://t.me/BotFather).

```sh
npm install
npx wrangler login

npx wrangler secret put SARVAM_API_KEY
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put WEBHOOK_SECRET   # any long random string
npx wrangler secret put SETUP_CODE       # any long random string

npx wrangler deploy
```

Before deploying, take the `routes` lines out of `wrangler.toml` (they point at this project's own domain) or replace them with yours.

Point Telegram at the Worker, using the address `wrangler deploy` printed:

```sh
curl "https://api.telegram.org/bot<TOKEN>/setWebhook" \
  -d url="https://<your-worker>.workers.dev/tg" \
  -d secret_token="<WEBHOOK_SECRET>" \
  -d 'allowed_updates=["message","callback_query"]'
```

Open `https://t.me/<your_bot>?start=<SETUP_CODE>`. The first chat to do this owns the bot; the link stops working for anyone else. Then send `/city Stockholm` (your own city) and a voice note.

`npm test` runs the tests. `npm run check` type-checks.

`npm run rehearse` plays eleven scripted conversations through the real bot code and the real Sarvam models, with Telegram and Cloudflare stood in for, and writes each one out as a transcript in `rehearsal-out/`. It moves the clock forward itself, so a reminder due tomorrow arrives at once. It needs `.dev.vars` and spends API credits.

Settings are in `wrangler.toml`: your time zone and theirs, the voice and its pace, the daily limits.

## Privacy

- The audio of a voice note is held in memory while it is transcribed and is never stored.
- What is stored is what Kalaji tells you it saved: a name, a matter, a date, a question, and what you said happened. It lives in the Durable Object of your chat. `/forget` deletes all of it.
- Kalaji messages nobody but you. The WhatsApp button opens WhatsApp on your phone with a draft; you send it.
- It is not end-to-end encrypted. Your words go to Sarvam to be transcribed and understood, and Telegram carries the messages.
- A deployment answers one person. Everyone else gets silence. Setting `PUBLIC_DEMO = "true"` lets others run `/demo`, which uses an invented family and stores nothing about real people.

## Limits

Per chat: 20 messages a minute, 200 memos a day, voice notes up to three minutes. Across the deployment: 4,000 calls to Sarvam a day. The numbers are in `wrangler.toml` and `src/chat.ts`.

## Known rough edges

- Kannada wording is written by hand. Other languages are machine-translated and some button labels read awkwardly.
- `/people`, `/help` and the command replies are in English.
- A recurring date in a month with fewer days lands on the 28th.

## About the timeline

The hackathon opened on 25 December 2026 (IST). I started prototyping two days earlier, on the 23rd, so the first commit here already contains a working bot. Everything after that commit was written during the hackathon.

## Licence

MIT
