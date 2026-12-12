import { test, expect } from '@playwright/test'
import { bank } from '../public/bank.js'
import { daily } from '../public/game.js'

const day = '2026-12-12'
const button = (page, name) => page.getByRole('button', { name, exact: true })
const play = (page) => button(page, 'Play daily').click()
const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('ucla-krillion.v1')))
async function checkWidth(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-12T20:00:00Z') })
  await page.goto('/')
  await page.evaluate(() => document.fonts.ready)
  await expect(page.getByRole('heading', { name: 'UCLA Krillion' })).toBeVisible()
  await checkWidth(page)
})

test('full daily from home, alias scoring, keyboard, review, share and persistence', async ({
  page,
}) => {
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'share', { value: undefined })
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text) => (window.copied = text) },
    })
  })
  await button(page, 'How to play').click()
  await expect(page.getByText('Editorial rarity')).toBeVisible()
  await page.keyboard.press('Escape')
  await play(page)
  const ids = daily(day)
  for (const [index, id] of ids.entries()) {
    const q = bank.get(id)
    await expect(page.locator('#prompt')).toHaveText(q.prompt)
    const input = page.locator('input')
    await expect(input).toBeFocused()
    await checkWidth(page)
    const answer = q.answers.at(-1)
    await expect(page.locator('#hint')).toHaveText('One guess. No speed bonus.')
    await input.fill('  ' + (answer.aliases[0] ?? answer.name).toUpperCase() + '! ')
    await input.press('Enter')
    await expect(page.locator('main .badge')).toHaveText('Deep cut +100')
    await expect(page.locator('.burst img')).toBeVisible()
    await expect(page.locator('.burst img')).toHaveCSS('animation-name', 'none')
    await expect(page.locator('main h2')).toHaveText(answer.name)
    await expect(page.locator('.examples a')).toHaveAttribute('href', q.url)
    await checkWidth(page)
    if (index === 0) await page.keyboard.press('Enter')
    else await button(page, index === 6 ? 'See results' : 'Next prompt').click()
  }
  await expect(page.locator('.results h2')).toHaveText('700 / 700 pts')
  await button(page, 'Share results').click()
  expect(await page.evaluate(() => window.copied)).toEqual(
    'UCLA Krillion • 2026-12-12\n⭐⭐⭐⭐⭐⭐⭐\n700/700 pts\nhttp://127.0.0.1:4173/',
  )
  await button(page, 'Review answers').click()
  await expect(page.locator('article')).toHaveCount(7)
  await expect(page.locator('article .fact')).toHaveCount(7)
  await page.locator('article').last().scrollIntoViewIfNeeded()
  await expect(button(page, 'Close')).toBeInViewport()
  await checkWidth(page)
  await button(page, 'Close').click()
  await page.reload()
  await expect(page.locator('.results h2')).toHaveText('700 / 700 pts')
  await button(page, 'Home').click()
  await expect(button(page, 'View results')).toBeVisible()
  await button(page, 'Statistics').click()
  await expect(page.getByText('700 pts')).toBeVisible()
  await expect(page.locator('#streak')).toHaveText('1 day')
})

test('blank, unsupported, reload, deadline, skip, save and resume', async ({ page }) => {
  await play(page)
  await page.locator('input').fill('  ')
  await button(page, 'Lock in').click()
  await expect(page.getByText('Type an answer or skip this prompt.')).toBeVisible()
  await page.locator('input').fill('...')
  await button(page, 'Lock in').click()
  await expect(page.locator('#prompt')).toBeVisible()
  await page.locator('input').fill('<b>made up</b>')
  await button(page, 'Lock in').click()
  await expect(page.locator('main h2')).toHaveText('Not on our list')
  await expect(page.getByText('Sample answers')).toBeVisible()
  await expect(page.locator('.guess')).toHaveText('“<b>made up</b>”')
  await expect(page.locator('.guess b')).toHaveCount(0)
  expect(JSON.stringify(await saved(page))).not.toContain('made up')
  await button(page, 'Next prompt').click()
  const deadline = (await saved(page))[day].deadline
  await page.clock.fastForward(16000)
  await page.reload()
  expect((await saved(page))[day].deadline).toBe(deadline)
  await page.clock.fastForward(10000)
  await expect(page.locator('main h2')).toHaveText('Time’s up')
  await button(page, 'Save & exit').click()
  await button(page, 'Resume daily').click()
  await button(page, 'Next prompt').click()
  await button(page, 'Skip prompt').click()
  await expect(page.locator('main h2')).toHaveText('Skipped')
  expect((await saved(page))[day].results).toHaveLength(3)
})

test('unlimited practice preserves partially completed daily and separates sharing', async ({
  page,
}) => {
  await play(page)
  await button(page, 'Skip prompt').click()
  await button(page, 'Save & exit').click()
  const snapshot = await saved(page)
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'share', { value: async ({ text }) => (window.shared = text) }),
  )
  await button(page, 'Practice').click()
  for (let i = 0; i < 7; i++) {
    const prompt = await page.locator('#prompt').textContent()
    expect(daily(day).map((id) => bank.get(id).prompt)).not.toContain(prompt)
    await button(page, 'Skip prompt').click()
    await button(page, i === 6 ? 'See results' : 'Next prompt').click()
  }
  await button(page, 'Share results').click()
  expect(await page.evaluate(() => window.shared)).toContain('Practice')
  await button(page, 'Play again').click()
  await expect(page.locator('#prompt')).toBeVisible()
  expect(await saved(page)).toEqual(snapshot)
  await expect(page.locator('#streak')).toHaveText('0 days')
})

test('midnight in Los Angeles replaces an active prompt regardless of device time zone', async ({
  page,
}) => {
  await page.clock.setSystemTime(new Date('2026-12-13T07:59:55Z'))
  await play(page)
  await page.clock.fastForward(6000)
  await expect(page.getByText('A new day in LA')).toBeVisible()
  await button(page, 'Close').click()
  await expect(page.locator('.stamp')).toContainText('Sun, Dec 13')
  await play(page)
  expect((await saved(page))['2026-12-13'].ids).toEqual(daily('2026-12-13'))
})

test('storage disabled and manual share fallback still allow play', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new Error('private')
      },
    })
    Object.defineProperty(navigator, 'share', { value: undefined })
    Object.defineProperty(navigator, 'clipboard', { value: undefined })
  })
  await page.reload()
  await expect(page.locator('#warning')).toContainText('Storage unavailable')
  await play(page)
  for (let i = 0; i < 7; i++) {
    await button(page, 'Skip prompt').click()
    await button(page, i === 6 ? 'See results' : 'Next prompt').click()
  }
  await button(page, 'Share results').click()
  await expect(page.locator('textarea')).toHaveValue(/0\/700 pts/)
})

test('a second tab sees the same running daily and a single scored answer', async ({
  page,
  context,
}) => {
  await play(page)
  const other = await context.newPage()
  await other.clock.install({ time: new Date('2026-12-12T20:00:00Z') })
  await other.goto('/')
  await button(other, 'Resume daily').click()
  const first = bank.get(daily(day)[0]).answers.at(-1)
  await page.locator('input').fill(first.name)
  await button(page, 'Lock in').click()
  await expect(other.locator('main h2')).toHaveText(first.name)
  await button(other, 'Next prompt').click()
  await expect(page.locator('#prompt')).toHaveText(bank.get(daily(day)[1]).prompt)
  expect((await saved(page))[day].results).toHaveLength(1)
})

test('timer stays readable and answer remains visible in a reduced keyboard viewport', async ({
  page,
}) => {
  await play(page)
  await page.setViewportSize({ width: 360, height: 390 })
  await page.clock.fastForward(20500)
  await expect(page.getByRole('timer')).toBeInViewport()
  await expect(page.locator('input')).toBeInViewport()
  await expect(button(page, 'Lock in')).toBeInViewport()
  await expect(page.locator('#hint')).toHaveText('Five seconds or less!')
})
