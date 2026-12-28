# Measurements

Only things run for this project, misses included. Desktop on a home connection unless stated. The sections are roughly in the order
they were run. The one that counts most is "The third set-aside set". "Practice" or "tuning" recordings were used while building;
"set-aside" ones were not.

The clips themselves are not in the repository. docs/recordings.md says where they came from.

## Translation of text, first look (24 December 2026)

Five hand-written sentences, one run each, read by eye. Too few to choose on; enough to rule models out.

| Cloudflare model | Round trip | Neurons per turn | Result |
|---|---|---|---|
| gemma-4-26b-a4b-it | 0.9-1.2 s | about 1.5 | all five right, natural Saudi, "إيه" became "Yeah" |
| gpt-oss-20b | 0.6-1.0 s | about 3.6 | wrong: garbled the peanut allergy sentence, Egyptian wording |
| qwen3-30b-a3b-fp8 | - | - | withdrawn by Cloudflare on 20 November 2026 |

## Cloudflare speed, 24 repeats each (24 December 2026)

One 5.9-second generated English clip and one short sentence, sent one at a time, from a desktop. No failures.

| Step | Typical (median) | Slow (1 in 10) | Worst |
|---|---|---|---|
| Whisper turbo, beam 5 (12 runs) | 3.1 s | 4.3 s | 5.6 s |
| Whisper turbo, beam 1 (12 runs) | 2.8 s | 3.9 s | 4.1 s |
| Gemma translation (24 runs) | 1.2 s | 7.6 s | 14.3 s |

Recognition plus translation is about 4 seconds typically, before any voice. The old app took about 2.2 in total.
The first look at Gemma (0.9-1.2 s on five sentences) was too small and too kind. On this evidence Cloudflare is
a backup, not the main path, unless work can start before the speaker finishes.

## Knowing when someone has finished (24 December 2026)

120 clips, 49 minutes, 7 real speakers (Gulf, Najdi, Hijazi) answering a question freely. Tuning recordings.
Strict score: any "finished" before the speaker's last sound counts, including between two complete sentences, so
these are not comparable one-to-one with the old 4.5%. A quiet tail was added after each clip to time the ending.

| Rule | Cut-offs | Per minute | Typical wait |
|---|---|---|---|
| Old rule (loudness, 0.6 s) | 448 | 9.1 | 0.5 s |
| Voice detector, 0.6 s | 338 | 6.9 | 0.6 s |
| Voice detector, 1.0 s | 61 | 1.2 | 1.0 s |
| Voice detector, 1.5 s | 11 | 0.2 | 1.5 s |
| Voice detector, 2.0 s | 3 | 0.06 | 2.0 s |
| Voice detector + Smart Turn, best of 7 settings | 34 | 0.7 | 1.2 s (1 in 10 over 1.9 s) |

Smart Turn v3.2 hardly separates a pause from an ending here: 0.56-0.72 with 0.4-0.6 s of silence, where 0.5 is
chance and 1.0 is perfect. It scored most mid-answer pauses above 0.9 "finished". It is not used.

Limits: only seven speakers, some answers sound read out, and none of them stutters.

### Using the words instead

Gemma was given only the words before each pause and asked whether the sentence was complete. 60 pauses of a second
or more, 60 true endings; it read 52 endings as complete and 23 of the pauses as mid-sentence.

| Wait after complete / unfinished words | Early ends | Read as mid-sentence | Average wait |
|---|---|---|---|
| 1.5 s / 1.5 s | 11 | 6 | 1.50 s |
| 1.2 s / 2.6 s (chosen) | 11 | 0 | 1.39 s |
| 1.0 s / 2.6 s | 37 | 0 | 1.21 s |

With no transcript at all the chosen rule waits 1.8 s: 4 early ends in 49 minutes.

Two cautions. The same model sets the wait and says what is mid-sentence, so the zeros are partly built in. And the
words came from Whisper large-v3 on the PC with the whole clip to work from, which is kinder than live use.

## Recognising real Saudi and Gulf speech (24 December 2026)

30 answers, 12.7 minutes, 7 speakers, tuning recordings. Scored against human transcripts after removing vowel marks,
hesitation tags and spelling variants. Digits against spelled-out numbers and the transcripts' own typos count as
errors, so the true rates are somewhat lower.

| | Gulf | Najdi | Hijazi | All |
|---|---|---|---|---|
| Cloudflare Whisper turbo (beam 1) | 39.6% | 21.2% | 20.6% | 25.9% of words |
| Whisper large-v3 on the PC | 31.6% | 18.5% | 17.1% | 21.5% of words |

It can change the meaning: "ما عندي تفضيلات" (I have no preferences) came back as "لدي تفضيلات" (I have preferences).
Typical round trip for these 25-second clips was 4.3 s.

**So far:** Cloudflare is too slow and not accurate enough to be the main path. It stays as a possible fallback that
must announce itself. Gemini's live models are the leading candidate and are not measured yet.

### English, with labels our model had no part in

400 turns from eot-bench-data (LiveKit, CC BY 4.0): people talking to a call centre, every pause labelled. Tuning set.
79 pauses of a second or more; the longest is 4.4 s. Words come from the dataset, so they are cleaner than live ones.

| Wait after complete / unfinished words | Turns ended early, of 400 | Average wait |
|---|---|---|
| 1.5 s / 1.5 s | 22 | 1.50 s |
| 1.2 s / 2.6 s (the first choice) | 24 | 1.49 s |
| 1.5 s / 3.2 s (chosen now) | 14 | 1.86 s |
| 1.8 s / 3.2 s | 10 | 2.09 s |

The words help less than the Arabic test suggested. Gemma called 40 of 79 real pauses complete, and mostly rightly:
"Yes, it is", a two-second pause, then a new sentence. No detector can know that. So a turn that ends early must
be able to carry on, and early ends in the middle of a sentence are what the wait has to prevent.

The waits are now 1.5 s complete, 2.0 s with no transcript, 3.2 s unfinished, for every language.
Set aside and not scored: 381 Arabic turns, and 1,888 English turns from accented speakers and very short replies.

## Half-hour conversations (24 December 2026)

`bench/conversation.ts`: real recorded speech, tuning set, through the real app code and voice detector. The interpreter
is a stand-in that takes about 0.9 s (an assumption, not a measurement), so this proves turn-taking and recovery, not
translation, echo or phones. 30 simulated minutes each; 1,476 to 1,963 words.

| | Words lost | Repeated | Spoke over someone | Two people in one turn |
|---|---|---|---|---|
| Taking turns | 1 | 0 | 3 | 0 of 60 |
| Talking over the translation | 3 | 0 | 0 | 0 of 63 |
| Starting before the translation | 0 | 0 | 1 | 0 of 63 |
| Answering within 0.7 s | 3 | 0 | 2 | 1 of 63 |
| Noisy room | 3 | 0 | 2 | 0 of 60 |
| Interpreter takes 6 s | 1 | 0 | 1 | 0 of 54 |
| Connection drops, 20 s in every 90 | 1 | 0 | 1 | 0 of 61 |
| Free limit reached, 1 minute in every 3 | 1 | 0 | 2 | 0 of 60 |
| Phone call, 15 s in every 90 | 2 | 0 | 1 | 0 of 60 |

The words counted as lost all have labels of over half a second for one short word, so some may be labelling errors.
Memory grew by less than 1 MB. "Spoke over someone" is a pause longer than the rule waits, after words that read as whole.

**The free backup, live on the deployed app:** 4.5 to 7.8 s for an answer, three turns.

**The same half hour in real Chrome** (24 December, one run, desktop headless Chrome, recorded speech, stand-in translator
at about 0.9 s): no crash and no console errors. After clean-up, memory was 1.33 MB at 2 minutes, at most 1.71 MB, and
1.40 MB at 30. Page elements stayed at 89 or 90. ALO's own code ran for 56 s of the 30 minutes. The memory figure is for the page's
own objects and does not count raw sound. The app was built before the evening's review fixes. Lost words were not
scored here, and it says nothing about a phone.

## Google, on the same tuning recordings (25 December 2026)

86 clips, Arabic to English and English to Arabic, home connection, free project. A separate model that did not know which
route was which marked serious mistakes from the text alone: a wrong or missing fact, name, number or negation.

| Route | Serious mistakes | Time to an answer |
|---|---|---|
| gemini-3.1-flash-lite, whole recording | 10 of 85 (12%) | median 1.1-1.6 s, but 12 of 86 took over 4 s and one 94 s |
| gemini-4-live | 11 of 85 (13%): 7 of 55 Arabic, 4 of 30 English | see below |
| gemini-3.5-flash-lite, whole recording | 23 of 85 (27%) | median 1.4-2.1 s |
| gemini-4-live-translate | 24 of 84 (29%) | starts while they talk |

Two of gemini-4-live's mistakes were answers in the language that was spoken. ALO now notices those and asks the backup.
Several of the reference texts are doubtful, so the true rates are probably a little lower. A model judged; no Saudi has.

**gemini-4-live, sound sent as it is spoken, asked 0.5 s after the last word.** First sound of the translation came a median
of 0.95 s after the last word on 40 short clips (worst 1.17 s) and 0.93 s on 26 longer ones (worst 1.25 s).

**Things tried and dropped**
- Cutting one turn into stretches on one connection: it lost whole sentences and invented others.
- Replaying a long turn on a fresh connection: 4.0-4.8 s to start for 20-24 s of speech. So two connections listen.

**Unfinished sentences.** Google can call `more_to_come`. At 27 real pauses of a second or more it did so 10 times; at 28 true
endings, 4 times wrongly. In Arabic only once in 14. It is worth having (a wrong call costs 1.2 s) but is no safety net: the
2-connection design is, because nothing is lost when a pause was only a pause.

**The free limit** is seven connections open at once for the whole project; the eighth is refused, never charged. Opening and
closing 20 in 13 s was fine. One phone uses two, three for a moment, four in the busiest simulation. So two phones can talk at
once; a third mostly gets the backup.

## The final build (25 December 2026)

### Half-hour conversations

Same method as the first table, on the build after the final review, with the real connection code and a stand-in Google.
Six kinds, 30 simulated minutes each, 11,334 words. Two words lost.

| | Words lost | Repeated | Spoke over someone | Last word to voice, typical |
|---|---|---|---|---|
| Taking turns | 1 | 1-3 in each | 1-2 in each | 2.19 s |
| Talking over the translation | 0 | | | 3.5 s |
| Answering at once | 0 | | | 12.9 s |
| Quick replies | 0 | | | 7.7 s |
| Noisy room | 1 | | | 2.2 s |
| Connection drops | 0 | | | 5.4 s |

The long waits are replies that queue behind a translation still being spoken. Two people in one turn: none. Memory fell by
3.0 MB. At most four connections were open. Without the second listener, "answering at once" lost 122 of 502 words; with it, none.

### Half an hour in real Chrome with the real Google

25 December, one run, desktop headless Chrome, recorded speech as the microphone, the deployed build served from this computer
with the test passcode. The Cloudflare backup cannot run locally, so it was missing. Not the public site, and not a phone.

- No crash. Memory in use 1.62 MB at 2 minutes and 1.91 MB at 30, with a high of 2.25. Page elements stayed at 105 to 107.
- 245 connections to Google were opened. 124 were asked for a translation, 110 answered and 14 did not.
- The first backup and the second listener made 66 calls: 60 worked, 1 heard no words in 0.6 s of sound, and 5 ran out of the
  5 seconds allowed. Three of the five were second opinions. The other two were one 12.9 s turn, which worked on the third try.
- One translation in the last five minutes was shown but not spoken. It most likely needed the device's own Arabic voice, which
  this computer lacks.
- Words were not counted against a transcript here, so this run says nothing about lost words. The simulations do.

### Two people inside one turn

12 made-up pairs from tuning clips, real Google. The live model alone left out the second person in 6 of 7. With the second listener
all 12 second replies were translated. The bench allows 8 of these checks a minute, as the app does; beyond that a reply can be missed.

### The first backup, asked for a list of speakers

43 tuning clips: no failures, no invented second person, median 0.97 s, slowest 1 in 10 1.5 s.

### Noise

69 minutes of recorded noise gave 18 possible turns. 3 pass the 96 ms of clear voice we now ask for; 1 passed at 160 ms.
We chose 96 because a short, clear "no" matters more than two false starts in an hour.

### Shortening the wait after a question mark: dropped

1 in 28 real pauses and 1 in 28 real endings end in "?". It says nothing either way.

## Going after the two missed targets (25 December 2026)

All on practice recordings. Judges are separate models that saw shuffled, unnamed answers; no Saudi listener has scored them.

**Telling Google which two languages to expect** (`languageCodes` on what it hears). It is a documented setting and costs no time.

| Serious mistakes, live model alone | Before | After |
|---|---|---|
| Both practice sets | 27 of 187 (14%) | 20 of 187 (11%) |
| - Arabic | 19 of 126 (15%) | 11 of 126 (9%) |
| - English | 8 of 61 (13%) | 9 of 61 (15%) |
| 106 short clips, mostly Arabic | 21 of 106 (20%) | 13 of 106 (12%) |

Without it, short Arabic was taken for Spanish, German or Japanese. With it, ordinary words are misheard less too. English did not
gain. First sound still came a median 1.17 s after the last word. In 12 noises it invented nothing. It flagged 10 of 31 cut
sentences as unfinished and 1 of 30 whole ones wrongly; before, 10 of 27 and 4 of 28.

**How long to wait.** A plain turn ends after 1.8 s of quiet, not 2.0. Someone who has already stopped for 0.7 s or more in the same
turn gets 2.4 s. On 520 practice clips: 19 turns ended early instead of 24, typical wait 1.82 s instead of 2.02, average the same.
So people who pause a lot wait longer than before: in the turn-taking simulation the typical answer took 2.5 s, up from 2.2.

**Tried and dropped**
- More thinking time for the live model: LOW gave 14-15 serious mistakes of 106 against 14-17, MEDIUM 19-21. It also stopped flagging
  unfinished sentences.
- Longer instructions about dialect, codes and short speech: 20 of 105 with and without.
- Always asking the second listener for Arabic: worth it before the language setting (6 mended, 0 spoiled), not after (2 and 1).
- Making quiet recordings louder: no clear gain. The phone's own gain control does this anyway.
- gemini-helium: overloaded, then out of allowance after a few calls. gemini-3-flash-preview: 2.4 s. gemini-2.5-flash-lite: closed to new users.

**Conversations on this build,** six kinds, 8 simulated minutes each: 0 words lost of 3,144.

## The third set-aside set (25 December 2026): the result that counts

165 recordings whose translations had never been looked at, run once at the speed of speech through the real app code and the real Google, on the finished
build. Two separate blind judges, both Claude Opus. Same instructions and same rule as before: a target is met only if both say so.

| | Target | Result |
|---|---|---|
| Serious translation mistakes, both directions together | 12% or less | **Met: 13 of 163 (8.0%), the same 13 for both judges** |
| Last word to first sound, typical | 2.0 s or less | **Met: 1.87 s** (162 clips; about 1.93 s until it can be heard) |
| The same, slowest 1 in 10 | 3.5 s or less | Met: 2.9 s. Eight clips took longer than 3.5 s, the worst 7.1 s |

- English to Arabic 5 of 84 (6%), Arabic to English 8 of 79 (10%). With as much of each: 8%.
- Phone calls 5 of 65, short read sentences 5 of 34, long read ones 0 of 28, everyday Saudi and Gulf answers 2 of 24, mixed Arabic and English 1 of 12.
- Left out by both judges: two clips whose text belongs to another recording. With them in, 15 of 165 (9.1%).
- With this few clips the true rate could be anywhere from about 5% to 13%. Together with the second set: 31 of 317 (9.8%).
- **42 of the phone calls had been used before,** only to test when a turn ends. Of those 4 of 42 were serious, of the wholly new ones 9 of 121.
- Arabic answers: 61-62 natural Saudi, 20-21 a little formal, 1 awkward, in the judges' opinion. No Saudi has listened.
- Every clip got an answer. Three clips began to be translated before the end, all three at a pause of more than two seconds, and carried on.
- Three of the 13 stop partway. In two, Google did not hear the last words. In the third it heard everything and translated half, which is what the second
  listener is for, but that one did not answer within its 5 seconds. Google's free backup model was slow that hour: of 12 practice clips 3 took over
  5 s, two of them over 30 s. **It is now asked once more:** on the same 12 clips 11 were answered, where 9 would have been. This change came after the run, and
  the set was not run again.

## The second set-aside set (25 December 2026)

157 new recordings, none used before, run once at the speed of speech through the real app code and the real Google, on the build with
the changes above. Two separate blind judges. Fixed before any score was seen: the target counts as met only if both say so.

| | Target | Result |
|---|---|---|
| Serious translation mistakes, both directions together | 12% or less | **Met, narrowly: 18 of 154 (11.7%) and 17 of 153 (11.1%)** |
| Last word to first sound, typical | 2.0 s or less | **Met: 1.87 s** (152 clips) |
| The same, slowest 1 in 10 | 3.5 s or less | Met: 2.4 s. One clip took longer, 3.8 s |
| Turns ended early | 3.5% or less | Met: 6 of 981 (0.6%): 0 of 381 Arabic, 6 of 600 English |

- **Left out:** three clips whose text belongs to another recording, and a fourth in one judge's view. With them in, 21 of 157 (13.4%).
- **English to Arabic is the weak side:** 10 of 46 (22%), against 7-8 of 108 (7%) the other way. Most are scraps of phone calls.
  With as much English as Arabic the figure would have been about 14%, which misses the target.
- **Four of the mistakes are silence.** The live model misheard, and the second listener that should have helped had no calls left:
  the day's testing had used them. They are counted against ALO. Two of the four were unfinished scraps ("I want the").
- With this few clips the true rate could be anywhere from about 7% to 18%. A pass this narrow is not proof.
- Arabic answers: 30-31 natural Saudi, 11-12 a little formal, none in another dialect, in the judges' opinion. No Saudi has listened.
- The 381 Arabic turn-ending recordings had been used once before, for the plain 2-second wait. The 600 English ones are new.

## After review round 1 (25 December 2026), on practice recordings

**English into Arabic, 100 new practice clips of phone calls,** live model alone, one blind judge: 6 of 99 serious (6%). An
instruction to say letters, digits and names one by one made it worse (11 of 99) and was dropped.

**To the first audible sound.** The times above end when ALO asks for the sound to be played. Through the real playback code, with
Google's own silence at the start counted, the first audible sound came 60 ms later in 20 of 20 clips (37 to 67 ms). So 1.87 s is about
1.93 s heard. The phone's own delay to its loudspeaker comes on top and needs a real phone.

**Half-hour conversations, six kinds:** 11,194 words, 2 counted as lost. Both are one and the same word, the first of one
recording, whose label covers 0.6 s of silence before anything is said. 1 to 4 words repeated in each. Nobody shared a turn.

**The same clips a second time, against gentler wording** ("please" is لو سمحت, no "sir", no guessing man or woman), both blind: 10 of 99
serious without it, 8 with it; natural Saudi 87 against 91; same speed. The same instructions gave 6 in one run and 10 in another, so read
these as "about 6 to 10%". On 60 longer clips it did Arabic into English no harm: 2 serious either way. Adopted.

**After round 2,** six kinds of conversation, 8 simulated minutes each: 0 words lost of 3,144.

## The first set-aside set (25 December 2026), before the changes

86 clips never used for tuning, run once at the speed of speech on the final build, through the real app code and the real Google.
A separate model scored the text blind: it did not know what the system was. No Saudi listener has scored it.

| | Target | Result |
|---|---|---|
| Serious translation mistakes | 12% or less | **Missed: 12 of 83 (14%)**. Arabic to English 6 of 53, English to Arabic 6 of 30 |
| Last word to first sound, typical | 2.0 s or less | **Missed by a little: 2.05 s** (84 clips) |
| The same, slowest 1 in 10 | 3.5 s or less | Met: 3.3 s. Six clips took longer, the worst 6.8 s |
| Turns ended early, plain 2-second wait | 3.5% or less | Met: 9 of 981 (0.9%), all in English |

- **Three clips are left out** because their reference text belongs to another recording: a second model heard what ALO heard. With
  them in, it is 15 of 86 (17%).
- **The 12:** a negation lost or turned round (2), a wrong name (3), part of a sentence missing (1), an invented or changed
  meaning (5), and no answer (1). The live model lost the start of a clip that opened with "I can't".
- Two of them, "Belvedere" for "Boulevard" and an Emirati word, rest on doubtful text. They are counted.
- Arabic answers: 17 natural Saudi, 12 a little formal, none in another dialect, in the judge's opinion.

**Nine English clips the plain 2-second wait had ended early.** With Google's hints, five of the six long ones still ended early.
The rest was translated as the next turn. These clips have no transcript, so we did not count words. The three very short ones hold little more than a grunt; ALO
said nothing for two and **invented a greeting for one ("Ah" became "Hello, how are you?")**. So Google's hints did not
noticeably lower early ends here. The set-aside figures stay those of the plain wait: 0 of 381 Arabic turns, 9 of 600 English.

**An earlier set-aside run was thrown away.** It failed after 30 clips because the bench reused an expired pass. One text was looked at; nothing
was changed because of it.

## Hums, hesitation, and changing language mid-sentence (25 December 2026)

Public recordings through the whole app with the real Google. Translations scored blind by two separate models, which agreed on every
serious mistake in the first two rows.

| | Result |
|---|---|
| Fillers, restarts, corrections: 36 English clips, one actor re-enacting phone talk (practice) | 5 of 36 serious (14%). None ended early. 1.9 s to the first sound |
| **Changing between Arabic and English mid-sentence: 31 unused clips, Emirati podcasts** | **9 of 31 serious (29%). The weakest result ALO has.** 2.4 s |
| Hums, "um" and laughs alone: 22 real ones | 10 ignored, 5 dropped, 3 repeated as a hum, 4 failed. None of the 18 others became invented words |

- In mixed speech the English words are misheard ("fake" became فيك) or left out. Two of the nine stopped partway; ALO noticed and said a
  second translation, but the bench did not write that down, so they are counted as wrong. The bench does now.
- The four failures: Google's backup was slow or full. The bench has no second backup; the live app does. How that one
  (Cloudflare's Whisper) treats a hum was not measured, and it is known to invent words.
- **Tried, and not adopted:** telling Google to keep English words, and to translate to the very end. On 47 other clips from the same
  collection: 16 and 18 serious with today's wording, 16 and 20, 17 and 19 with the additions.
- **Adopted:** a second listener is asked when fewer than five letters were written down for each second of clear voice, a digit counted as four. On
  those 47 clips the live model stopped early in 5, the second listener in none. In 762 ordinary practice answers the rule never
  fired. It helps only a few: 2 or 3 of the 47.
- **Not adopted:** always asking the second listener about mixed speech. On 44 of the 47 clips: 12 serious mistakes against the live
  model's 14. Too small a difference to say which is right when the two disagree, and saying both would confuse.
- Still not measured: people who stutter. No cleared recordings exist.

## After the first use on a real phone (26 December 2026)

My own verdict: very slow, and it kept saying to press Continue. All below is on practice recordings.

**Where the time went,** in the last unseen run: Google was asked 1.05 s after the last word and answered 0.51 s later. ALO then went on waiting until 1.85 s, and
until 2.4 s for anyone who had paused before, which in Arabic conversation is most people.

**A wait that fits the person:** their longest pause in this turn plus a little, between a least and a most. 520 practice clips (400 English, 120 Arabic):

| Rule: least / extra / most | Ended early, English | Arabic | Together (target 3.5%) | Usual wait, English | Arabic |
|---|---|---|---|---|---|
| Before: 1.8 s, or 2.4 s after a pause | 12 | 1 | 2.5% | 1.82 s | 2.40 s |
| Tried first: 1.5 / 0.8 / 2.4 | 18 | 5 | 4.4%, **misses the target** | 1.50 s | 1.70 s |
| **Now: 1.6 / 1.2 / 2.2** | **14** | **4** | **3.5%** | **1.63 s** | **2.11 s** |
| "Short" in the settings: 1.2 / 0.6 / 2.0 | | | 8.1%, misses the target | 1.22 s, both together | |
| "Long": 2.0 / 1.2 / 3.2 | | | 2.9% | 2.02 s, both together | |

**On the recordings never tuned on** (381 Arabic, 600 English): 1 Arabic and 12 English people answered early, **13 of 981 (1.3%)**. "Short": 22 (2.2%). "Long": 9 (0.9%).
Before, 6 (0.6%). The English ones are short, about 4 s each, so real conversation may well be nearer the practice figure.

What it costs in practice: someone who finishes a sentence, thinks for 1.6 s and then corrects it ("A table on Tuesday. … No, Wednesday") is now answered in between. The old wait
held for that. A pause of 1.9 s in the middle of a sentence was waited out in all three tries with the real Google.

The first one was dropped because not cutting people off comes before speed. Of 144 rules tried, this was the fastest that keeps the target; it only just does.
It is still a trade: 5 more in 520 are answered early than before. What they say next is still heard and translated.

**With the real Google,** 26 practice clips on the same morning (Google is now asked after 0.8 s, not 1.0):

| Last word to first sound | Before | Now | "Short", man's voice |
|---|---|---|---|
| Typical | 1.86 s | 1.65 s | 1.40 s |
| Slowest 1 in 10 | 2.16 s | 1.94 s | 1.72 s |
| Slowest | 2.58 s | 2.35 s | 5.49 s |

No run began early or left a clip unanswered. These clips have few long pauses, so Arabic conversation gains more than this shows: about 0.3 s. Below "Short", Google's own
answer is what people wait for. The translations were read side by side by Claude only and look alike. One new answer had a stray sentence of Google's own
after it ("I will deliver this translation directly without preamble"). That is 1 of 714 saved answers, and nothing in ALO catches it.

**The microphone.** In real Chrome, with the sound taken away and with the page hidden and shown again, ALO comes back without a tap (tests/browser.mjs). Simulated: 6 minutes
each of calm talk, talking over the translation, and phone calls, 0 words lost. Not tried on a real iPhone or Android phone; the copy of Safari's engine here has no sound.

## Gemini Live 1 against today's model (26 December 2026)

Same 161 practice clips (107 Arabic, 54 English), same instructions and settings, free project, each model alone without the rest of ALO. Two blind judges (Claude), who did not know
which model wrote what. 159 clips scored: in 2 the transcript belongs to another recording.

| | gemini-4-live (today) | gemini-live-1 |
|---|---|---|
| Serious mistakes, judge one / two | 29 / 28 (18%) | 25 / 24 (15-16%) |
| Only this model got it wrong, both judges agreeing | 18 | 15 |
| Arabic into English, serious | 13 / 12 | 16 / 15 |
| English into Arabic, serious | 16 / 16 | 9 / 9 |
| Arabic answers that sound like everyday Saudi | 28 of 51 / 31 of 51 | 52 of 60 / 54 of 60 |
| Last word to first sound, typical | 1.15 s | 1.07 s |
| The same, slowest 1 in 10 | 1.40 s | 1.36 s |
| Silent answers | 0 | 0 |

- **Mistakes: no proven difference.** 15 against 18 is what chance alone would often give (p = 0.7). The two directions were not chosen beforehand as the thing to test.
- **Speed: 0.08 s, which nobody would hear.** ALO waits 1.6 s on purpose before it speaks, so it would hide this.
- **Saudi wording: clearly better in this test, but not settled.** On the 46 clips both answered in Arabic, only Live 1 sounded natural in 18 / 15 and only today's model in 1 / 1. But alone on 100 other clips, one at a time, today's model got 87 natural. Here it did worse, perhaps because several clips shared
  a connection. No Saudi has judged either.
- **Read these as a comparison, not as ALO's own rate.** The share of mistakes is higher than in the runs of the whole app: several clips shared a connection, and nothing repaired an answer.
  About 9 to 11 of each model's serious mistakes were speech left untranslated, which the app checks for.
- Three clips with numbers (call152, xcall227, xcall137) may have a wrong transcript. Without them: 26 / 25 against 22 / 21 of 156. Same conclusion.
- The first run stopped listening after 20 s and spoiled some answers. Those clips were played again; the faulty rows are not in the table.
