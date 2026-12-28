# Recordings

All downloaded from official or openly licensed pages without a login, into `.lab/data` (never committed).
Used for non-commercial testing only, and not redistributed here. `tune/` may be used while building. `held/` is scored but never tuned against.

| Source | Licence | What it is | Used for |
|---|---|---|---|
| Omnilingual ASR Corpus (facebook) | CC BY 4.0 | Gulf, Najdi and Hijazi speakers talking freely, hesitations marked | cut-offs, recognition |
| SADA (mirror khaledalganem/sada2022) | CC BY-NC-SA 4.0, as the mirror states | Saudi TV, several speakers, timed segments | cut-offs, overlap, noise |
| Mixat (sqrk/mixat-tri) | CC BY-NC-SA 4.0 | Emirati podcasts mixing in English | switching, held only |
| CoVoST2 ar-en (ymoslem) | CC BY-NC 4.0 | read Arabic with English translations | Arabic to English |
| FLEURS (google) | CC BY 4.0 | read Egyptian-locale Arabic and English, same sentences | both directions |
| Seamless Interaction (Meta) | CC BY-NC 4.0 | two-person English, one track each | cut-offs, overlap |
| AMI | CC BY 4.0 | English meetings | overlap, fillers |
| DisfluencySpeech (amaai-lab) | Apache 2.0 | one speaker re-enacting messy phone talk | fillers, restarts |
| eot-bench-data (livekit) | CC BY 4.0 | turns with every pause labelled, Arabic and English | cut-offs; all the Arabic is held |
| MUSAN noise, DEMAND | CC BY 4.0 | noise and real rooms | background noise |

Known gaps:

- No clearly licensed Gulf speech with English translations. Those references have to be written, and are marked so.
- No cleared recordings of people who stutter, with transcripts, in either language.
- No Saudi speakers mixing in English; Emirati is the closest.
- Speakers may repeat across the SADA split, because its speaker names are per file.
- All of it is public, so any model may have seen it in training.
