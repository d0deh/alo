# Free providers: what the official docs say

Checked 24 December 2026 from documentation only. Nothing here has been measured yet.
Links are relative to https://aistudio.google.com/docs unless given in full.

## Gemini

| Model | Free limit | Session | Notes |
|---|---|---|---|
| gemini-4-live-translate | 20,000 tokens/min, no daily figure | 60 min | one target language per session |
| gemini-4-live | 65,000 tokens/min | 15 min, unlimited with compression | manual turn control |
| gemini-live-1 | 20 sessions a day, 5 a minute, 5 open at once, 65,000 tokens/min | - | the pricing page says free, and a project without billing ran it on 26 December. Google's own skill still says paid only |
| gemini-transcribe-live-1 | 50,000 tokens/min | 10 min | only Arabic locale is Egyptian |
| gemini-3.5-flash-lite (text), 3.8-flash-tts | free, limits shown only in the project dashboard | - | Google suggests flash-lite for translation |

- Audio costs 25 tokens a second, so 20,000 a minute is about 13 minutes of audio per minute, before context.
- With no billing attached, passing a limit is an error (429, or socket close 1011), not a charge. This is a
  reading of /rate-limits and /billing together; no single sentence says it.
- Two directions need two sessions. Google does not document a two-way recipe.
- Browser access uses a one-use token minted on the server, with the whole setup locked into it.
- An idle socket closes after 120 seconds.
- Terms (/terms): free content may be read by human reviewers and used to improve products.

## What only live calls could answer

1. How many sessions can a free project hold open? Seven. The eighth is refused, never charged.
2. How good is it on Saudi and Gulf speech? See measurements.md. The translate model made twice as many serious mistakes as
   gemini-4-live, so its other questions (manual turns, tokens) no longer matter.
3. Does the live model hear two people in one turn? Not reliably: it left out the second in 6 of 7 clips.

## What Google's terms mean for ALO

Read at /terms, effective 23 March 2026.

- Free use lets Google staff or contractors read what is said, and asks that no personal, sensitive or
  confidential information is submitted. The app must say this before anyone speaks.
- The app may not be aimed at, or likely to be used by, anyone under 18.
- People in the EEA, Switzerland and the UK may only be offered it on a paid plan, so the free version is not
  for use there.
- The API is described as for professional or business use, "not for consumer use". It is written about the
  developer's use and does not clearly bar an app like this. That is an open question, not settled.

## Groq (free account)

- 100 requests a day per model for Whisper, the language models and the Saudi voice (Orpheus). A backup, not a
  main path. Third-party pages say 2,000 a day; the account's own limits page will settle it.
- Over the limit is an error. No browser-safe tokens, so calls go through our server.

## Cloudflare (Workers Free)

- 10,000 Neurons a day, reset at 00:00 UTC. Past that, calls fail on the Free plan. Paid accounts are billed.
- Whisper large-v3-turbo costs 46.63 Neurons a minute of audio, about 214 minutes a day if nothing else runs.
- gemma-4-26b costs roughly 4 Neurons per translated turn.
- No good Arabic voice. Starred models need a billing method and must never be used.
- Content is not used for training and is not kept.
- Whether the 10 ms CPU limit applies per message on a long socket is not documented clearly.

## In the browser

- Silero voice detection (1.25 MB, MIT) and Smart Turn v3.2 end-of-turn detection (8.7 MB, BSD-2) are small enough
  to try. Smart Turn's own Arabic score is 89.8%, with 7% cutting in wrongly.
- tiny-voca-neural Saudi voice: 27.5 MB, Apache 2.0, trained on output of undisclosed closed models.
- iOS 27 has an open bug: loudspeaker sound crackles while an echo-cancelled microphone is open (WebKit 326286).
- Speech recognition in iPhone Safari can go silent without an error after sound plays (WebKit 321436).
- Several Saudi voices are non-commercial or too large: NAMAA V2, Habibi Saudi, Replica Harf.

None of the model scores above were measured by us.

Confirmed 24 December 2026: on the Free plan, a deploy with a CPU limit was refused with
error 100328, "CPU limits are not supported for the Free plan". So passing the AI allowance fails; it cannot bill.
