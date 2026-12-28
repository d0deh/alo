# Decisions

## Screen: the cord (24 December 2026)

"ألو" is what you say when you pick up a phone. A telephone cord lies between two people; a voice winds it into loops
and the loops carry the words across. Chosen over a two-colour playing card and a type-only sign, because the cord on
the middle line can move with a voice before ALO knows whose it is. The other two had to guess the speaker at once.

- Two halves, each facing its reader when the phone lies flat, both the same way up when it is held.
- Wide windows under 860 px tall put the buttons beside the words, as a phone on its side does. Before, small laptops cut Arabic lines in half.
- The translation is the largest thing on the screen. The original stays small on the speaker's side.
- The last translation stays until the next one is ready, so a slow reader never loses it.
- Four pairs of telephone enamels, chosen in the settings (src/screen/looks.ts); each colour is the other's ink. Blue and peach come first since
  I tried the app on a phone and did not like the green and pink, which stay as a choice.
- The cord is springy, and a voice swings it like a string, with the border of the two colours. The loop being made is the tallest.
- Since 26 December the cord is round and lit (src/screen/soft.ts, plain WebGL2, no library, 10 KB). Only the cord has depth: words, buttons and
  settings stay flat, because words come first. No glass, floating shapes or gradients. A phone without the graphics, too slow for them, or that takes them away gets the
  plain cord, at once and for the rest of the visit. ALO's own voice does not swing the cord, and always stands lower than a person talking over it.
- Settings open over the near side only, so the other person can go on reading. Colour, light or dark, voice, and how long to wait. Reporting a problem moved there.
- Readex Pro for Arabic and Latin (SIL OFL 1.1). Its Arabic digits stay distinct, unlike Beiruti's.

## Turn-taking

Silence from a voice detector, stretched by what the words say, with turns that can reopen. Smart Turn was measured
and dropped. ALO waits 1.6 s, or 1.2 s more than the person's longest pause in this turn, up to 2.2 s. That is the fastest that keeps
the target for cutting people off (3.5%). "Short" in the settings is faster and misses that target (8%); whoever chooses it accepts that. "Long" waits more.
Someone who finishes a sentence, thinks for more than 1.6 s and then corrects it is answered in between.
I chose the faster wait as the default anyway (26 December 2026). Whoever wants more time picks "Long". See measurements.md.

**ALO stops only when it has to.** A gap in the microphone that loses less than 0.2 s changes nothing, or 0.35 s while nobody is talking. After a longer one it takes the microphone back by itself, says
"One moment" after 0.4 s, and "The microphone stopped" only when that has not worked for 1.5 s. It never takes it from a call that is still going on. Whoever was talking during the gap is asked to say it
again, and nothing is said aloud until it is quiet, as they may still be talking. When a sentence was not understood, ALO asks for it again and keeps listening; before, that filled the screen with a "Continue" button.

## Main translation route: Gemini 4 Live (25 December 2026)

Most accurate of the free live routes, and the only one quick enough. The phone talks to Google directly with a pass that
lasts minutes; the key stays on the server. Measured on tuning recordings only (measurements.md).

- **Two connections hear every turn.** ALO asks one at a pause of about a second. If the person goes on, that answer is
  dropped and the other connection, which has heard everything, carries on.
- **A second listener for quick replies.** The live model translates one person per turn. If someone spoke again after a pause in
  the turn, that turn's sound also goes to gemini-3.1-flash-lite while the translation plays. It lists everyone it heard, and
  whoever was left out gets a turn of their own. It has its own allowance: 8 a minute, 300 a day.
- **The same listener when a translation stops short.** The live model can end partway through a long turn. If its translation
  has under two thirds (into English: under 0.95) as many letters as what was heard, the second listener is asked, and a clearly fuller answer is said whole.
  The limit comes from tuning clips. The fault was found on a set-aside clip, so the set-aside score was not run again.
- **ALO waits while someone talks, but not for ever.** Finished translations can be read at once. One that has waited 30 seconds is
  spoken at the next pause for breath, and what is said meanwhile is still heard.
- **Google is told to expect only the two languages.** One setting. It cut serious mistakes in Arabic from 15% to 9% on practice clips.
- **First backup:** gemini-3.1-flash-lite with the whole recording. As accurate, but sometimes very slow.
- **Last backup:** Cloudflare. Clearly worse at Saudi speech. The screen then says "Less accurate translation".
- Google's own voice is played. The phone's voice is used only for the backups.
- **On an iPhone the phone's own voice takes the microphone away, and iOS 27 never gives it back** (WebKit bug 218815, seen on my phone on 26 December). ALO used to stop
  its voice, take the microphone back and begin again, for ever. Now it lets the voice finish, and then asks for the microphone afresh. Whoever talks over the phone's own voice
  on such a phone is not heard. That cannot be helped, so ALO uses that voice as little as it can.
- **"Waalaikumsalam."** Google sometimes writes an Arabic greeting in Latin letters, so its direction can't be told. ALO asks the backup which language it was and keeps Google's own voice,
  about a second later than usual. Before, it threw that voice away and used the phone's.
- A translation that is cut off three times without getting further is shown with "No sound", never begun a fourth time.
- Rejected: gemini-4-live-translate, twice the mistakes. Gemini Live 1 (tested 26 December): free, but 20 sessions a day for everyone together, and each
  conversation needs at least two. No proven difference in mistakes, 0.08 s faster (measurements.md). Look again if ALO ever moves to a paid plan: its Arabic sounded more Saudi.

**Accepted risk:** on the free plan Google may read what is said. The app says so before anyone talks.

## Targets (25 December 2026)

Set before tuning the live route further. The old app is measured on its own recordings, so the comparison is a guide.

| | Old app | Target |
|---|---|---|
| Turns translated before the person had finished | 4.5%, or 25% with no transcript | 3.5% or less, and nothing lost when it happens |
| Words lost in simulated conversations | not measured | 0 in 1,000 |
| Serious translation mistakes | not measured the same way | 12% or less |
| Last word to first sound, typical | about 2.2-2.4 s | 2.0 s or less |
| The same, slowest 1 in 10 | - | 3.5 s or less |
| Half an hour without a crash or growing memory | - | yes |
| Everyday checks | - | under 1 minute |

## The phone's own Arabic voice, not one we ship (24 December 2026)

Two small open Saudi voices could run on the phone. Neither was tried, only their pages were read.
- `oddadmix/tiny-voca-neural-saudi-code-switching`: the voice is 27.5 MB, but it also needs a program that adds vowel
  marks (about 93 MB in the copy we saw) and one that runs the models. Too much to download for a conversation.
- `Messam174/tiny-voca-arabic-TTS-saudi`: its page says the voice comes from a real person on YouTube, and I found nothing about consent.

Google's live model speaks for itself, so this matters only for the backups. A phone without an Arabic voice says "No sound"
and shows the words. Look again if the phone test shows the built-in voice is poor.
