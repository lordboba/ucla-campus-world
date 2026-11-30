// audio — fully procedural WebAudio sound layer. No audio files: every sound is synthesised at
// runtime from oscillators, shared noise buffers, biquad filters, envelopes and convolution with
// generated impulses. All motifs are original. There is no music (and no music bus) by design.
//
// ---------------------------------------------------------------------------------------------
// PUBLIC API (everything else in this directory is an implementation detail)
//
//   const audio = createAudio({ preset })            -> { engine, director, footsteps, wind, dispose() }
//
//   class AudioEngine({ preset?, storage?, seed?, context?, contextFactory?, voices? })
//     .available / .unlocked                          WebAudio supported / context created
//     .unlock(): boolean                              call inside a user-gesture handler (autoplay policy)
//     .installUnlock(target = window): () => void     unlocks on the first pointerdown / keydown / touchend
//     .play(name, opts?): number                      one-shot; opts { gain, pitch, note, delay }; -1 = not played
//     .playAt(name, x, y, z, opts?): number           positional (PannerNode), culled beyond the recipe's maxDistance
//     .startLoop(name, { gain?, fade? }): LoopHandle | null
//     .startLoopAt(name, x, y, z, opts?): LoopHandle | null     fountain / sprinkler / lamp / bus emitters;
//                                                               built only while the listener is in range
//         LoopHandle: .setGain(g, tc?) .setLayer(i, gain|null, freq|null, tc?) .setPosition(x,y,z) .stop(fade?)
//     .setListener(px,py,pz, fx,fy,fz, ux?,uy?,uz?) / .setListenerFromCamera(camera)
//     .update(dt)                                     once per frame: frees voices, schedules grains, culls emitters
//     .setVolume('master'|'sfx'|'ambience'|'ui', 0..1) .getVolume(ch) .setMuted(b) .muted .getSettings() .onChange(fn)
//     .suspend() / .resume()                          also automatic on document visibilitychange
//     .activeVoices / .voiceCap / .activeLoops / .now() / .dispose()
//
//   class AmbienceDirector(engine, { seed?, interval? })
//     .update(state: AmbienceState, dt)               cross-fades the beds, raises thunder / cheers / gusts
//     .level(bed) .playing(bed) .targets .gust .stop(fade?) .dispose()
//   ambienceTargets(state, out)                       the pure state -> bed levels function
//
//   class Footsteps(engine)   .step(surface, intensity?)  .update(dt, speed, grounded, surface)  .wetness  .reset()
//   class Wind(engine)        .setSpeed(v)  .scale  .stop()
//   createAudioSettings(engine) -> { el, refresh(), dispose() }   sliders + mute for the menu
//
//   Tables:  RECIPES (name -> Recipe), ONE_SHOT_NAMES, LOOP_NAMES, EVENT_SOUNDS (game event -> sound),
//            SURFACE_SOUND, BEDS, AUDIO_BUDGET
//   Pure curves: windGain, windCutoff, windHiss, stepInterval, stepGain, comboSemitones, comboFrequency,
//            landingFor, envelopeValue, variation, recipeDuration, dayness, rainAmount, distanceToBounds
//
// ---------------------------------------------------------------------------------------------
// INTEGRATION (for whoever wires this into core/game.ts once the core is finished)
//
//   1. Construct once:  const audio = createAudio({ preset });   audio.engine.installUnlock();
//      Nothing sounds before the first click / key / touch (autoplay policy); calls made earlier are
//      dropped silently and the beds start by themselves on the first director.update after unlock.
//      On 'quality:changed' with a different preset: audio.dispose() and create it again.
//   2. Per frame (game.addSystem):
//        audio.engine.setListenerFromCamera(camera);          // after the camera moved
//        audio.engine.update(dt);
//        audio.wind.setSpeed(player.velocity.length());       // wind.scale = 0.3 indoors, 1 outdoors
//        audio.director.update(ambienceState, dt);            // see AmbienceState; reuse ONE state object
//      ambienceState fields: zone = state.zone; indoor = interior kind or null; timeOfDay =
//      sky.state sun elevation in degrees; weather = the Weather of the zone ('net:weather');
//      nearWater = distance to the nearest fountain POI (waterKind 'inverted' for the Inverted
//      Fountain); speed; heightAboveGround = player.y - heightfield.heightAt(x, z); crowd = 0..1 on
//      quest game days in stadium zones; edgeDistance = distanceToBounds(x, z, 737, 884) for 'ucla'.
//   3. Footsteps: on the avatar's step event  audio.footsteps.step(surface, intensity)
//      (or audio.footsteps.update(dt, horizontalSpeed, grounded, surface) every frame), and
//      audio.footsteps.wetness = sky.wetness.value. Surface: 'grass' on lawns, 'concrete' on paths,
//      'brick' on brick steps/plazas, 'wood' inside buildings, 'tunnel' in the steam tunnels.
//   4. Events: for each key of EVENT_SOUNDS subscribe the matching game hook and call
//        audio.engine.play(EVENT_SOUNDS['grapple:attach'])
//      Specials: landing -> const l = landingFor(impactSpeed, tmp); engine.play(l.name, { gain: l.gain });
//      chained swings -> engine.play('grapple.combo', { note: comboCount - 1 });
//      world things with a position use playAt (bus doors, bat crack at home plate, rim, uprights).
//   5. Emitters: for fountains, sprinklers, street lamps (only while dayness(elevation) < 0.3) and
//      the bus keep the handle of engine.startLoopAt('amb.fountain' | 'amb.fountainInverted' |
//      'amb.sprinkler' | 'amb.lampHum' | 'amb.busIdle', x, y, z); handle.setPosition() for the bus;
//      handle.stop() when removed. (Fountains can use EITHER an emitter OR AmbienceState.nearWater.)
//      Mind the loop budget (AUDIO_BUDGET[preset].loops): start emitters only for the few nearest.
//   6. Menu: settingsPanel.append(createAudioSettings(audio.engine).el).
//      Volumes and mute persist in localStorage under "ucw.audio".
//   7. Scene changes ('scene:changed'): nothing to do — the director sees `indoor` change and swaps
//      beds in ~1 s. On leaving the game to the start screen: audio.director.stop().
//
// Robustness contract: no method throws when WebAudio is missing or locked; NaN / negative / huge
// inputs are clamped or ignored; update paths allocate nothing unless a sound actually starts.

import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { AudioEngine, type AudioEngineOptions } from './engine.ts';
import { AmbienceDirector } from './director.ts';
import { Footsteps } from './footsteps.ts';
import { Wind } from './wind.ts';

export { AudioEngine, AUDIO_BUDGET, AUDIO_STORAGE_KEY, DEFAULT_AUDIO_SETTINGS, VOLUME_CHANNELS, sanitizeAudioSettings } from './engine.ts';
export type { AudioBudget, AudioEngineOptions, AudioSettings, CameraLike, KeyValueStore, LoopHandle, LoopOpts, PlayOpts, VolumeChannel } from './engine.ts';
export { AmbienceDirector, BEDS, BED_INDEX, ambienceTargets, dayness, distanceToBounds, rainAmount } from './director.ts';
export type { AmbienceDirectorOptions, AmbienceState, BedName, IndoorKind } from './director.ts';
export { Footsteps, SURFACES, SURFACE_SOUND, stepGain, stepInterval } from './footsteps.ts';
export type { Surface } from './footsteps.ts';
export { Wind, WIND_FULL_SPEED, WIND_MIN_SPEED, windCutoff, windGain, windHiss } from './wind.ts';
export { createAudioSettings } from './settings.ts';
export type { AudioSettingsWidget } from './settings.ts';
export { AUDIO_EVENT_NAMES, EVENT_SOUNDS } from './events.ts';
export type { AudioEventName } from './events.ts';
export {
  COMBO_BASE_HZ, COMBO_MAX_STEP, LOOP_NAMES, ONE_SHOT_NAMES, PENTATONIC, RECIPES, SOUND_NAMES,
  comboFrequency, comboSemitones, envelopeValue, isSoundName, landingFor, layerDuration, recipeDuration, variation,
} from './recipes.ts';
export type { Bus, Env, FilterSpec, Grain, Layer, Lfo, LoopName, OneShotName, Recipe, SoundName, Variation } from './recipes.ts';

export interface AudioKit {
  engine: AudioEngine;
  director: AmbienceDirector;
  footsteps: Footsteps;
  wind: Wind;
  dispose(): void;
}

/** Everything the game needs, wired together. */
export function createAudio(opts: AudioEngineOptions & { preset?: QualityPreset } = {}): AudioKit {
  const engine = new AudioEngine(opts);
  const director = new AmbienceDirector(engine, { seed: opts.seed });
  const footsteps = new Footsteps(engine);
  const wind = new Wind(engine);
  return {
    engine, director, footsteps, wind,
    dispose: () => { wind.dispose(); director.dispose(); engine.dispose(); },
  };
}
