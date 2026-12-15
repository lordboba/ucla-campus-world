// Read two reports and print a recommendation. Never modify a candidate.
import { readFileSync } from 'node:fs'
const [before, after] = process.argv.slice(2).map((p) => JSON.parse(readFileSync(p)))
if (!after || before.split !== after.split || before.metrics.probes !== after.metrics.probes)
  throw Error('Pass two reports from the same evaluation split')
const old = before.metrics
const next = after.metrics
const costs = [
  'mappingErrors',
  'over18',
  'misses',
  'falseHits',
  'narrowPairs',
  'checklistClusters',
  'repeatYesterday',
  'repeatTwoDaysAgo',
  'sharedAnswerDays',
  'practiceOverlap',
  'practiceLeaks',
  'pipelineErrors',
  'badRounds',
  'clipped',
  'enterErrors',
  'motionErrors',
  'shareErrors',
  'offscreenInputs',
  'offscreenReveals',
  'horizontalOverflow',
]
const benefits = ['promptsSeen', 'factNotes']
const regressions = [],
  gains = []
for (const key of [...costs, ...benefits]) {
  const change = (next[key] - old[key]) * (costs.includes(key) ? -1 : 1)
  if (!Number.isFinite(change)) throw Error('Missing comparable metric ' + key)
  if (!change) continue
  ;(change > 0 ? gains : regressions).push([key, old[key], next[key]])
}
if (next.uniqueSets < 350) regressions.push(['uniqueSets', old.uniqueSets, next.uniqueSets])
console.log(
  JSON.stringify(
    {
      gains,
      regressions,
      uniqueSets: [old.uniqueSets, next.uniqueSets],
      recommendation: regressions.length
        ? 'review or revert'
        : gains.length
          ? 'retain if checks and review pass'
          : 'stop at plateau',
    },
    null,
    2,
  ),
)
if (regressions.length) process.exitCode = 1
