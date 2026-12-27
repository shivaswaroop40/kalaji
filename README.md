<p align="center"><img src="site/logo-640.png" width="84" alt=""></p>

<h1 align="center">ಕಾಳಜಿ · Kalaji</h1>

<p align="center">
  <i>Kalaji</i> (kaa-Luh-jee) is Kannada for care.<br>
  Tell it once about someone at home. It reminds you to ask, and later it asks you how it went.
</p>

<p align="center">
  <a href="https://kalaji.dev"><b>Site</b></a> ·
  <a href="https://kalaji.dev/demo"><b>Demo</b></a> ·
  <a href="demo/kalaji-demo.mp4"><b>Video, 2:30</b></a> ·
  <a href="https://t.me/kalaji_sarvam_bot?start=demo"><b>Try it in Telegram</b></a>
</p>

[![kalaji.dev: the question “ಹೇಗಾಯ್ತು?”, how did it go, above a voice note about Amma's test results](demo/kalaji-demo.jpg)](https://kalaji.dev)

Built for the Sarvam AI Year-End Hackathon, track **Call Family More**. It is for people who live away from their family and call home.

After a call home you send Kalaji a voice note, the way you speak at home: "ಅಮ್ಮನ test results Thursday ಬರುತ್ತೆ." On Thursday, at an hour when you are both awake, it tells you what to ask and has a message ready to send in your language. A few hours later it asks you how it went, and keeps your answer for the next call.

It is a Telegram bot, and it is not on the call: it does not make, join or record calls, and only gets what you send it in the chat. You talk to it by voice note, in Kannada, Hindi, Tamil, Telugu, English or any mix of them. It listens in all 22 scheduled languages of India and English, and speaks in eleven of them (the list is under [More](#more)).

**Why it needs Sarvam.** A sentence at home is half Kannada and half English. Sarvam's models take that sentence as it is spoken, work out who it is about and when, and answer aloud in the same language. Without them this would be an English reminder bot, and nobody in the family talks like that.

**Why I built it.** I live in Stockholm and my family is in India. We speak Kannada with English mixed in. I built Kalaji for the minute after I hang up: I tell it what is coming up at home, and it makes sure I ask about it.

## What it does

| You | Kalaji |
|---|---|
| Send a voice note about someone | Saves it and says when it will remind you. Undo and Change sit under the message. |
| Do nothing | On the day: a spoken reminder, the question to ask, and a WhatsApp message drafted in your language. |
| Call or message them | Asks "ಹೇಗಾಯ್ತು?" (how did it go?) and keeps what you say for next time. |
| Say "calling Amma" | A short spoken briefing: what is open with her, and what she said last time. |
| Mention good news: "Thatha has started a garden" | One question, a week later. |
| Say who told you: "Akka said Appa skipped his check-up" | Kept under Appa. The question for Appa does not mention Akka. |
| Answer with something new: "the doctor changed her tablets" | One question about the tablets a week later, and no more. |
| Say "Ajji has ten BP tablets left, one every night" | Counts the days and asks three days before they run out: "Have you got the next strip?" |
| Say when a bill or a premium is due, or send a photo of the bill | Says what it is, how much and by when. Asks three days before, and again on the day, until you say it is paid. |
| Wait for Sunday | The week, spoken: the one thing to ask about first, and who has gone quiet. |

The [demo](https://kalaji.dev/demo) replays real runs of the bot with an invented family, in the bot's own words and voice. Kannada, Hindi, Tamil, Telugu and Malayalam follow one voice note from start to finish. [English](https://kalaji.dev/demo?lang=en) shows the last four rows of this table.

<details>
<summary><b>Everything else it does, and the commands</b></summary>

| You | Kalaji |
|---|---|
| Send a photo of a printed prescription or a pharmacy bill | Lists each medicine with the day it lasts until, and asks three days before each one runs out. |
| Say who is seeing to it: "Akka said she'll pay Appa's premium" | Keeps it under Appa. The question it gives you is for Akka. |
| Have a doctor's visit coming up for someone | The day before, lists what you noted about them these weeks that the doctor should hear. Nothing noted, nothing sent. |
| Send `/month` | What falls due at home this month, by person: bills, premiums, tablets, appointments. On the first Sunday of a month it is part of the weekly summary. |
| Mention that someone is simply fine | Keeps it as a note with no reminder, and says it back before your next call. |
| Forward a message someone sent you | Reads it as their words and picks out what to follow up. |
| Send a long voice note, up to five minutes | Writes it out whole, without the "um"s, and picks out each person and matter in it. |
| Reply "tomorrow evening" to a reminder | Moves it. |
| Mention a birthday | Brings it back every year. |
| Tap 📅 under anything it saved | Sends a calendar file that Apple Calendar and Android open, and a Google Calendar link. |
| Send `/link Amma` | Puts a button on Amma's reminders that opens your Telegram chat with her, or your WhatsApp chat if you give her number. The call button is one tap from there. |

Commands: `/people`, `/threads`, `/week`, `/month`, `/brief <name>`, `/link <name>`, `/unlink <name>`, `/city <place>`, `/theircity <place>`, `/language`, `/demo`, `/forget`, `/help`. `/start` and `/help` list all of them, with everything else the bot does.

A bot cannot place a call, and no link can start a WhatsApp call, so the buttons open the chat and stop there. A bot also never sees your contacts: it gets the one person you pick, or the one number you type.

</details>

## Sarvam models

Nine Sarvam products, one job each.

| Product | Job |
|---|---|
| `saaras:v4` | Transcribes the voice note, Kannada and English in one sentence. |
| `sarvam-105b` | Works out who the note is about, what is happening and when. |
| `sarvam-prism` | Scores whether something needs a follow-up at all. |
| `mayura:v1`, `sarvam-translate:v1` | Put the question into the language you spoke. |
| `bulbul:v3` | Speaks the reminder, the briefing and the weekly summary. |
| Dictate | Writes out a long voice note in one piece. |
| Document AI | Reads a photo of a bill or a printed prescription. |
| Token Factory (`gemma4`) | Steps in when Sarvam 105B does not answer. |
| Managed Agents | On Sunday, picks the one thing to ask about first. It is never given a name. |

<details>
<summary><b>How each one is used, and what is left to code</b></summary>

| Model | Job |
|---|---|
| `saaras:v4` | Transcribes the voice note. The names you have used before go along as key terms, so Amma is heard as Amma the next time too. It copes with Kannada and English in one sentence, and reports which language was spoken. When it is unsure of the language, its English rendering of the same audio is used alongside. |
| `sarvam-105b` | Pulls out who the memo is about, what is happening and when. Also applies corrections ("it's on Friday", "call me ನೀನು"). |
| `sarvam-prism` | Scores whether an item needs a follow-up at all, so "Thatha is fine" stays a note. It also scores whether a piece of good news is something that goes on (a garden, a new job) and so is worth one question a week later. |
| `mayura:v1` | Puts the question and the drafted message into the language you spoke, the everyday way, with the English words people mix in. |
| `sarvam-translate:v1` | Does the same for the twelve languages Mayura does not cover. |
| `bulbul:v3` | Speaks the reminder, the briefing and the weekly summary. |
| Dictate (`dictate-v1`) | Writes out a voice note longer than half a minute in one piece. Saaras takes thirty seconds at a time, so a long note used to be cut mid-sentence. |
| Document AI | Reads the words on a photo of a bill or a payment notice. Sarvam 105B then picks out what is to be paid, the amount and the last day. An amount that is not printed on the paper is dropped, and the name printed on the bill is never taken as the person: that comes from your caption, or Kalaji asks. A printed prescription or a pharmacy bill is read the same way: each medicine, its dose and for how many days. How long it lasts is counted in code from the date on the paper, and a medicine with no dose printed is listed and not counted. Anything else is turned away. |
| Token Factory (`gemma4`) | An open model on the same endpoint, asked when Sarvam 105B is unreachable or twice gives no answer, so a note is not lost to a bad minute. |
| Managed Agents (the code side of Sarvam's Cowork agent platform) | An agent hosted by Sarvam, defined in `agent/AGENT.md` and `agent/agent.json`. On Sunday, when several things are open, it is asked which one to raise first. It gets the matters and their days, never a name, answers with a number, and its session is deleted straight after. |

Some things are done in code on purpose. Dates the model gets wrong are corrected afterwards (`settleDate` in `src/time.ts`): a bare "Monday" is the coming Monday, and a day already past carries no date. A date said in full ("the eighth of January") is kept as said, even when it lies weeks ahead. The words of a reminder are fixed sentences filled with what you confirmed, then translated. An earlier version let the model write them freely and it invented an operation that had not happened. For the same reason an entry is dropped when none of its words appear in what you said (`grounded` in `src/sarvam.ts`).

</details>

## Privacy

- Kalaji does not make, join or record calls. It only gets what you send it in the chat.
- It keeps text, never audio and never a photo. `/forget` deletes all of it, and it messages nobody but you.
- It is not end-to-end encrypted. Your words go to Sarvam and are kept on Cloudflare.

<details>
<summary><b>Privacy in full</b></summary>

- The audio of a voice note is held in memory while it is transcribed and is never stored. A note longer than half a minute is handed to Sarvam Dictate as a job, and Kalaji deletes that job as soon as it has the text.
- A photo of a bill or a prescription goes to Sarvam Document AI to be read and is never stored. Kalaji keeps what the bill is, the amount and the due day, or the medicine names and the day each runs out.
- The day before a doctor's visit, the notes kept about that person go to Sarvam 105B, which answers with numbers only. The notes are shown to you in the words they were kept in.
- What is stored is what Kalaji tells you it saved: a name, a matter, a date, a question, and what you said happened. It lives in the Durable Object of your chat. `/forget` deletes all of it.
- Kalaji messages nobody but you. The WhatsApp button opens WhatsApp on your phone with a draft; you send it.
- A Telegram account or phone number you link to a person is stored with the rest and deleted by `/unlink` or `/forget`. It is used only to build that person's button.
- On Sunday, when several things are open, their titles and days go to a Sarvam Managed Agent to pick one. No names are sent, and Kalaji deletes the agent's session as soon as it has the answer.
- It is not end-to-end encrypted. Your words go to Sarvam to be transcribed and understood, and Telegram carries the messages.
- A deployment has one owner. By default everyone else gets silence. Setting `PUBLIC_DEMO = "true"` lets others run `/demo`, which uses an invented family and stores nothing about real people. Setting `PUBLIC_OPEN = "true"` lets anyone use the whole bot for their own family, within the guest limits below; what they tell it is stored in the same way as the owner's, each chat in its own Durable Object. The bot at `@kalaji_sarvam_bot` is open in this way for the hackathon.

</details>

## More

<details>
<summary><b>Languages</b></summary>

| | Languages | What works |
|---|---|---|
| Full | Kannada, Hindi, Tamil, Telugu, Malayalam, Marathi, Bengali, Gujarati, Punjabi, Odia, English | Voice notes in, spoken reminders out, everyday wording. |
| Text | Assamese, Urdu, Nepali, Konkani, Kashmiri, Sindhi, Sanskrit, Santali, Manipuri, Bodo, Maithili, Dogri | Voice notes in. Reminders arrive as text, because Bulbul has no voice for these yet, and Kalaji's own phrases come from Sarvam Translate, which writes formally. |

Kalaji answers in the language you last used. `/language Konkani` keeps it in one; `/language auto` goes back. Typed text in the languages that share Devanagari cannot be told apart from Hindi or Marathi, so for those use `/language` or a voice note.

Days and times are written in code, never by a model and never through translation (`src/when.ts`): "ನಾಳೆ ಮಧ್ಯಾಹ್ನ 12:15ಕ್ಕೆ", "कल शाम 6 बजे", "on Monday at 12:15 pm". Kannada, Hindi, Tamil and Telugu are composed by hand; ten more take their month, weekday and today/tomorrow words from CLDR; the remaining eight show dates in English.

</details>

<details>
<summary><b>How it is built</b></summary>

```
Telegram  →  Cloudflare Worker  →  one Durable Object per chat  →  Sarvam
             (src/index.ts)        (src/chat.ts, SQLite + one alarm)
```

- `src/index.ts`: the webhook. Checks Telegram's secret header, accepts private chats only, applies rate limits.
- `src/chat.ts`: everything one person's Kalaji knows and does. Each chat has its own SQLite database. A single alarm is the clock: it works through incoming messages, sends the reminders that are due and asks how they went.
- `src/sarvam.ts`: every call to Sarvam.
- `src/time.ts`: time zones, choosing an hour when both people are awake, date corrections.
- `src/when.ts`: a day and a time in words, per language.
- `src/names.ts`: checks the spelling of a Kannada name against the letters the speaker used, and rewrites it when the two disagree. In every other script the model's spelling is kept.
- `src/calendar.ts`: the calendar file and the Google Calendar link.
- `src/phone.ts`: checks a phone number before it goes into a WhatsApp link.
- `agent/` and `scripts/agent.mjs`: the instructions and settings of the Sarvam Managed Agent behind the Sunday summary, and the script that creates it.
- `src/ogg.ts`: splits a long voice note into pieces of under 30 seconds for Saaras, for when Dictate cannot take it whole.
- `site/`: the landing page and the demo page, with the voice clips they play.
- `demo/`: the demo video and the picture at the top of this page.
- `test/`: quick checks of the code (`npm test`), and under `test/rehearsal/` the scripted conversations (`npm run rehearse`).

</details>

<details>
<summary><b>Run your own copy, and the tests</b></summary>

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

Optional: `SARVAM_API_KEY=... node scripts/agent.mjs` creates the agent that picks one thing to ask about first on Sunday. Put the id it prints in `wrangler.toml` as `WEEKLY_AGENT_ID` and deploy again. Without it the summary has no such line; nothing else changes.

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

`npm run rehearse` plays forty-seven scripted conversations through the real bot code and the real Sarvam models, with Telegram and Cloudflare stood in for, and writes each one out as a transcript in `rehearsal-out/`. It moves the clock forward itself, so a reminder due tomorrow arrives at once. It needs `.dev.vars` and spends API credits.

Settings are in `wrangler.toml`: your time zone and theirs, the voice and its pace, the daily limits.

</details>

<details>
<summary><b>Limits</b></summary>

The owner: 20 messages a minute, 200 memos a day, voice notes up to five minutes.

A guest on an open copy: 20 messages a minute, 60 messages and 8 notes a day, three demos a day, voice notes up to a minute and a half. A guest is taken to be in India until they send `/city`.

Across the deployment: 1,500 calls to Sarvam a day, of which guests may use 500. Reminders that are already promised are sent even when the guests' share is used up. The numbers are in `wrangler.toml` and `src/chat.ts`.

</details>

<details>
<summary><b>Known rough edges</b></summary>

- Kannada wording is written by hand. Other languages are machine-translated and some button labels read awkwardly. In the twelve text-only languages the wording is formal and has not been read by a native speaker.
- Several reminders due at the same time arrive as separate messages.
- A bare ten-digit number given to `/link` is read as Indian when your people are on India time. Kalaji says the number back as it saved it; write the country code to be sure.
- Typed text in a language Sarvam's detector cannot name (Nepali, Konkani, Kashmiri and others) is answered in the language last spoken or pinned. `/language` pins one.
- When a memo gives one person two matters and a day for only one of them, the reminder is named after the one with the day.
- The calendar file and the call buttons have been checked against the formats' rules and in scripted runs, not yet on every phone.
- `/people`, `/help` and the command replies are in English.
- A recurring date in a month with fewer days lands on the 28th.

</details>

## About the timeline

The hackathon opened on 25 December 2026 (IST). I started prototyping two days earlier, on the 23rd, so the first commit here already contains a working bot. Everything after that commit was written during the hackathon.

## Licence

MIT
