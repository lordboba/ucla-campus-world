import { bank } from './bank.js'
import { logo, icon } from './art.js'
import {
  daily,
  practice,
  start,
  submit,
  advance,
  completed,
  score,
  tiers,
  duration,
  pacificDay,
  dateLabel,
  validRound,
  streak,
  shareText,
} from './game.js'

const $ = (selector) => document.querySelector(selector)
const main = $('#game')
const dialog = $('dialog')
const saveKey = 'ucla-krillion.v1'
let today = pacificDay()
let mode = 'home'
let training
let sound = false
let audio
let saved = true
let history = load()

function load() {
  try {
    const data = JSON.parse(localStorage.getItem(saveKey) || '{}')
    return Object.fromEntries(
      Object.entries(data).filter(
        ([day, round]) => /^\d{4}-\d{2}-\d{2}$/.test(day) && validRound(round),
      ),
    )
  } catch {
    storageWarning()
    return {}
  }
}

function storageWarning() {
  saved = false
  $('#warning').textContent = 'Storage unavailable. Daily progress will only last in this tab.'
}

function active() {
  return mode === 'daily' ? history[today] : training
}

function update(round) {
  if (mode === 'daily') {
    history[today] = round
    try {
      localStorage.setItem(saveKey, JSON.stringify(history))
    } catch {
      storageWarning()
    }
  } else {
    training = round
  }
  render()
}

function chime(notes) {
  if (!sound || !window.AudioContext) return
  audio ??= new AudioContext()
  if (audio.state === 'suspended') audio.resume().catch(() => {})
  notes.forEach((frequency, i) => {
    const at = audio.currentTime + i * 0.085
    const wave = audio.createOscillator()
    const gain = audio.createGain()
    wave.type = 'triangle'
    wave.frequency.value = frequency
    gain.gain.setValueAtTime(0.08, at)
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.22)
    wave.connect(gain).connect(audio.destination)
    wave.start(at)
    wave.stop(at + 0.23)
  })
}

function controls() {
  const days = streak(history, today)
  $('#streak').innerHTML = icon('fire') + days + ' day' + (days === 1 ? '' : 's')
  $('#streak').setAttribute('aria-label', days + ' day streak. View history')
  $('#sound').innerHTML = icon(sound ? 'sound' : 'mute')
  $('#sound').setAttribute('aria-pressed', String(sound))
  $('#stats').innerHTML = icon('stats')
  $('#help').innerHTML = icon('help')
  const timed = mode !== 'home' && active()?.deadline != null
  for (const button of document.querySelectorAll('header button')) {
    button.title = button.getAttribute('aria-label')
    button.disabled = timed && button.id !== 'sound'
  }
}

function home() {
  const round = history[today]
  const label = completed(round) ? 'View results' : round ? 'Resume daily' : 'Play daily'
  return `${logo}
    <section class="panel welcome">
      <div class="stamp">${dateLabel(today)} · Daily trivia</div>
      <h2>Rarer answers score more.</h2>
      <div class="facts"><span>${icon('cards')} 7 prompts</span><span>${icon('time')} 25s each</span></div>
      <button class="primary" data-action="daily">${icon('play')} ${label}</button>
      <button class="secondary" data-action="practice">${icon('shuffle')} Practice</button>
    </section>`
}

function hud(round) {
  return `<div class="hud">
    <strong>${mode === 'daily' ? 'Daily' : 'Practice'}</strong>
    <div class="progress" aria-hidden="true">${round.ids
      .map(
        (_, i) =>
          `<i class="${round.results[i] ? 't' + round.results[i].tier : i === round.results.length ? 'current' : ''}"></i>`,
      )
      .join('')}</div>
    <strong>${score(round)} pts</strong></div>`
}

function question(round) {
  const index = round.results.length
  const q = bank.get(round.ids[index])
  return `<section class="panel round">
    ${hud(round)}
    <div class="clock"><div class="track"><div></div></div>
      <b role="timer" aria-label="Time remaining">25s</b>
    </div>
    <p class="eyebrow">${index + 1} / 7 · ${q.category}</p>
    <h2 id="prompt">${q.prompt}</h2>
    <form>
      <input id="answer" maxlength="100" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="send" placeholder="Type your answer…" aria-labelledby="prompt" aria-describedby="hint">
      <div role="status" id="hint">One guess. No speed bonus.</div>
      <button type="submit" class="primary">Lock in ${icon('next')}</button>
      <button class="plain" type="button" data-action="skip">Skip prompt</button>
    </form>
  </section>`
}

function examples(id, result) {
  const q = bank.get(id)
  const other = q.answers.filter((a) => a.name !== result.name)
  const byTier = [...new Map(other.map((a) => [a.tier, a])).values()]
  const samples = [byTier[0], byTier[1], byTier.at(-1)]
  return `<div class="examples">
    <span>${result.name ? 'Other answers' : 'Sample answers'}</span>
    <a href="${q.url}" target="_blank" rel="noopener noreferrer">Source</a>
    <p>${samples.map((a) => a.name + ' <b>+' + tiers[a.tier].points + '</b>').join(' · ')}</p></div>`
}

function reveal(round) {
  const index = round.results.length - 1
  const id = round.ids[index]
  const result = round.results[index]
  const tier = tiers[result.tier]
  const jackpot = result.tier === 3
  const rare = result.tier === 2
  return `<section class="panel round ${jackpot ? 'jackpot' : rare ? 'rare' : ''}">
    ${hud(round)}
    <div class="reveal">
      ${jackpot || rare ? '<div class="burst" aria-hidden="true"><i></i><img src="./star.svg" alt=""><i></i></div>' : ''}
      <div class="badge t${result.tier}">${tier?.label ?? 'Miss'} +${tier?.points ?? 0}</div>
      ${tier ? '<small class="rarity">Editorial rarity</small>' : ''}
      <h2 tabindex="-1">${result.name ?? result.reason}</h2>
      <p>${bank.get(id).prompt}</p>
    </div>
    ${examples(id, result)}
    <button class="primary" data-action="next">${completed(round) ? 'See results' : 'Next prompt'} ${icon('next')}</button>
    <button class="plain" data-action="home">${mode === 'daily' ? 'Save & exit' : 'Exit practice'}</button>
  </section>`
}

function results(round) {
  const hits = round.results.filter((r) => r.name).length
  const deep = round.results.filter((r) => r.tier === 3).length
  return `<section class="panel round results">
    <p class="eyebrow">${mode === 'daily' ? dateLabel(today) + ' · Daily' : 'Practice'} complete</p>
    <h2 tabindex="-1">${score(round)} <small>/ 700 pts</small></h2>
    <div class="strip">${round.results
      .map(
        (r, i) =>
          `<span class="t${r.tier}" title="${tiers[r.tier]?.label ?? 'Miss'}">${tiers[r.tier]?.points ?? 0}</span>`,
      )
      .join('')}</div>
    <p>${hits} of 7 correct · ${deep} deep cut${deep === 1 ? '' : 's'}</p>
    <button class="primary" data-action="share">${icon('share')} Share results</button>
    <div id="status" role="status"></div>
    <button class="secondary" data-action="review">${icon('cards')} Review answers</button>
    <div class="return">
      <button class="plain" data-action="home">${icon('home')} Home</button>
      <button class="plain" data-action="practice">${icon('shuffle')} ${mode === 'daily' ? 'Practice' : 'Play again'}</button>
    </div>
    <div class="note">${mode === 'daily' ? 'Next daily at midnight Pacific' : 'Practice doesn’t affect your streak.'}</div>
  </section>`
}

function modal(title, content) {
  dialog.innerHTML = `<div class="modal-head"><h2 id="modal-title">${title}</h2>
    <button aria-label="Close" data-action="close">${icon('close')}</button></div>${content}`
  dialog.showModal()
  dialog.scrollTop = 0
}

function help() {
  modal(
    'How to play',
    `<p>Give one correct answer to each UCLA prompt. The less obvious your pick, the more you score.</p>
    <ol>
      <li>You get 25 seconds per prompt. Type one answer and hit Enter or Lock in.</li>
      <li>Take your time between prompts. There’s no speed bonus.</li>
      <li>A skip, timeout or answer outside our list scores zero. We accept common shortcuts and ignore punctuation.</li>
    </ol>
    <h3>Editorial rarity</h3>
    <p>We assigned these tiers by hand. They don’t measure what other players guessed.</p>
    ${tiers.map((tier, i) => `<div class="tier-row"><b class="badge t${i}">${tier.label}</b> ${tier.points} pts</div>`).join('')}
    <p>Everyone gets the same seven daily prompts. Finish to keep your streak. A new game replaces today’s at midnight Pacific.</p>
    <p>Practice is unlimited and uses different prompts. Your daily history stays in this browser.</p>`,
  )
}

function stats() {
  const days = Object.keys(history)
    .filter((d) => completed(history[d]))
    .sort()
    .reverse()
  const best = days.reduce((max, d) => Math.max(max, score(history[d])), 0)
  modal(
    'Daily history',
    `<div class="metrics">
    <span><b>${days.length}</b> Played</span><span><b>${streak(history, today)}</b> Streak</span><span><b>${best}</b> Best</span>
    </div><p>Finish a daily to log it here on this device. Practice doesn’t count toward your streak.</p>
    ${days.map((day) => `<div class="tier-row">${dateLabel(day)}, ${day.slice(0, 4)} <b>${score(history[day])} pts</b></div>`).join('')}`,
  )
}

function review() {
  const round = active()
  modal(
    'Round recap',
    round.results
      .map((r, i) => {
        const id = round.ids[i]
        const tier = tiers[r.tier]
        return `<article><h3>${i + 1}. ${bank.get(id).prompt}</h3>
      <b class="badge t${r.tier}">${tier?.label ?? 'Miss'} +${tier?.points ?? 0}</b> ${r.name ?? r.reason}
      <p class="fact">${bank.get(id).fact}</p>
      ${examples(id, r)}</article>`
      })
      .join('') + '<p>Rarity tiers are editorial estimates. No player answers are collected.</p>',
  )
}

async function share() {
  const status = $('#status')
  const text = shareText(active(), mode === 'daily' ? today : null, location.origin + location.pathname)
  try {
    if (navigator.share) {
      await navigator.share({ text })
      return
    }
    await navigator.clipboard.writeText(text)
    status.textContent = 'Spoiler-free score copied!'
  } catch (error) {
    if (error.name === 'AbortError') return
    const field = document.createElement('textarea')
    field.readOnly = true
    field.value = text
    field.setAttribute('aria-label', 'Copy your score')
    status.textContent = 'Copy your score below.'
    status.append(field)
    field.select()
  }
}

let showingResults = false
function render() {
  const round = active()
  controls()
  try {
    sessionStorage.setItem('krillion-screen', mode)
  } catch {
    /* In-memory play still works. */
  }
  main.className = mode
  main.innerHTML =
    mode === 'home'
      ? home()
      : showingResults
        ? results(round)
        : round.deadline !== null
          ? question(round)
          : reveal(round)
  window.scrollTo(0, 0)
  if ($('#answer')) {
    $('#answer').focus({ preventScroll: true })
    tick()
  } else if (mode !== 'home') {
    $('h2').focus({ preventScroll: true })
  }
}

function lock(text, skip = false) {
  const round = active()
  const next = submit(round, text, Date.now(), skip)
  if (next === round) {
    $('#hint').textContent = 'Type an answer or skip this prompt.'
    $('#answer').focus()
    return
  }
  const result = next.results.at(-1)
  chime(result.tier === 3 ? [523, 659, 784, 1047, 1319] : result.name ? [523, 784] : [262, 196])
  update(next)
  if (result.reason === 'Not on our list') {
    const guess = document.createElement('div')
    guess.className = 'guess'
    guess.textContent = '“' + text.trim().slice(0, 44) + (text.trim().length > 44 ? '…' : '') + '”'
    $('.reveal h2').after(guess)
  }
}

function rollover() {
  const day = pacificDay()
  if (today === day) return false
  today = day
  if (mode === 'practice') {
    controls()
    return false
  }
  const wasPlaying = mode === 'daily'
  mode = 'home'
  dialog.close()
  render()
  if (wasPlaying)
    modal('A new day in LA', '<p>The daily has reset. A new set of seven prompts is ready.</p>')
  return true
}

function tick() {
  if (rollover() || mode === 'home' || showingResults) return
  const round = active()
  if (round.deadline === null) return
  const left = round.deadline - Date.now()
  if (left <= 0) return lock('')
  const seconds = Math.ceil(left / 1000)
  if (seconds <= 5 && !$('#hint').dataset.warned) {
    $('#hint').textContent = 'Five seconds or less!'
    $('#hint').dataset.warned = 'true'
  }
  $('.clock b').textContent = seconds + 's'
  $('.clock').classList.toggle('urgent', seconds <= 5)
  $('.track div').style.transform = 'scaleX(' + Math.min(1, left / duration) + ')'
}

dialog.addEventListener('close', () => {
  if (!dialog.open) dialog.replaceChildren()
})

document.addEventListener('submit', (event) => {
  event.preventDefault()
  if (!rollover()) lock($('#answer').value)
})

document.addEventListener('click', (event) => {
  const action = event.target.closest('button')?.dataset.action
  if (!action || rollover()) return
  switch (action) {
    case 'close':
      dialog.close()
      break
    case 'help':
      help()
      break
    case 'stats':
      stats()
      break
    case 'review':
      review()
      break
    case 'share':
      share()
      break
    case 'sound':
      sound = !sound
      controls()
      chime([523, 659])
      break
    case 'home':
      mode = 'home'
      render()
      break
    case 'daily':
    case 'practice':
      mode = action
      chime([392, 523])
      showingResults = mode === 'daily' && completed(history[today])
      if (mode === 'daily' && history[today]) render()
      else
        update(
          start(mode === 'daily' ? daily(today) : practice(today, String(Math.random())), Date.now()),
        )
      break
    case 'skip':
      lock('', true)
      break
    case 'next':
      showingResults = completed(active())
      update(advance(active(), Date.now()))
      break
  }
})

document.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.repeat && !dialog.open && event.target.matches('body,h2')) {
    const next = $('button[data-action="next"]')
    if (next) {
      event.preventDefault()
      next.click()
    }
  }
})
window.addEventListener('storage', (event) => {
  if (!saved || (event.key !== saveKey && event.key !== null)) return
  const prior = history[today]
  history = load()
  if (JSON.stringify(prior) === JSON.stringify(history[today])) return
  if (mode === 'daily' && !history[today]) mode = 'home'
  if (mode !== 'practice') {
    if (dialog.open) dialog.close()
    showingResults = mode === 'daily' && completed(active())
    render()
  }
})
document.addEventListener('visibilitychange', tick)
try {
  if (history[today] && sessionStorage.getItem('krillion-screen') === 'daily') {
    mode = 'daily'
    showingResults = completed(history[today])
  }
} catch {
  /* Storage may be unavailable. */
}

setInterval(tick, 100)
render()
