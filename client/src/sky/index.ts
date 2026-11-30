// sky — real-time Los Angeles sky: sun/moon from the real clock, weather from the server.
//
// Owner decision: the sky ALWAYS shows real time and real weather. There is no player-facing
// setting; `setTestOverride` exists only for automated tests and the screenshot harness.
//
// ---------------------------------------------------------------------------------------------
// PUBLIC API (everything else in this directory is an implementation detail)
//
//   Pure (no three.js / DOM; unit-tested in client/tests/sky):
//     sunPosition(dateMs, lat, lon)            -> { azimuth, elevation }  degrees, az clockwise from N
//     moonPosition(dateMs, lat, lon)           -> { azimuth, elevation, phase, illumination }
//     sunEvents(dateMs, lat, lon)              -> { solarNoon, sunrise, sunset, dayLengthMs }
//     skyState(dateMs, weather|null, lat, lon) -> SkyState (all lighting parameters, unsmoothed)
//     class SkyController                      -> .setWeather(w) .update(dt, nowMs) .state (smoothed)
//     formatWeatherHud(weather, units)         -> '64°F · Mostly Cloudy · Wind 8 mph W'
//     formatLaClock(nowMs)                     -> '3:07 PM'
//     ZONE_LATLON, SKY_QUALITY, rainStreakCount, fallbackWeather, weatherInputs
//
//   Rendering (three.js):
//     class SkySystem({ preset, zone?, drawDistance? })
//       .attach(scene, { indoor? }) / .detach()     dome + stars + rain + lights + scene.fog
//       .setWeather(w) / .setWeatherList(list)      feed S2CWeather (the list is remembered)
//       .setZone(zone)                              UCLA <-> Rose Bowl; re-picks that zone's report from the last list
//       .update(dt, nowMs, camera, focus?, pixelRatio?) -> SkyState
//       .state     live SkyState (sunDir, fogColor, rainIntensity, wetness, exposure, ...)
//       .wind      { dir, strength, time } uniforms to share by reference with tree/flag shaders
//       .wetness   { value } uniform 0..1 for ground materials
//       .fog       THREE.FogExp2 (attach() installs it as scene.fog)
//       .lights    SkyLightRig: .sun, .sunFar, .hemi, .fitShadowToCamera(camera, focus?)
//       .dispose()
//
// ---------------------------------------------------------------------------------------------
// INTEGRATION — DONE: core/game.ts owns the SkySystem (game.sky: construction, attach to outdoor scenes,
// per-frame update, rebuild on preset change); app/features/sky.ts feeds the server weather, the HUD line,
// the 'sky' service and the test-only window.__game.setSkyForTest / clearSkyForTest. The steps below are
// kept as the reference of what that wiring does.
//
//   1. Construct once in Game:   this.sky = new SkySystem({ preset, zone: state.zone, drawDistance: FOG_FAR });
//      (rebuild it if the quality preset changes: dispose() then construct again).
//   2. Renderer:  renderer.shadowMap.enabled = sky.lights.cascades > 0;
//                 renderer.shadowMap.type = THREE.PCFSoftShadowMap;
//      Set castShadow / receiveShadow on the meshes that should take part (buildings + avatars cast,
//      ground receives). Intensities are tuned for the current NoToneMapping renderer; if tone
//      mapping is ever enabled, also set renderer.toneMappingExposure = sky.state.exposure.
//   3. Scenes:    remove buildSky(scene) from world/exteriorScene.ts (its dome, lights, scene.fog and
//                 scene.background) and call sky.attach(scene.scene) on 'scene:changed' for exterior
//                 scenes; for interiors either sky.detach() or sky.attach(scene, { indoor: true }).
//                 On zone change also sky.setZone(zoneId).
//   4. Weather:   on the 'weather' server message (S2CWeather in shared/protocol-ext.ts):
//                 sky.setWeatherList(msg.weather)  (needs a bus event / net hook in the core).
//                 Before the first message the sky is clear; the FIRST report is applied at once
//                 (sky, rain and wet ground are right on join), every later refresh blends over
//                 ~10 s (cloud builds before rain starts). setZone() switches to the other zone's
//                 entry of the last list by itself — no re-feed needed.
//   5. Per frame: game.addSystem((dt) => sky.update(dt, net.serverNow(), camera, player.position,
//                 renderer.getPixelRatio()));   // serverNow() falls back to Date.now() offline
//   6. Sharing:   tree / flag / grass shaders take `uniforms.uWindDir = sky.wind.dir` etc.;
//                 wet ground: lower roughness / darken albedo by sky.wetness.value (or share the uniform).
//   7. HUD:       once a second: formatLaClock(now) and formatWeatherHud(sky.controller.getWeather(), 'imperial').
//                 ('' = no report yet, '--:--' = invalid clock; neither helper throws.)
//
// Robustness contract: update() tolerates dt of 0 / negative / NaN / huge and a NaN clock (the last
// good instant is kept); malformed weather fields are clamped. Nothing in update() allocates.
// Known visual limits: shadows end at a hard edge 48 m (laptop) from the focus; on desktop they drop
// to ~38 % strength beyond 34 m and end at 150 m. Rain is not occluded by roofs (use { indoor: true }
// or sky.rain.enabled = false under cover). Clouds cast no ground shadows.
//
// Dev harness: client/harness/sky.html?t=2026-06-21T19:00:00Z&cond=rain&cloud=0.9&rain=4&preset=laptop

export { ZONE_LATLON, sunPosition, moonPosition, moonPhase, sunEvents, refractionDeg, horizontalToGame } from './solar.ts';
export type { HorizontalPosition, MoonPosition, SunEvents } from './solar.ts';
export {
  skyState, skyStateInto, createSkyState, SkyController, weatherInputs, fallbackWeather,
  rainIntensityFor, visibilityToFogDensity, lightningFlash,
} from './skyState.ts';
export type { SkyState, SkyOptions, SkyControllerOptions, SkyTestOverride, WeatherInputs, RGB, Vec3 } from './skyState.ts';
export { formatWeatherHud, formatLaClock, compassPoint, conditionLabel } from './hud.ts';
export type { UnitSystem } from './hud.ts';
export { SKY_QUALITY, rainStreakCount } from './quality.ts';
export type { SkyQuality } from './quality.ts';
export { computeShadowFit, createShadowFit } from './shadowFit.ts';
export type { ShadowFit } from './shadowFit.ts';
export { SkySystem } from './skySystem.ts';
export type { SkySystemOptions, WindUniforms } from './skySystem.ts';
export { SkyLightRig } from './lights.ts';
export { SkyDome } from './dome.ts';
export { Rain } from './rain.ts';
