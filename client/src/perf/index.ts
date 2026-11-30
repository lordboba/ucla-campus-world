// perf — quality presets, post-processing, frame-budget control, worker pool.
// Replaces core/quality.ts (AdaptiveResolution). Stays on three.js WebGL2 (WebGLRenderer).
//
// PUBLIC API (everything else is an implementation detail)
//   settings.ts          QualitySettings, presetSettings(), detectPreset(), resolvePreset(), resolveQuality(),
//                        applyOverrides(), saveSettings(), createPanelModel(), FEATURES, pixelRatioBounds()
//   panel.ts             createQualityPanel(settings, onChange)        player-facing graphics widget (DOM)
//   dynamicResolution.ts drsStep() pure controller, DynamicResolution wrapper
//   frameStats.ts        FrameStats ring buffer, PerfReport, formatPerfReport()
//   monitor.ts           PerfMonitor = FrameStats + DynamicResolution + downgrade suggestion (no DOM/WebGL)
//   overlay.ts           createPerfOverlay(), overlayRequested()
//   postfx.ts            PostPipeline, applyRendererSettings()
//   system.ts            PerfSystem (pipeline + monitor + overlay in one), readNavigator(), readRendererCaps()
//   workerPool.ts        WorkerPool, JobQueue, serveWorker(), webWorkerEndpoint(), collectTransferables()
//
// WIRED: core/game.ts (game.perf, game.applyQuality, 'quality:changed') + app/features/perf.ts (menu panel,
// ctx.quality, window.__game.perf / setQuality). Reference of the steps:
// HOW TO WIRE INTO Game (core/game.ts) — replaces `AdaptiveResolution` / `readQualityOptions`:
//
//   1. Before creating the renderer, pick the preset without WebGL info (URL / saved choice), create the
//      renderer, then refine with real capabilities:
//        const storage = safeLocalStorage();
//        const early = resolveQuality({ search: location.search, storage, nav: readNavigator() });
//        this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !early.settings.post && early.settings.msaa > 0,
//                                                  powerPreference: 'high-performance' });
//        const q = resolveQuality({ search: location.search, storage, nav: readNavigator(), caps: readRendererCaps(this.renderer) });
//      (canvas MSAA is fixed at context creation; with post on, MSAA happens in the composer target instead.)
//
//   2. this.perf = new PerfSystem(this.renderer, {
//        settings: q.settings,
//        overlay: overlayRequested(location.search),            // ?perf=1, or F3 at runtime
//        onPixelRatio: () => this.resize(),                     // same callback AdaptiveResolution had
//        onSuggestDowngrade: (cur, lower) => { if (lower) this.bus.emit('ui:toast', { text: `Performance is low — switch graphics to ${PRESET_LABELS[lower]} in Settings` }); },
//      });
//      Do NOT call renderer.setPixelRatio yourself any more; the PerfSystem owns it.
//      - onPixelRatio is NOT fired from inside the constructor (this.perf is not assigned yet); the initial
//        ratio is already applied to the renderer when the constructor returns. Call this.resize() once after.
//      - onSuggestDowngrade fires at most once per preset / setScene(); it also fires with a fixed ratio
//        (dynamic resolution off, ?res=) and with lower === null on the lowest preset.
//      - A display slower than the budget (48/50 Hz) does not pin the resolution at minimum: the controller
//        relaxes its budget to the refresh interval (report: drs.load stays > 1, pixelRatio climbs back).
//
//   3. resize():  this.renderer.setSize(w, h, false); this.perf.setSize(w, h); camera.aspect = w / h; ...
//      setSize also picks up a changed window.devicePixelRatio (other monitor, browser zoom) unless a fixed
//      devicePixelRatio was passed in the options.
//
//   4. Frame: replace `this.quality.update(dt, fps)` + `this.renderer.render(scene.scene, this.camera)` with
//        this.perf.render(dt);
//      and call `this.perf.setScene(scene.scene, this.camera)` once at start and whenever SceneManager switches
//      scene (after `renderer.compile`), e.g. in the 'scene:changed' handler / setZone.
//
//   5. Settings UI: const panel = createQualityPanel(this.perf.settings, (s) => { this.perf.setSettings(s);
//        saveSettings(storage, s); this.bus.emit(<your 'quality:changed' event>, s); });
//      append `panel.element` to the pause/settings menu (`game.ui.root`). After an accepted automatic
//      downgrade: const s = presetSettings(lower); perf.setSettings(s); panel.setSettings(s); saveSettings(storage, s).
//      setSettings with the same preset and resolution range keeps the current dynamic pixel ratio (no pop to
//      full resolution while dragging a slider); a preset switch restarts at the top of the new range.
//      The panel contains graphics features only (no time-of-day / weather). MSAA with post-processing OFF is
//      canvas MSAA and only takes effect after a reload (WebGL context attribute).
//
//   6. Other modules read `perf.settings` (shadows cascades + shadowMapSize for the sun light, terrainLodBias,
//      buildingLodDistances, drawDistance/fogStart -> camera.far + scene.fog, treeImpostorDistance, propDensity,
//      interiorWindows, rainParticles, maxDynamicLights, remotePlayerDetail) at build time and on the change event.
//      Emissive signs/lights should use emissiveIntensity > 1 (bloom threshold is 1.0 in linear HDR).
//      With post on, EVERYTHING incl. a plain `scene.background` colour goes through ACES in the OutputPass;
//      in the direct path three does not tone-map a background colour. Use a sky mesh / shader (as the sky
//      module does) if the sky must match between presets. On GPUs without float render targets the chain
//      falls back to an 8-bit target (no HDR bloom) instead of a black screen.
//
//   7. Test handle: expose `getPerfReport: () => this.perf.getReport()` on window.__game (the existing getState()
//      fps / frameMs / pixelRatio fields can be filled from the same report).
//
//   8. Geometry workers (terrain / buildings): one shared pool, e.g. game.workers = new WorkerPool({ createEndpoint:
//      workersAvailable() ? () => webWorkerEndpoint(new Worker(new URL('../world/build.worker.ts', import.meta.url),
//      { type: 'module' })) : null, handlers });   worker script: serveWorker(handlers).
//      Always pass `handlers`: if the worker script cannot load (CSP, 404) or workers keep crashing, the pool
//      moves the queued jobs to the main thread. A job that died with a worker is retried once, except when
//      its input buffers were given in `transfer` (they are gone) — then its promise rejects.
//      pool.dispose() on shutdown; job.cancel() / isCancelled(err) for chunks that scrolled out of range.
//
//   9. Shutdown: this.perf.dispose() (frees all render targets, removes the overlay + key listener, restores
//      renderer.info.autoReset and renderer.debug.onShaderError); panel.dispose().

export * from './settings.ts';
export * from './dynamicResolution.ts';
export * from './frameStats.ts';
export * from './monitor.ts';
export * from './overlay.ts';
export * from './panel.ts';
export * from './postPlan.ts';
export * from './postfx.ts';
export * from './system.ts';
export * from './workerPool.ts';
