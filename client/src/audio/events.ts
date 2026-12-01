// Game event -> sound table. The integrator subscribes each event once and calls
// engine.play(EVENT_SOUNDS[event]) — one line per event, no sound design decisions in game code.
// Keys are the audio module's canonical event names; the comment says which game hook raises it.

import type { OneShotName } from './recipes.ts';

export const EVENT_SOUNDS = {
  // ---- player / traversal (footsteps and landings go through Footsteps / landingFor, wind through Wind)
  'player:jump': 'move.jump',                 // jump impulse applied
  'player:land:soft': 'move.landSoft',        // touchdown, impact speed < 7 m/s (or use landingFor(v))
  'player:land:hard': 'move.landHard',        // touchdown, impact speed >= 7 m/s
  'player:roll': 'move.roll',                 // landing roll (TraversalAnim 'roll')
  'grapple:fire': 'grapple.fire',             // line shot
  'grapple:attach': 'grapple.attach',         // anchor hit
  'grapple:creak': 'grapple.creak',           // rope tension above ~1.5 g (rate-limit: at most 1 / 0.8 s)
  'grapple:release': 'grapple.release',       // line released
  'grapple:boost': 'grapple.boost',           // release inside the boost window
  'grapple:combo': 'grapple.combo',           // chained swing; pass { note: comboCount - 1 }
  // ---- UI
  'ui:tick': 'ui.tick',                       // hover / list move / slider notch
  'ui:open': 'ui.open',                       // panel, map or menu opened ('ui:map' open:true)
  'ui:close': 'ui.close',                     // ... closed
  'ui:confirm': 'ui.confirm',                 // button accepted, waypoint set
  'ui:error': 'ui.error',                     // invalid action, 'net:error'
  'ui:countdown': 'ui.countdown',             // 3, 2, 1
  'ui:countdown:go': 'ui.countdownGo',        // go!
  // ---- facts / quests
  'fact:stamp': 'ui.stamp',                   // almanac stamp collected
  'fact:discovered': 'ui.fact',               // fact card shown
  'quest:start': 'quest.start',
  'quest:objective': 'quest.objective',
  'quest:complete': 'quest.complete',
  'medal:bronze': 'medal.bronze',
  'medal:silver': 'medal.silver',
  'medal:gold': 'medal.gold',
  // ---- world
  'bus:door': 'world.busDoor',                // positional: playAt at the bus door
  'bus:approach': 'world.busApproach',        // positional: playAt at the stop when a bus pulls in
  'weather:thunder': 'world.thunder',         // normally raised by AmbienceDirector itself
  'crowd:cheer': 'world.cheer',               // ditto; also on a made shot / good kick
  // ---- minigames
  'homerun:hit': 'sport.batCrack',
  'homerun:ooh': 'sport.crowdOoh',
  'freethrow:bounce': 'sport.bbBounce',
  'freethrow:swish': 'sport.bbSwish',
  'freethrow:rim': 'sport.bbRim',
  'fieldgoal:kick': 'sport.kick',
  'fieldgoal:doink': 'sport.doink',
} as const satisfies Record<string, OneShotName>;

export type AudioEventName = keyof typeof EVENT_SOUNDS;
export const AUDIO_EVENT_NAMES = Object.keys(EVENT_SOUNDS) as AudioEventName[];
