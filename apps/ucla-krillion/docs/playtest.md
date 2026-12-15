# Baseline playthroughs

These are observations from one agent using Chromium at `http://localhost:3000/` on baseline `021db17`. The UI was driven with Playwright on a 390 × 844 viewport in the New York time zone. All three dates below are simulated Pacific game dates. The clock was paused between actions and advanced explicitly, usually 5.5 seconds per answer. Timings test game logic only. They do not measure how fast a person can answer.

I went through the start screen, entered answers via the keyboard, and observed the visible result, history, and browser clipboard. I did not query the app's answer bank, JavaScript state or browser storage during play. The inherited task context included the bank and test examples, so these are **informed playthroughs**. Scores are diagnostic examples, with deliberate edge cases. They are unsuitable for estimating human difficulty, popularity or enjoyment.

## Four complete rounds

Points follow each submitted answer in playing order.

| Game | Inputs and points | Result |
| --- | --- | --- |
| Daily, Feb 3, 2027 | Hedrick 100 · Murphy Hall 30 · Rubio’s 0 · Comp Sci & Engineering 0 · Campus Photo 0 · Touch the Inverted Fountain 0 · Rose Bowl Stadium 10 | 3/7, 140 points |
| Daily, Feb 4, 2027 | Kaplan 100 · timeout after reload 0 · ’18 10 · u.s.a.c. 10 · B-cafe 30 · Rodin 10 · Santa Monica BBB 0 | 5/7, 160 points |
| Practice, Feb 4, 2027 | Royce 10 · 8 clap 30 · B-Plate 10 · Royce 10 · Warner Bros 10 · CSE 100 · Women's Baseball 30 | 7/7 accepted, 200 points |
| Daily, Jun 30, 2027 | SAC 30 · Diddy Riese 10 · Powell 30 · Powell 10 · Golf 100 · Wooden 10 · Feast 100 | 7/7, 290 points |

Practice is randomized. In order, the practice subjects were Central Campus, spirit, dining halls, campus highlights, filming clients, engineering majors and championship sports.

## What to change

- **Avoid repeated answers.** On June 30 the campus buildings question led straight into a library question. Typing Powell twice worked. In practice, Royce also worked twice. These felt like free second guesses. Prefer distinct answer sets when assembling a round.
- **Match plausible short forms without discarding qualifiers.** The Feb 3 reveal explicitly showed Computer Science and Engineering and Campus Photo Studio after rejecting intuitive short forms. CSE worked in practice. Also check the Inverted Fountain and Santa Monica BBB variants. Rubio’s needs a current source before adding it. The deliberately incorrect Women's Baseball earned 30 points, which suggests an overly broad sports match.
- **Respect keyboard pacing.** On a reveal, Enter advanced the round and immediately produced the blank-answer hint on the new question. Clicking Next prompt instead left the default hint intact. Prevent the default key action during keyboard advancement.
- **Preserve the learning moment.** The untimed reveal and source link make it easy to study a missed question. Labeling the sample answers with points would make the choice between familiar and obscure guesses easier to understand. The two June deep cuts made the score jump from 80 to 180 and from 190 to 290. The extra emphasis there is useful.
- **Tidy the summary.** Results for a single top-tier answer said “1 deep cuts.”

## What held up

- Kaplan and SAC each scored at 24,999 ms. SAC showed the five-second warning before submission. There was no apparent penalty for waiting.
- After typing Jazz Studies without submitting, the clock showed 13 seconds at 12.5 seconds elapsed. Reloading cleared the input and still showed 13 seconds. The next 12.5 seconds produced one timeout. The completed Feb 3 score also survived reload.
- The actual Chromium clipboard contained the game name, date or practice label, seven symbols, score and URL. The Feb 3 symbols were ⭐🟩⬜⬜⬜⬜🟦. Neither clipboard check exposed prompt or answer text. Native mobile sharing was outside this test.
- After the 200-point practice result, History still showed only the two dailies, a two-day streak and 160 best. After the gap to June 30, the streak restarted at one. The answer recap showed all seven prompts and Escape closed it.
