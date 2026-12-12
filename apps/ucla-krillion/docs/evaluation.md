# UCLA Krillion playtest and tuning report

## Decision

Retain the two passes. Both final evaluation splits cleared the release checks below. Stop here and gather fresh play observations before adjusting tiers. These are browser observations and scripted checks from December 12, 2026. They measure correctness, coverage, difficulty proxies and usability. No human preference, real-world answer frequency or engagement rate was measured.

The [original playable build](https://github.com/lordboba/ucla-campus-world/commit/021db17b95de942ab2a612491ac0fe254a9c31ed) came before the parallel reviews. [Pass one](https://github.com/lordboba/ucla-campus-world/commit/96f3379) focused on the interface. Pass two applied the content review and changed the scheduler. [Raw metrics](measurements.json) include the development and holdout runs for all three builds.

### What the agents found

- A [blind reviewer](blind.md) played two dailies and two practice games. Earning 100 points on the last answer felt satisfying. Five checklist questions in the first three rounds felt repetitive. “Sunset Recreation Center” missed even though the reveal showed the longer version.
- An [informed reviewer](playtest.md) played three dailies and one practice round. “Royce” and “Powell” each worked twice in one game. A wrong sports qualifier still earned points. Pressing Enter between prompts raised an accidental blank warning. This reviewer had seen bank material in prior context.
- A [visual reviewer](visual-qa.md) found short-screen scrolling under time pressure, a disappearing dialog close button and a weak focus ring. That reviewer also played scripted perfect rounds to inspect celebrations.
- The [content audit](fact-audit.md) records source boundaries and tier rationale for every prompt. It distinguishes documented facts from convenient spellings and includes extra sources when the linked directory alone was insufficient.
- A [fresh blind playtest](final-play.md) checked the revised game through the UI. Source-specific questions can still feel arbitrary. For example, a guessed cross street may need another street to identify a bus stop. Keep those limits visible and verify disputed answers before expanding the list.

### Measured changes

The development calendar covers 365 days of 2027. The holdout calendar covers 365 days of 2031. Each calendar includes one seeded practice round per day. The holdout column is the final build.

| Measurement | Baseline | Interface pass | Content and scheduling pass | Holdout |
| --- | ---: | ---: | ---: | ---: |
| Accepted entries | 303 | 303 | 333 | 333 |
| Distinct normalized spellings summed by prompt | 803 | 803 | 1,035 | 1,035 |
| Answers without a spelling of at most 18 characters | 8 | 8 | 0 | 0 |
| Prompts with an extra fact in review | 0 | 0 | 35 | 35 |
| Accidental warnings after Enter, out of 24 | 24 | 0 | 0 | 0 |
| Input screens requiring a scroll to reach a control, out of 140 | 35 | 0 | 0 | 0 |
| Reveal screens requiring a scroll to reach a control, out of 140 | 62 | 0 | 0 | 0 |
| Days with two True Bruin checklist prompts | 114 | 114 | 0 | 0 |
| Daily rounds with any shared answer spelling | 162 | 162 | 0 | 0 |
| Practice rounds with any shared answer spelling | 153 | 153 | 0 | 0 |
| Prompt repeats from two days earlier | 383 | 383 | 0 | 0 |
| Pairs of prompts with five or fewer answers in the same round | 382 | 382 | 152 | 150 |
| Distinct unordered daily sets | 362 | 362 | 359 | 355 |

**Pass one.** The keyboard handler now cancels Enter's default action when advancing. Landscape play uses a split layout, short screens recover space for actions, and the recap keeps its Close button in reach. A navy and white focus ring and darker timer colors improve contrast. A blue-to-gold sunset blends into the campus scene. Rare and deep-cut answers get distinct celebratory stars. With reduced motion, the static star, rays, score and label remain.

**Pass two.** The bank has 702 aliases and 19 primary source URLs. Every canonical answer and variant matched its intended tier, including uppercase and punctuation tests. Misses show the submitted guess only on the temporary reveal. Example answers include point values. The recap gives a sourced campus fact for each prompt. An exact qualifier list prevents “women’s baseball” from scoring a title. Nonanswers made of punctuation stay on the clock.

The scheduler uses all five questions in each category per five-day block. It fills alternate blocks independently, then fits the gaps against both neighbors. It checks every normalized answer key for conflicts and avoids the previous two days' prompts. Each checklist question occupies the same category. Practice uses the same conflict check and excludes today's IDs.

Within each block, a bounded hill climb tries swapping two prompts in the same category. A swap must preserve spacing, category and spelling constraints and strictly lower the count of pairs of narrow prompts. It stops when no improvement exists or after ten steps. Using the **same revised bank**, switching on this balancing step reduced narrow pairs from 260 to 152 in development and 247 to 150 in holdout. The proxy measures answer-list breadth. A four-answer dorm question may still be easier for a resident than a long list of transit agencies. Unordered set diversity fell slightly. The holdout baseline had 361 distinct sets versus 355 now. Both remained above the chosen 350-set floor, and the spacing and same-answer guarantees were worth that tradeoff.

### Separate answer and browser checks

The development probes use 24 positive and 24 negative examples. The baseline and interface pass missed two valid answers and accepted six invalid ones. The final build made zero errors on those probes. A separate reviewer supplied 35 positives and 35 plausible negatives, one pair per ID, in [the held-out fixture](../tests/holdout.json). The reviewer had inherited some original bank context. The fixture stayed outside tuning, with SHA-256 `3c4e91218afa240bfa9e7bc3d08174f06c5eb2744e2ba68c759105acdaee207e`. The original and interface builds missed five positives. The revised build matched all 35 positives and rejected all 35 negatives. The held-out dates and probes are now regression tests. Reserve new dates and independently labeled examples for future blind comparisons.

The browser evaluation opens the built root with all requests intercepted locally. Development uses 320×568, 390×844, 844×390 and 1440×900. Holdout uses 375×667, 393×852, 812×375 and 1366×768. Each sweep samples every prompt's input and last listed deep-cut reveal. It also plays a full keyboard round at each size, checking motion preferences, share text and button bounds. Counts can differ by a pixel across browser versions and font timing. They do not cover every possible answer string or physical keyboard.

The separate Playwright suite exercised the real local HTTP entry point in Los Angeles, Tokyo and London time zones. All 21 scenarios passed, including reload, two tabs, unavailable storage, skips, blank and unsupported guesses, deadline, mobile keyboard viewport, practice, sharing and midnight rollover. All 12 Node tests passed. The simulator's standard checks passed separately. Native share destinations, physical devices, screen readers, real players and Cloudflare remain unverified.

## Repeat the loop locally

Work in `apps/ucla-krillion` with the locked dependencies and Chromium already installed. The evaluation and comparison runners make no deployments, commits, source edits or external network requests. Browser assets come from the selected build. The shell redirects below save reports locally. Omit `CHROMIUM_PATH` to use Playwright's installed Chromium.

```sh
export CHROMIUM_PATH=/usr/bin/chromium
npm run build
npm run --silent evaluate -- --detail > /tmp/krillion-before.json

# Make one reviewed change, then run the candidate.
npm test
npm run test:e2e
npm run --silent evaluate -- --detail --gate > /tmp/krillion-after.json
npm run compare -- /tmp/krillion-before.json /tmp/krillion-after.json

# Freeze the candidate before using held-out cases.
npm run --silent evaluate -- --detail --holdout --gate > /tmp/krillion-held.json
```

For a historical comparison, build a separate local snapshot at the desired commit. From the app directory in a checkout with the baseline commit available, use the following commands. Replace `021db17` with `96f3379` for the first pass.

```sh
snapshot=$(mktemp -d)
git archive 021db17 | tar -x -C "$snapshot"
ln -s "$PWD/node_modules" "$snapshot/node_modules"
(cd "$snapshot" && node build.js)
npm run --silent evaluate -- "$snapshot" --detail > /tmp/krillion-baseline.json
npm run compare -- /tmp/krillion-baseline.json /tmp/krillion-after.json
```

1. Review per-prompt tier counts, valid spellings, long entries and source changes. Confirm every new fact using an authoritative page. Check real gameplay separately and add both positive and negative examples for mistakes.
2. Change one area at a time. Run the unit tests, browser suite and development evaluation. Compare the reports. Revert or rework regressions. The comparison recommends a decision and leaves the working tree alone.
3. Retain changes only after a measurable gain and qualitative review. Stop at a plateau. The gate requires complete prompt, source, tier and fact checks, no invalid probe accepted, at least 85% valid probe recall, a short variant for each answer, at least 350 distinct sets, no worse narrow-pair count than the unbalanced version, and zero tested layout, timing, overlap, spacing, sharing or practice failures. These are project thresholds, not estimates of player satisfaction.
4. Run the separate holdout once after freezing. If it exposes a defect, record it, add a regression, and use a fresh holdout for the next cycle. Never assign rarity automatically from these probes.
