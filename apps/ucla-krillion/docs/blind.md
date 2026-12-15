# First-play notes

An independent agent played the built app at localhost:3000 in Chromium, with touch enabled at 390 × 844 in the Asia/Tokyo time zone. No code, answer files or linked sources were inspected. These are observations of the **baseline** through the UI. The clock was controlled for reload, Pacific midnight and timeout tests. They do not measure human reaction times, enjoyment or player rarity. Practice followed the dailies, so some facts were familiar from earlier feedback.

| Pacific day and mode | Answers in order and points | Total |
| --- | --- | --- |
| 2026-12-11 daily | Samueli 10, Dance Marathon 30, Ackerman 0, Sunset Rec 0, Panda Express 10, 2018 10, Kaplan Hall 100 | 160 · 5/7 |
| 2026-12-12 daily | Sunset Recreation Center 0, succulents 0, Rieber Vista 60, USAC 10, Easton Stadium 60, D E S I G N &#124; media arts 0 (spacing test), bplate 10 | 140 · 4/7 |
| 2026-12-12 practice | Olympic 0 (deliberately left unsubmitted), CSE 100, the study 10, 2004 30, Diddy Riese 10, Rodin 10, Inverted Fountain 0 | 160 · 5/7 |
| 2026-12-12 practice, edge cases | Two punctuation-only attempts 0 each, Kerckhoff 10, Bunche Hall 0, CAP UCLA 100, Royce 10, Spieker 10 | 130 · 4/7 |

## What worked

- Kaplan Hall took the score from 60 to 160 on the last question, a satisfying finish. The examples made it clear what I could try next time. CSE and CAP UCLA landing as deep cuts made shorthand worthwhile.
- The daily survived a results reload. After crossing Pacific midnight the app announced a new day. Two dailies resulted in a two-day streak, and finishing practice left both scores and the streak intact.
- The active daily resumed after seven seconds and a reload with 17 seconds left after another one-second tick. The input draft cleared. A blank Enter gave a hint without consuming an attempt. A five-second warning preceded a zero at the 25-second deadline.
- Daily and practice clipboard results carried mode or date, seven symbols, total and the local page URL. No answers appeared.

## Friction and proposed changes

- “Sunset Recreation Center” missed while “Sunset Canyon Recreation Center” appeared in the examples. Add the shorter venue name where unambiguous. For pools, distinguish individual pool names from complexes with multiple pools. A miss is a prompt for fact review, not proof an answer should be counted.
- Five of the first 21 prompts depended on True Bruin checklists. Inverted Fountain was a particularly frustrating miss for Campus Highlights. The next practice repeated both that checklist and Arts and Culture, then asked about another landmark list. Limit repeated lists and frame categories with a clue grounded in campus experience.
- Pressing Enter to move on from feedback showed the blank-answer warning immediately on the fresh prompt, reproducible after both a miss and a hit. Punctuation-only text counted as an attempt. The recap printed “1 deep cuts”. Guard the advance key, validate normalized input and fix the singular.
