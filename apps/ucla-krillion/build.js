import { cpSync, copyFileSync, mkdirSync } from 'node:fs'
import { bank, groups } from './public/bank.js'
import { match } from './public/game.js'

if (bank.size !== 35 || Object.values(groups).some(group => group.length !== 5)) {
  throw new Error('Expected seven categories with five unique prompts each')
}
for (const q of bank.values()) {
  if (!q.fact || !q.url || new Set(q.answers.map(a => a.tier)).size !== 4) {
    throw new Error('Missing fact, source or answer tier for ' + q.id)
  }
  for (const answer of q.answers) {
    for (const alias of [answer.name, ...answer.aliases]) {
      if (match(q.id, alias) !== answer) throw new Error('Ambiguous answer in ' + q.id + ': ' + alias)
    }
  }
}

mkdirSync('dist', { recursive: true })
cpSync('public', 'dist', { recursive: true })
for (const [folder, font, variant] of [
  ['@fontsource-variable', 'nunito', 'wght'],
  ['@fontsource', 'lilita-one', '400'],
  ['@fontsource', 'press-start-2p', '400'],
]) {
  const path = 'node_modules/' + folder + '/' + font
  copyFileSync(
    path + '/files/' + font + '-latin-' + variant + '-normal.woff2',
    'dist/' + font + '.woff2',
  )
  copyFileSync(path + '/LICENSE', 'dist/' + font + '-LICENSE.txt')
}
console.log('Built UCLA Krillion in dist/ with ' + bank.size + ' prompts')
