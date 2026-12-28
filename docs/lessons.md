# Lessons from the first version

ALO is a fresh start. I had built an earlier Arabic and English translator, "the old app" in these notes, and read it again
before writing anything new.

## The numbers to beat

| | Old rule | Old app's last version |
|---|---|---|
| Speaker cut off in a mid-thought pause | 115 of 222 (52%) | 10 of 222 (4.5%) |
| Same, when no transcript arrives | not measured | 55 of 222 (25%) |
| Typical wait before it decided | 0.6 s | 1.47 s |
| Sound ends to translation starts | about 2.2-2.4 s with Gemini | 1.6-2.2 s with the paid voice |

The old report says "of 282", but 60 of those turns have no mid-thought pause, so they could not be cut off.
All of it was scripted English from Windows voices, with perfect word timings. No human speech, no Arabic
hesitation, no overlap and no real room noise. A comparable score is not proof that a real person is safe.

A cut-off is a turn that ends inside a pause the speaker had not finished with.

## What to do differently

- Keep the microphone open while a translation plays. Closing it is how second sentences were lost.
- Score turn-taking with and without a transcript. Transcripts arrive late and put full stops in mid-thought.
- Use one continuous resampler for playback. Converting each packet separately clicked at every join.
- Start the microphone and playback inside the tap, before anything is awaited.
- Correct for a phone clock that is wrong when using short-lived tokens.
- Never let a test import something that can open a live connection. That once made at least four real calls.

## Never proved there

Behaviour on a real phone after fixes, echo safety, Saudi accuracy with native speakers, and any rate for
language mislabelling (only single incidents were recorded).
