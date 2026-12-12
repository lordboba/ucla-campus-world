// Compare a built app with a previous local build without making network requests.
import { readFileSync } from 'node:fs'
import { resolve, basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const flags = process.argv.slice(2)
const root = resolve(flags.find((a) => !a.startsWith('--')) || '.', 'dist')
const held = flags.includes('--holdout')
const { bank } = await import(pathToFileURL(resolve(root, 'bank.js')))
const game = await import(pathToFileURL(resolve(root, 'game.js')))
const { daily, practice, normalize, match, start, submit, advance, score, shareText } = game
const probes = held
  ? JSON.parse(readFileSync('tests/holdout.json')).map(({ id, valid, invalid }) => [id, valid, invalid])
  : JSON.parse(readFileSync('evaluation/probes.json'))
const defects = []
const promptTable = {}
const words = new Map()
let failures = 0
let answers = 0
let aliases = 0
let long = 0
let normalized = 0
for (const q of bank.values()) {
  const keys = new Set()
  let slow = 0
  const tiers = [0, 0, 0, 0]
  const source = new URL(q.url)
  if (
    !/^(?:.+\.)?(?:ucla\.edu|uclabruins\.com|uclastore\.com)$/.test(source.hostname) ||
    source.protocol !== 'https:'
  )
    defects.push(q.id + ' source')
  for (const answer of q.answers) {
    answers++
    tiers[answer.tier]++
    aliases += answer.aliases.length
    const variants = [answer.name, ...answer.aliases]
    if (!variants.some((v) => v.length <= 18)) slow++
    for (const v of variants) {
      const key = normalize(v)
      if (!key || match(q.id, v) !== answer || match(q.id, ' ' + v.toUpperCase() + '! ') !== answer)
        failures++
      keys.add(key)
    }
  }
  if (!tiers.every((t) => t > 0) || q.answers.length < 4) defects.push(q.id + ' depth')
  if (['   ', 'the', '!!', 'no such answer'].some((v) => match(q.id, v))) defects.push(q.id + ' junk')
  words.set(q.id, keys)
  long += slow
  normalized += keys.size
  promptTable[q.id] = { tiers, keys: keys.size, over18: slow, chars: q.prompt.length }
}
const misses = probes.filter(([id, valid]) => !match(id, valid)).map(([id, v]) => [id, v])
const falseHits = probes.filter(([id, , invalid]) => match(id, invalid)).map(([id, , v]) => [id, v])
const overlap = (ids) =>
  ids.some((id, j) =>
    ids.slice(0, j).some((other) => [...words.get(id)].some((w) => words.get(other).has(w))),
  )
const rounds = new Set()
const narrowPairs = (ids) => {
  const n = ids.filter((id) => bank.get(id).answers.length <= 5).length
  return (n * (n - 1)) / 2
}
const noBalance =
  game.daily && readFileSync(resolve(root, 'game.js'), 'utf8').includes('./rotation.js')
    ? (await import(pathToFileURL(resolve(root, 'rotation.js')))).rotation(normalize, false).daily
    : null
const used = new Set()
const months = held ? 2031 : 2027
const out = {
  prompts: bank.size,
  sources: new Set([...bank.values()].map((q) => q.url)).size,
  answers,
  aliases,
  normalized,
  over18: long,
  mappingErrors: failures,
  probes: probes.length,
  misses: misses.length,
  falseHits: falseHits.length,
  days: 365,
  narrowPairs: 0,
  beforeBalancing: noBalance ? 0 : null,
  checklistClusters: 0,
  factNotes: [...bank.values()].filter((q) => q.fact).length,
  repeatYesterday: 0,
  repeatTwoDaysAgo: 0,
  sharedAnswerDays: 0,
  badRounds: 0,
  practiceOverlap: 0,
  practiceLeaks: 0,
  pipelineErrors: 0,
}
let yesterday = [],
  earlier = []
for (let i = 0; i < 365; i++) {
  const day = new Date(Date.UTC(months, 0, i + 1)).toISOString().slice(0, 10)
  const ids = daily(day)
  out.narrowPairs += narrowPairs(ids)
  if (noBalance) out.beforeBalancing += narrowPairs(noBalance(day))
  if (ids.filter((id) => bank.get(id).url.includes('traditions-keeper')).length > 1)
    out.checklistClusters++
  if (
    ids.length !== 7 ||
    new Set(ids.map((id) => bank.get(id).category)).size !== 7 ||
    String(daily(day)) !== String(ids)
  )
    out.badRounds++
  out.repeatYesterday += ids.filter((id) => yesterday.includes(id)).length
  out.repeatTwoDaysAgo += ids.filter((id) => earlier.includes(id)).length
  if (
    ids.some((id, j) =>
      ids.slice(0, j).some((other) => [...words.get(id)].some((w) => words.get(other).has(w))),
    )
  )
    out.sharedAnswerDays++
  rounds.add([...ids].sort().join())
  const p = practice(day, 'trial-' + i)
  if (overlap(p)) out.practiceOverlap++
  if (p.some((id) => ids.includes(id)) || new Set(p).size !== 7) out.practiceLeaks++
  let round = start(ids, 0)
  ids.forEach((id, n) => {
    used.add(id)
    const answer = bank.get(id).answers.find((a) => a.tier === 3)
    const t = n * 50000
    round = advance(round, t)
    if (
      submit(round, ' ', t) !== round ||
      submit(round, answer.name, t + 25000).results.at(-1).reason !== 'Time’s up'
    )
      out.pipelineErrors++
    round = submit(round, answer.name, t + 24999)
  })
  if (
    score(round) !== 700 ||
    !game.validRound(JSON.parse(JSON.stringify(round))) ||
    shareText(round, day, '/').split('\n')[1] !== '⭐'.repeat(7)
  )
    out.pipelineErrors++
  earlier = yesterday
  yesterday = ids
}
out.uniqueSets = rounds.size
out.promptsSeen = used.size
out.layoutChecks = 0
out.clipped = 0
out.enterErrors = 0
out.motionErrors = 0
out.shareErrors = 0
out.screens = 0
out.offscreenInputs = 0
out.offscreenReveals = 0
out.horizontalOverflow = 0

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
const sizes = held
  ? [
      [375, 667],
      [393, 852],
      [812, 375],
      [1366, 768],
    ]
  : [
      [320, 568],
      [390, 844],
      [844, 390],
      [1440, 900],
    ]
for (const [width, height] of sizes) {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' })
  page.on('pageerror', (e) => defects.push(e.message))
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.host !== 'local.invalid') return route.abort()
    return route.fulfill({ path: resolve(root, basename(url.pathname) || 'index.html') })
  })
  const day = held ? '2031-05-17' : '2026-12-12'
  await page.clock.install({ time: new Date(day + 'T20:00:00Z') })
  await page.goto('http://local.invalid/')
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'share', { value: async ({ text }) => (window.scoreText = text) })
    return document.fonts.ready
  })
  async function check(selector, stage) {
    const clipped = await page.locator(selector).evaluateAll((nodes) =>
      nodes
        .filter((el) => {
          const r = el.getBoundingClientRect()
          return r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth
        })
        .map((el) => el.dataset.action || el.tagName),
    )
    out.layoutChecks++
    if (clipped.length) {
      out.clipped++
      defects.push([width, stage, ...clipped])
    }
  }
  await check('main button', 'home')
  await page.locator('[data-action=daily]').click()
  for (const [i, id] of daily(day).entries()) {
    await check('main input, main button', 'input ' + i)
    if (i && (await page.locator('#hint').textContent()) === 'Type an answer or skip this prompt.')
      out.enterErrors++
    await page.locator('input').fill(bank.get(id).answers.find((a) => a.tier === 3).name)
    await page.keyboard.press('Enter')
    await check('[data-action=next]', 'reveal ' + i)
    if (await page.evaluate(() => document.getAnimations().length)) out.motionErrors++
    await page.keyboard.press('Enter')
  }
  await check('main button', 'results')
  await page.locator('[data-action=share]').click()
  if (
    (await page.evaluate(() => window.scoreText)) !==
    shareText({ results: Array(7).fill({ tier: 3 }) }, day, 'http://local.invalid/')
  )
    out.shareErrors++
  const seen = new Set()
  for (let offset = 1; seen.size < bank.size && offset <= 15; offset++) {
    const now = Date.parse(day + 'T20:00:00Z') + offset * 86400000
    const ids = daily(game.pacificDay(now))
    if (ids.every((id) => seen.has(id))) continue
    await page.clock.setSystemTime(now)
    await page.reload()
    await page.evaluate(() => document.fonts.ready)
    await page.locator('[data-action=daily]').click()
    for (const id of ids) {
      const answer = bank.get(id).answers.at(-1).name
      const result = await page.evaluate((text) => {
        const clipped = (selector) =>
          [...document.querySelectorAll(selector)].some((el) => {
            const r = el.getBoundingClientRect()
            return r.top < 0 || r.bottom > innerHeight
          })
        const input = clipped('main input,main button')
        let overflow = document.documentElement.scrollWidth > innerWidth
        document.querySelector('input').value = text
        document.querySelector('form').requestSubmit()
        const reveal = clipped('main button')
        overflow ||= document.documentElement.scrollWidth > innerWidth
        document.querySelector('[data-action=next]').click()
        return { input, reveal, overflow }
      }, answer)
      if (seen.has(id)) continue
      seen.add(id)
      out.screens++
      out.offscreenInputs += Number(result.input)
      out.offscreenReveals += Number(result.reveal)
      out.horizontalOverflow += Number(result.overflow)
      if (result.input || result.reveal || result.overflow) defects.push([width, id, result])
    }
  }
  if (seen.size !== bank.size) defects.push('Missing screens')
  await page.close()
}
await browser.close()
console.log(
  JSON.stringify(
    {
      split: held ? 'holdout' : 'development',
      metrics: out,
      defects,
      misses,
      falseHits,
      ...(flags.includes('--detail') ? { promptTable } : {}),
    },
    null,
    2,
  ),
)
if (
  flags.includes('--gate') &&
  (defects.length ||
    failures ||
    long ||
    out.uniqueSets < 350 ||
    out.narrowPairs > out.beforeBalancing ||
    out.practiceOverlap ||
    out.checklistClusters ||
    out.factNotes !== bank.size ||
    out.badRounds ||
    out.practiceLeaks ||
    out.pipelineErrors ||
    out.motionErrors ||
    out.enterErrors ||
    out.shareErrors ||
    out.repeatYesterday ||
    out.repeatTwoDaysAgo ||
    out.sharedAnswerDays ||
    used.size !== bank.size ||
    falseHits.length ||
    misses.length / probes.length > 0.15)
)
  process.exitCode = 1
