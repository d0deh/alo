# ALO ألو

A voice translator for two people sharing one phone. One speaks Arabic, the other English, and nobody has to press a button to take a turn.

![A conversation in ALO: the Arabic half on top, the English half below, and a telephone cord between them](docs/images/conversation.png)

"ألو" is what you say in Arabic when you pick up the phone. That is why the line between the two people is a telephone cord: it winds into loops when someone talks, and the loops carry the words across.

| | | |
|---|---|---|
| ![First screen, with the top half turned to face the other person](docs/images/start.png) | ![Mid conversation with the phone lying flat between two people](docs/images/face-to-face.png) | ![The Arabic side near you, in dark mode](docs/images/dark.png) |
| The first screen | Lying flat between two people | Arabic side near you, dark mode |

The screenshots are the real app with a made-up conversation, so the translations in them are written by hand.

## What it does

- Listens the whole time, works out who is speaking which language, and says the translation aloud.
- Keeps listening while a translation plays, so you can talk over it and your sentence comes next.
- Turns the far half of the screen upside down, so the phone can lie on a table between you.
- Waits longer for people who pause to think.
- Falls back to other services when the main one fails, and says so when the translation may be less accurate.
- Has four colour pairs, light and dark, two voices, and a choice of how long to wait.

It is a web app with no runtime npm packages: TypeScript in the browser and one small Cloudflare Worker.

## How it works

```mermaid
flowchart LR
  mic[Microphone] --> vad[Voice detector<br>in the browser]
  vad --> turn[Has this person<br>finished?]
  mic --> live[Gemini Live<br>two connections]
  turn --> live
  live --> line[Playback and screen]
  live -. if it fails .-> backup[Worker: Gemini Flash-Lite,<br>then Cloudflare AI]
  backup --> line
```

The browser talks to Google directly, using a pass from the Worker that lasts minutes and has all its settings locked in. The API key stays on the server. The Worker also checks the passcode, counts usage against the free limits, and runs the backups. It never logs audio, words or keys.

| Folder | What is in it |
|---|---|
| `src/listening` | The voice detector, and the rules for when a turn is over |
| `src/conversation` | Turns, drafts, and who gets to speak next |
| `src/sound` | Microphone, resampling, and one continuous line of playback |
| `src/screen` | The two halves, the cord (WebGL2, with a flat fallback) and the settings |
| `src/server` | The Worker: passcode, passes, limits, backups |
| `bench` | The scripts behind the measurements |

## The interesting problems

**Knowing when someone has finished.** In my earlier translator, waiting for 0.6 seconds of quiet cut the speaker off in 115 of 222 test turns with a pause in them. For ALO I tried a dedicated end-of-turn model, but on real Gulf, Najdi and Hijazi speech it could hardly tell a pause from an ending, so I dropped it. ALO now waits 1.6 seconds, or a bit more than the longest pause that person has already made in this turn, up to 2.2 seconds.

**Being wrong about that without losing words.** Two connections hear every turn. ALO asks one of them at a pause. If the person carries on, that answer is thrown away and the other connection, which heard everything, continues.

**Two people in one turn.** The live model translates one person per turn, so a quick reply could vanish. A second listener now checks turns where someone spoke again after a pause. In a simulation of people answering at once, 122 of 502 words were lost without it, and none with it.

**Arabic heard as Spanish.** Short Arabic clips were sometimes taken for Spanish, German or Japanese. Telling Google to expect only the two languages cut serious mistakes in Arabic from 15% to 9% on practice clips.

**The iPhone that kept interrupting itself.** On my iPhone the built-in voice takes the microphone away. ALO stopped the voice to get the microphone back, started the sentence again, lost the microphone again, and so on. Now it lets the voice finish first. I reproduced the loop in Chrome and it is gone there, but I have not confirmed the fix on the phone yet.

**Phone numbers inside Arabic.** In right-to-left text, 248-555-0171 gets drawn as 0171-555-248. Long numbers are now kept in their own left-to-right piece, and a browser test checks where each digit lands on the screen.

## What I measured

The main test was 165 recordings, run once through the real app code and the real Google service. Two separate AI judges scored the translations without knowing what made them.

| | Target | Result |
|---|---|---|
| Serious translation mistakes | 12% or less | 13 of 163 (8.0%) |
| Last word to first sound, typical | 2.0 s or less | 1.87 s |
| The same, slowest 1 in 10 | 3.5 s or less | 2.9 s |

After that I shortened the wait. Typical time went from 1.86 to 1.65 seconds on 26 practice clips, and 13 of 981 recordings (1.3%) were answered too early, up from 6.

What these numbers do not say:

- With this few clips, the true mistake rate could be anywhere from about 5% to 13%. An earlier build missed the same target at 14%.
- The judges were AI models. No native Saudi speaker has scored the translations.
- Two clips were left out because their reference text belonged to another recording. 42 of the clips had been used once before, but only to test turn endings.
- Everything ran on a desktop with recorded speech. Echo, a noisy table and a phone's own loudspeaker are not in there.
- Mixing Arabic and English in one sentence is the weakest point: 9 of 31 clips had a serious mistake.

The rest, including what I tried and dropped, is in [docs/measurements.md](docs/measurements.md). The reasons behind the design are in [docs/decisions.md](docs/decisions.md).

## Run it

You need Node 24 and Chrome. To run the tests, no key is needed:

```sh
npm ci
npm run check      # types, lint, unit tests
npm run build
npm run browser -- chromium   # a whole visit in both languages, with a stand-in translator
```

To talk to it, copy `.env.example` to `.env.local`, fill in the three values, and then:

```sh
npm run local      # http://localhost:8787
```

The Gemini key should come from a project without billing, so that it can't cost anything. The Cloudflare backup only works when deployed. `npm run deploy` puts it on your own Cloudflare account, after `npx wrangler secret put` for each of the three values.

On Google's free plan, people at Google may read or hear what is said. The app says this before anyone talks, and it does not open in the EEA, Switzerland or the UK, where Google's terms don't allow free use.

## What is unfinished

- The [phone test](docs/phone-test.md) has not been gone through step by step, and Android has not been tried at all.
- A native Saudi speaker still needs to check the Arabic, on the screen and aloud.
- People who stutter: I found no recordings I could use, so I don't know how well it waits for them.
- About two phones can talk at once on the free limits. It is a private experiment, not a public service.
- No side-by-side comparison with Google Translate yet.

## How it was made

I directed the project and Claude Code wrote the code. Codex and Gemini reviewed it at several stages.

The voice detector uses the [Silero VAD](https://github.com/snakers4/silero-vad) weights (MIT) and the typeface is [Readex Pro](https://github.com/ThomasJockin/readexpro) (SIL OFL 1.1). Their licences are in `public/models` and `public/fonts`.
