import { bank } from './bank.js'
import { rotation } from './rotation.js'

export const duration = 25_000
export const tiers = [
  { label: 'Common', points: 10, symbol: '🟦' },
  { label: 'Uncommon', points: 30, symbol: '🟩' },
  { label: 'Rare', points: 60, symbol: '🟪' },
  { label: 'Deep cut', points: 100, symbol: '⭐' },
]

const calendar = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
export const pacificDay = (now = Date.now()) => calendar.format(now)
export const dateLabel = (day) =>
  new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
const dayIndex = (day) => Date.parse(day) / 86400000

export const {daily,practice}=rotation(normalize)

export function normalize(text) {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .trim()
    .replace(/^(?:the\s+)?ucla\s+/, '')
    .replace(/^the\s+/, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]/g, '')
}

export function match(id, text) {
  const value = normalize(text)
  if (!value) return null
  return (
    bank
      .get(id)
      .answers.find((a) => [a.name, ...a.aliases].some((alias) => normalize(alias) === value)) ?? null
  )
}

export const score = (round) =>
  round.results.reduce((sum, result) => sum + (tiers[result.tier]?.points ?? 0), 0)
export const completed = (round) => round?.results.length === 7
export const start = (ids, now) => ({ ids, results: [], deadline: now + duration })

// A null deadline is the untimed reveal screen. Never store raw user text.
export function submit(round, text, now, skip = false) {
  if (round.deadline === null) return round
  const timedOut = now >= round.deadline
  if (!timedOut && !skip && !/[a-z0-9]/i.test(text.normalize('NFKD'))) return round
  const id = round.ids[round.results.length]
  const answer = !timedOut && !skip && match(id, text.trim())
  const result = answer
    ? { name: answer.name, tier: answer.tier }
    : { reason: timedOut ? 'Time’s up' : skip ? 'Skipped' : 'Not on our list' }
  return { ...round, results: [...round.results, result], deadline: null }
}

export function advance(round, now) {
  if (completed(round) || round.deadline !== null) return round
  return { ...round, deadline: now + duration }
}

export function validRound(round) {
  return (
    Array.isArray(round?.ids) &&
    round.ids.length === 7 &&
    new Set(round.ids).size === 7 &&
    round.ids.every((id) => bank.has(id)) &&
    Array.isArray(round.results) &&
    round.results.length <= 7 &&
    round.results.every(
      (r, i) =>
        r &&
        (['Time’s up', 'Skipped', 'Not on our list'].includes(r.reason)
          ? r.name === undefined && r.tier === undefined
          : bank.get(round.ids[i]).answers.some((a) => a.name === r.name && a.tier === r.tier)),
    ) &&
    (round.deadline === null
      ? round.results.length > 0
      : Number.isFinite(round.deadline) && !completed(round))
  )
}

export function streak(history, today) {
  const days = new Set(
    Object.keys(history)
      .filter((key) => completed(history[key]))
      .map(dayIndex),
  )
  let cursor = dayIndex(today)
  if (!days.has(cursor)) cursor--
  let count = 0
  while (days.has(cursor--)) count++
  return count
}

export function shareText(round, day, url) {
  const blocks = round.results.map((r) => tiers[r.tier]?.symbol ?? '⬜').join('')
  return ['UCLA Krillion • ' + (day || 'Practice'), blocks, score(round) + '/700 pts', url].join('\n')
}
