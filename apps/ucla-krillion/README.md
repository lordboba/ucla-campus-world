# UCLA Krillion

An unofficial, single-player campus trivia game. No affiliation with UCLA, the Daily Bruin or Krillion. All code, questions and artwork were created for this app. The pixel landscapes are AI-generated. No official logos, copied prompts or third-party game assets are included.

![UCLA Krillion title screen with a bear looking across the lawn at Royce Hall](docs/desktop.webp)

## Play locally

Use Node.js 22 or 24 and npm. From the repository root, run

```sh
cd apps/ucla-krillion
npm ci
npm run build
npm start
```

Open [localhost:3000](http://localhost:3000/). The server reads the compiled `dist/` directory. Rebuild after edits. Use `PORT=3001 npm start` for a different port. This directory is a standalone package. The campus simulator's root commands and Workers configuration do not build or serve this app.

## How a round works

- Choose **Play daily** for seven prompts shared by everyone on the same Los Angeles calendar date. A new set replaces unfinished rounds at midnight Pacific, including daylight saving changes.
- Type one answer and press Enter or **Lock in** within 25 seconds. Blank and punctuation-only guesses stay on the clock. Skips, timeouts and answers outside the list score zero. An answer received at the deadline counts as late.
- After each prompt, inspect sample answers, points and a source link. The recap includes a fact for each prompt. Press Enter again or select **Next prompt** to start the next clock. The top-right question mark opens the rules between prompts.
- Finish the seventh prompt for a streak credit, even with zero points. Review the full round, then share a spoiler-free line of colored squares and stars. The game uses the device share sheet, clipboard or a selectable text fallback.
- **Practice** draws seven different prompts from outside the day's set. Replay as often as you like. Practice is in memory and never writes to daily history.

### Scoring

Every accepted answer has a hand-assigned tier. Rarity reflects editorial judgment about campus familiarity. There is no speed bonus or live player-frequency data.

| Tier | Points | Guideline |
| --- | ---: | --- |
| Common | 10 | A campus icon or obvious first guess |
| Uncommon | 30 | Familiar to regular visitors or students |
| Rare | 60 | A less prominent alternative or more specific detail |
| Deep cut | 100 | Niche knowledge, an overlooked location or a less-remembered year |

Seven deep cuts score 700 points. The score and timer run on the device. This is a casual honor-system game. Changing the clock or clearing browser data can affect play.

### Content and privacy

[The bank](public/bank.js) has 35 prompts in seven categories, 333 answer entries and 702 alternate spellings or names. The source URL on each question links to a UCLA, ASUCLA, athletics or museum page. Sources checked December 2026 include [Dining](https://dining.ucla.edu/dining-locations/), [Library](https://www.library.ucla.edu/visit/locations/), [Alumni](https://alumni.ucla.edu/you-see-la-central-campus/), [True Bruin traditions](https://newstudents.ucla.edu/transition-programs/traditions-keeper/), [Athletics](https://uclabruins.com/ncaa-championships) and [BruinBus](https://transportation.ucla.edu/getting-around-campus/bruinbus). Recheck menus, routes, degrees, records and store listings before each academic year. The lists are finite and may miss valid answers.

The scheduler uses seven categories of five. Each block of five days uses every prompt once, with a minimum three-day gap across blocks. A round cannot contain two prompts sharing an accepted spelling. If you resize the bank, update the scheduler and rerun the evaluation first. The daily seed uses the Pacific date and the order of the bank. Coordinate changes at a date boundary so clients running different releases see consistent prompts. Keep IDs, canonical answers and tiers stable for saved results. Add aliases after the display name separated by pipes. The build checks that each alias resolves to the intended answer.

There is no login, remote database, analytics, external font request or runtime API. Daily prompt IDs, canonical matches or miss reasons, tiers and deadlines are saved under `ucla-krillion.v1` in local storage. Session storage remembers the active screen. A missed guess appears briefly on its reveal screen and is never saved. If storage is blocked the game falls back to the current page's memory. Sound starts muted. The interface respects reduced motion. Nunito, Lilita One and Press Start 2P are bundled locally with their OFL licenses.

See the [content review](docs/fact-audit.md) for the 35 source checks and the [playtest report](docs/evaluation.md) for both tuning passes, results, limitations and repeatable offline evaluation commands. [See the mobile layout](docs/mobile.webp).

## Checks

From this directory, run

```sh
npm test
npx playwright install chromium
npm run test:e2e
```

With a compatible Chromium already installed, skip the browser download and use `CHROMIUM_PATH=/usr/bin/chromium npm run test:e2e`. Playwright builds and serves the production output at port 4173. The suite drives the home page at desktop and phone sizes in three time zones. Repository-level CI checks the simulator separately.

## Cloudflare Pages setup for later

Use a **separate Pages project** when ready to publish. Connecting a Git repository and completing the setup can start a deployment. The game needs no changes to the root Wrangler config, Workers, DNS, D1 or secrets.

| Setting | Value |
| --- | --- |
| Repository | `lordboba/ucla-campus-world` |
| Root directory | `apps/ucla-krillion` |
| Framework preset | None |
| Build command | `npm ci && npm run build` |
| Build output directory | `dist` |
| Node version | 22 or 24, including dev dependencies for the build |
| Production branch | A release branch containing this directory, or `main` only after merge |

Select **Workers & Pages → Create application → Pages**, connect the private repository, apply the settings above, and check branch controls before the first deployment. Limit build watch paths to `apps/ucla-krillion/*` if desired. Disable preview branches unless you intend to publish previews. The alternative for a Direct Upload project is to build locally and upload the contents of `dist/` only.

See Cloudflare's [build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/), [monorepo configuration](https://developers.cloudflare.com/pages/configuration/monorepos/) and [branch controls](https://developers.cloudflare.com/pages/configuration/branch-build-controls/).
