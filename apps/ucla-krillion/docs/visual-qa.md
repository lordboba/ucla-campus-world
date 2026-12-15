# Visual playtest of the first playable version

Baseline commit `021db17`, served locally at the built root path in headless Chromium 156.0.8078.79. This independent review covers the original interface. Use the final evaluation report to check what changed.

## What the browser showed

The campus scene was immediately recognizable on a wide screen. The bear, the two towers and the large title made the page feel like the start of an arcade game. In portrait, open sky separates the controls from the scene. The 100-point star was a clear reward even with motion off. The next button felt harder to find on short screens because it moved with the amount of text after every reveal.

I played the same seven prompts at eight screen sizes through the Play daily button and advanced with Enter. I used known answers to trigger the highest tier consistently. These scripted perfect scores are a visual fixture. They give no evidence of human difficulty.

On the December 12 daily at 844 × 390, the bottom edges of Play daily and Practice sat at 393 and 461 pixels from the top. Lock in and Skip ended at 398 and 452 pixels. After Marina Aquatic Center earned 100, Next prompt ended at 499 pixels. Review answers ended at 417 pixels on the results screen. All were reachable by scrolling. A timer makes that extra movement expensive.

## All-prompt layout sweep

I drove the December 12–17, 2026 dailies with the page clock set to noon Pacific. I submitted the last listed deep cut for every prompt and recorded the first occurrence of each ID, after font loading and layout. Counts below show how often the rounded bottom edge of an action exceeded the viewport, out of 35 prompts per size. The final column includes the results button after prompt seven.

| Viewport in CSS pixels | Lock in | Skip | Next or results |
| --- | ---: | ---: | ---: |
| 1440 × 900 | 0 | 0 | 0 |
| 390 × 844 | 0 | 0 | 0 |
| 320 × 568 | 0 | 0 | 16–17 |
| 844 × 390 | 33 | 35 | 35 |
| 667 × 375 | 33 | 35 | 35 |
| 390 × 365 keyboard simulation | 0 | 5 | N/A |

On the smallest phone, allowing one extra animation frame before waiting on fonts changed the Next count from 16 to 17. All 210 prompt views kept the answer input visible. Neither prompts nor reveals exceeded the viewport width. The keyboard simulation keeps the viewport short even after the keyboard would normally dismiss, so only the input state is graded there. The separate single-round checks also included 768 × 1024 and 1024 × 700.

## Keyboard, motion and contrast

- Tab reached streak, sound, stats, help and daily in order. Enter opened help, Escape returned focus to help and starting a prompt focused the labeled textbox. Enter on a reveal advanced to the next textbox. The ordinary phone controls measured at least 44 pixels high.
- At the end of the review dialog, the close button had scrolled 1,142 pixels above the viewport on 390 × 844. A sticky header would keep it available to touch users.
- Default motion showed the logo glow and star rotation and pop. With reduced motion, Chromium reported zero active animations on the sampled home, prompt, reveal and results screens. The star and numerical score remained.
- Relative luminance ratios calculated from CSS colors were 13.94 for body text on cream, 6.91 for muted text, 6.06 for blue labels, 9.72 on the primary button and 5.01 for the placeholder on white. The timer fills reached only 2.94 and 2.69 against the empty track. The urgent time text stayed legible at 6.43.
- The blue keyboard focus outline around Sound almost disappeared against the blue phone sky. Its ratio against the fallback blue was 1.95. A two-tone white and navy ring remained visible in a browser-only prototype. The focus halo on the textbox was also pale, though its solid blue border remained visible.

## Delivery and iteration priorities

The browser requested ten same-origin resources in addition to HTML. Summing resource and navigation encoded body sizes on the home screen gave 278,774 bytes in portrait and 468,400 bytes on desktop. Only the appropriate background loaded. Across eight local visits, first contentful paint ranged from 44 to 180 ms. These timings describe an unthrottled local server. Hardware, mobile browser chrome, real soft keyboards, screen readers and public-network latency were outside this test.

1. Bring lock, skip and next into view first. Try two columns for landscape, a smaller star for short heights and shorter vertical gaps.
2. Keep the review close button visible during scrolling. Darken timer fills and use a two-tone keyboard outline.
3. Preserve the campus silhouette with a background gradient behind the card. Of two temporary CSS overlays, the stronger version put a golden glow just above the hills, at 56% of desktop height and 77% on phones. Fading it out before the foreground kept the bear and grass distinct. Keep the point value visible throughout every celebration.
