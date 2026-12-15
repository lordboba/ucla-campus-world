import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bank, groups } from '../public/bank.js'
import {
  pacificDay,
  daily,
  practice,
  validRound,
  start,
  advance,
  submit,
  duration,
  score,
  completed,
  streak,
  shareText,
  match,
  normalize,
} from '../public/game.js'

const date = '2026-12-12'
const fixture = ['outdoors', 'plants', 'plaza', 'lead', 'venue', 'art', 'buffet']
const perfect = fixture.reduce(
  (round, id, i) => submit(advance(round, i), bank.get(id).answers.at(-1).name, i),
  start(fixture, 0),
)

test('Los Angeles midnight in winter, summer and daylight saving transitions', () => {
  for (const [instant, day] of [
    ['2026-12-12T07:59:59Z', '2026-12-11'],
    ['2026-12-12T08:00:00Z', date],
    ['2026-07-01T06:59:59Z', '2026-06-30'],
    ['2026-07-01T07:00:00Z', '2026-07-01'],
    ['2026-03-08T10:00:00Z', '2026-03-08'],
    ['2026-11-01T09:00:00Z', '2026-11-01'],
  ])
    assert.equal(pacificDay(Date.parse(instant)), day)
})

test('stable seven-prompt dailies cover the bank without adjacent repeats', () => {
  assert.deepEqual(daily(date), [
    'weyburn',
    'filming',
    'plaza',
    'highlights',
    'both',
    'schools',
    'avenue',
  ])
  const seen = new Set()
  let previous = [],
    earlier = []
  for (let n = 0; n < 365; n++) {
    const day = new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10)
    const ids = daily(day)
    assert.equal(ids.length, 7)
    assert.equal(new Set(ids.map((id) => bank.get(id).category)).size, 7)
    ids.forEach((id) => {
      assert(!previous.includes(id) && !earlier.includes(id))
      seen.add(id)
    })
    earlier = previous
    previous = ids
  }
  assert.equal(seen.size, bank.size)
})

test('practice picks all seven categories, varies, and excludes today', () => {
  const seen = new Set()
  for (let i = 0; i < 100; i++) {
    const ids = practice(date, String(i))
    assert.equal(new Set(ids.map((id) => bank.get(id).category)).size, 7)
    assert(!ids.some((id) => daily(date).includes(id)))
    seen.add(ids.join())
  }
  assert(seen.size > 90)
})

test('all answer variants map to their original tier and each prompt has a source', () => {
  assert.equal(bank.size, Object.values(groups).flat().length)
  for (const q of bank.values()) {
    assert.match(q.url, /^https:\/\//)
    assert.deepEqual(new Set(q.answers.map((a) => a.tier)), new Set([0, 1, 2, 3]))
    for (const a of q.answers) {
      for (const option of [a.name, ...a.aliases]) assert.equal(match(q.id, option), a)
    }
  }
})

test('supports accents, punctuation, common shorthand, no substring guesses', () => {
  assert.equal(normalize(' UCLA BRUIN   Café!! '), 'bruincafe')
  assert.equal(match('libraries', 'Y.R.L.').tier, 0)
  assert.equal(match('buffet', 'b-plate').tier, 0)
  assert.equal(match('champion', 'women’s water polo').tier, 2)
  assert.equal(match('original', 'KINSEY').name, 'Kaplan Hall')
  assert.equal(match('outdoors', 'M.A.C.').tier, 3)
  for (const value of ['', '!!', 'bruin', 'x', '__proto__', 'Powell or Royce'])
    assert.equal(match('original', value), null)
})

test('deadline is strict and speed never affects points', () => {
  const round = start(fixture, 0)
  assert.equal(duration, 25_000)
  assert.equal(score(submit(round, 'mac', 0)), 100)
  assert.equal(score(submit(round, 'mac', duration - 1)), 100)
  const late = submit(round, 'mac', duration)
  assert.equal(score(late), 0)
  assert.equal(late.results[0].reason, 'Time’s up')
  assert.equal(submit(late, 'mac', duration + 1), late)
  assert.equal(advance(late, 75000).deadline, 100000)
  assert.equal(advance(round, 500), round)
})

test('blank stays active, skip and unsupported answers spend one prompt without storing input', () => {
  const round = start(fixture, 0)
  assert.equal(submit(round, '   ', 1), round)
  assert.deepEqual(submit(round, 'wrong', 2).results, [{ reason: 'Not on our list' }])
  assert.deepEqual(submit(round, '', 3, true).results, [{ reason: 'Skipped' }])
})

test('perfect round capped at 700 and share excludes spoilers', () => {
  assert(completed(perfect))
  assert.equal(score(perfect), 700)
  assert.equal(advance(perfect, 5000), perfect)
  assert.equal(
    shareText(perfect, date, 'https://example.org/'),
    'UCLA Krillion • 2026-12-12\n⭐⭐⭐⭐⭐⭐⭐\n700/700 pts\nhttps://example.org/',
  )
})

test('streak survives until midnight after last completion, broken on missed days', () => {
  const history = { '2026-12-09': perfect, '2026-12-11': perfect, [date]: start(fixture, 0) }
  assert.equal(streak(history, date), 1)
  history[date] = perfect
  assert.equal(streak(history, date), 2)
  assert.equal(streak(history, '2026-12-13'), 2)
  assert.equal(streak(history, '2026-12-14'), 0)
})

test('reject malformed saved data, unknown ids and untrusted result text', () => {
  assert(validRound(JSON.parse(JSON.stringify(perfect))))
  assert(validRound(start(fixture, 0)))
  for (const bad of [
    null,
    {},
    { ...perfect, deadline: 1 },
    { ...perfect, ids: ['bogus', ...fixture.slice(1)] },
    { ...perfect, results: [{ name: '<svg>', tier: 3 }] },
    { ...perfect, results: [{ reason: '<svg>' }] },
  ])
    assert(!validRound(bad))
})

test('a round cannot award the same name twice or ask two checklist questions', () => {
  for (let i = 0; i < 365; i++) {
    const date = new Date(Date.UTC(2028, 0, i + 1)).toISOString().slice(0, 10)
    for (const ids of [daily(date), practice(date, String(i))]) {
      const owners = new Map()
      const questions = ids.map((id) => bank.get(id))
      assert(questions.filter((q) => q.url.includes('traditions-keeper')).length <= 1)
      for (const q of questions)
        for (const answer of q.answers)
          for (const value of [answer.name, ...answer.aliases]) {
            const key = normalize(value)
            assert(!owners.has(key) || owners.get(key) === q.id)
            owners.set(key, q.id)
          }
    }
  }
})

test('respect qualifiers, shortcuts and the specific campus landmark requested', () => {
  for (const q of bank.values()) assert(q.fact?.length > 10, q.id)
  assert.equal(match('champion', 'women’s baseball'), null)
  assert.equal(match('champion', 'men’s softball'), null)
  assert.equal(match('outdoors', 'Sunset Recreation Center').name, 'Sunset Canyon Recreation Center')
  assert.equal(match('swim', 'Sunset Rec'), null)
  assert.equal(match('engineering', 'Comp Sci & Engineering').tier, 3)
})
