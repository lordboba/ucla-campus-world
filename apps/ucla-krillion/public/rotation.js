import { bank, groups } from './bank.js'

// A column is the five prompts from one category in play order.
// Even blocks stand alone. Odd blocks bridge their two neighbors, so
// clients can jump to any date without replaying a season of games.
function permutations(items) {
  if (items.length === 1) return [items]
  return items.flatMap((id) => permutations(items.filter((v) => v !== id)).map((rest) => [id, ...rest]))
}
const columns = Object.values(groups).map((group) => permutations(group.map((q) => q.id)))

function shuffled(items, key) {
  let state = 2166136261
  for (const char of key) state = Math.imul(state ^ char.charCodeAt(0), 16777619)
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    const j = Math.floor((state / 2 ** 32) * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

// Derive incompatible pairs from every accepted spelling, including short forms.
export function rotation(normalize, optimize = true) {
  const conflicts = new Map([...bank.keys()].map((id) => [id, new Set()]))
  const owners = new Map()
  for (const q of bank.values())
    for (const answer of q.answers) {
      for (const name of [answer.name, ...answer.aliases]) {
        const key = normalize(name)
        const prior = owners.get(key) ?? new Set()
        for (const other of prior) {
          if (other === q.id) continue
          conflicts.get(other).add(q.id)
          conflicts.get(q.id).add(other)
        }
        prior.add(q.id)
        owners.set(key, prior)
      }
    }

  const compatible = (a, b) => !conflicts.get(a).has(b)
  // Each search assigns at most seven columns. Backtracking prevents a
  // choice early in a block from forcing a duplicate answer at the end.
  function solve(options, chosen = []) {
    if (chosen.length === options.length) return chosen
    for (const candidate of options[chosen.length]) {
      if (!chosen.every((col) => col.every((id, i) => compatible(id, candidate[i])))) continue
      const solution = solve(options, [...chosen, candidate])
      if (solution) return solution
    }
  }
  // Avoid clusters of prompts with five or fewer distinct answers. Each
  // accepted swap strictly lowers the number of such pairs in the block.
  function balance(schedule, options) {
    const narrow = (id) => bank.get(id).answers.length <= 5
    const count = (i) => schedule.filter((col) => narrow(col[i])).length
    for (let step = 0; step < 10; step++) {
      let improved = false
      for (const [j, col] of schedule.entries()) {
        for (let a = 0; a < 5; a++) {
          if (!narrow(col[a]) || count(a) < 2) continue
          for (let b = 0; b < 5; b++) {
            if (narrow(col[b]) || count(b) >= count(a) - 1) continue
            const swap = [...col]
            ;[swap[a], swap[b]] = [swap[b], swap[a]]
            if (!options[j].some((v) => v.every((id, i) => id === swap[i]))) continue
            if (
              schedule.some(
                (other, k) =>
                  k !== j && (!compatible(swap[a], other[a]) || !compatible(swap[b], other[b])),
              )
            )
              continue
            schedule[j] = swap
            improved = true
            break
          }
          if (improved) break
        }
        if (improved) break
      }
      if (!improved) break
    }
    return schedule
  }
  const cache = new Map()
  function block(n) {
    if (cache.has(n)) return cache.get(n)
    const bothSides = n % 2 !== 0
    const before = bothSides && block(n - 1)
    const after = bothSides && block(n + 1)
    const options = columns.map((col, j) => {
      const shuffledColumn = shuffled(col, n + '-' + j)
      if (!bothSides) return shuffledColumn
      return shuffledColumn.filter(
        (c) =>
          !before[j].slice(-2).includes(c[0]) &&
          before[j].at(-1) !== c[1] &&
          !after[j].slice(0, 2).includes(c.at(-1)) &&
          after[j][0] !== c.at(-2),
      )
    })
    const result = solve(options)
    if (!result) throw Error('No valid rotation for block ' + n)
    if (cache.size >= 8) cache.delete(cache.keys().next().value)
    if (optimize) balance(result, options)
    cache.set(n, result)
    return result
  }

  function daily(day) {
    const index = Date.parse(day) / 86400000
    const n = Math.floor(index / 5)
    return shuffled(
      block(n).map((col) => col[index - n * 5]),
      day,
    )
  }
  function practice(day, key) {
    const excluded = new Set(daily(day))
    const options = Object.values(groups).map((group) =>
      shuffled(
        group.filter((q) => !excluded.has(q.id)).map((q) => [q.id]),
        key + group[0].id,
      ),
    )
    return shuffled(solve(options).flat(), key)
  }
  return { daily, practice }
}
