# Techniques worth making our own

From reading the source of 15 open projects on 24 December 2026: 12 translation or voice apps and 3 turn-taking
projects. Nothing here was run in ALO. These are ideas in our words. Don't copy code from the projects: several have
no licence. The bench decides what stays.

**No project solves ALO's hard case:** two directions, one loudspeaker, a microphone that never closes. The closest
ones close the microphone during playback, which is how the old app lost words.

## Use first

### 1. Make ending a turn reversible
No detector we found that fits a phone is safe alone in Arabic. Published Arabic scores (eot-bench, 582 mid-turn
pauses, 381 real endings), as the average wait for a given share of pauses cut:

| Detector | 2% cut | 5% cut | Fits a phone? |
|---|---|---|---|
| Smart Turn v3.2 | 1105 ms | 814 ms | yes, 8.7 MB |
| LiveKit v1.1-mini | 999 ms | 724 ms | no: over 300 MB of memory, its own model licence |
| LiveKit full | 804 ms | 493 ms | no: hosted and metered |

A plain silence timer needs about 900 ms at 5%, so Smart Turn gains little on its own. Its settings here also end every
pause longer than 1.0 to 1.5 s, so they say almost nothing about 3-second thinking pauses.

So: treat a pause as a *possible* end. Prepare the translation early and hold the sound. If the person continues, keep
everything and carry on the same turn. Confirm the end from several signals together: detector score, length of the
quiet, whether the words sound unfinished, and held sounds like "اممم".

- Ask the detector after about 200 ms of quiet. If speech resumes, discard the answer. At the next pause, score the
  whole turn so far, not the new piece.
- Choose the score, shortest wait and longest wait together on the tuning set. Report on the held-out set.

### 2. The microphone belongs to the app, not the connection
Keep the last stretch of sound in memory with timestamps, and remember how far each connection has got. After a drop,
continue slightly before the last point known to be handled, and remove duplicates. One project queues sound while
disconnected, but loses whatever was in flight when the line died.

### 3. Change connections without a gap
On Google's closing warning, open the replacement at once while the old one keeps working. Switch when the current
translation finishes, or just before the deadline. Send sound to both during the overlap. The project that does this
best replays from its last *spoken output*, which can miss words heard but not yet translated. Don't hard-code how long
a connection lasts.

### 4. One referee decides which direction speaks
With two connections, the wrong one can emit noise or repeat the speaker. Let one direction hold the loudspeaker. Give
it to a side that has real translated text, use the detected language as a hint, and never let near-silence claim it.
**Queue the other side; don't discard it.** The project this comes from throws the loser away.

### 5. Label sound heard during playback; don't drop it
Track when playback truly ends (sound arrives much faster than it plays) and mark microphone sound captured meanwhile.
Compare what was heard with what ALO just said, to tell an echo from a person. One author found that closing the
microphone on its own translation "translated the first word and then nothing", and recommends headphones, which ALO
can't. This needs a real phone on a real table.

### 6. Play sound in one continuous line
Join each piece to the end of the last. If the line runs dry, restart about 120 ms ahead. Never cap how far ahead it
runs: Google sends a sentence in a burst, and one project's cap made pieces overlap and clip. Join and convert rates
inside the audio worklet. Log the smallest gap over time to spot a growing backlog.

## Then

7. **Lock the language per utterance, but keep it revisable.** Any Arabic outweighs Latin letters, so a brand name
   inside an Arabic sentence doesn't flip the direction.
8. **Two facing halves.** The far half is rotated. Each person sees every turn in their own language: the other
   person's words large, their own small. Keep the same element when a draft line becomes final, so text never jumps.
9. **Show "I still hear you" during playback.** We didn't find this in any project. Keep the speaker's level moving.
10. **Read the reason a connection closed.** Limit reached: stop, say so in both languages, offer the backup. Network:
    retry with growing waits. Only real output, not a successful connect, resets the retry count.
11. **Start faster.** Ask for the microphone and connection tokens at the same time, inside the same tap.
12. **iPhone recovery.** Handle a suspended and an interrupted audio context, and a microphone track that ended. We
    found little to borrow for interruptions such as phone calls.
13. **Backup translation prompt.** Translate questions instead of answering them. Drop stutters and fillers; keep names,
    numbers and negation. Send a few earlier lines in the speaker's language only.
14. **Save the allowance.** After long quiet, disconnect but keep listening locally, and keep the words that wake it.

## Test live before relying on it

The projects disagree on these, or only claim them:

1. Does `gemini-4-live-translate` follow a system instruction? Google's sample uses one for terms and formality. Another
   project says live testing showed style prompts are ignored. This decides whether Saudi wording can come from it.
2. Does it ever say a turn is complete? One project says not in continuous translation, so don't wait for it.
3. Does it need silence sent to finish? One project found that stopping the stream makes it wait indefinitely.
4. What does each connection emit for speech already in its target language?
5. Does it survive a change of connection in the middle of a sentence?

One project's own test, English to Japanese and judged by a model: it passed 83% of 168 items, with the full translation
about 1.6 s after speech. That says nothing about Arabic.

## A possible second held-out set

`livekit/eot-bench-data` on Hugging Face has Arabic and English turns with marked pauses, licensed CC BY 4.0 on its
card. Score cut-offs per pause and per turn, and report pauses over 2 s separately, because it seems to have few. The
Arabic dialect, and any overlap with Smart Turn's training data, are unknown.

## Mistakes we saw

- Closing, muting or skipping the microphone during playback.
- Throwing away the first half second, very short replies, or a repeated "yes".
- Dropping the oldest or newest sound when a queue is full.
- Assuming people strictly take turns, so a follow-up sentence goes to the wrong person.
- Ending on a fixed 1 to 1.4 s of quiet.
- Closing the old connection before the new one is ready.
- Error messages that only one of the two people can read.

## Projects read

| Project | Licence | Best for |
|---|---|---|
| kazunori279/interpretab | Apache-2.0 | changing connections, playback, tests |
| arunsetty/live-interpreter | MIT | recovery, shared screen, Cloudflare |
| ilihack/native-translator | MIT | the referee, iPhone notes |
| phuc-nt/my-translator | MIT | ordered speech, context |
| livekit/eot-bench | Apache-2.0 (code) | how to score cut-offs |
| pipecat-ai/smart-turn | BSD-2 | end-of-turn model |
| ricky0123/vad | ISC | voice detection in a browser |
| wxkingstar/TransEcho | MIT | sleeping during quiet |
| google-gemini/gemini-live-api-examples | not stated at top level | official connection examples |
| Chachamaru127/realtime-translator | none: ideas only | language lock, microphone help |
| amirbnash-star/voice-translator | none: ideas only | translation prompt |

Four smaller projects were read too, mostly for mistakes to avoid.
