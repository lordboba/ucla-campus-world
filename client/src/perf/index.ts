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
//
//   3. resize():  this.renderer.setSize(w, h, false); this.perf.setSize(w, h); camera.aspect = w / h; ...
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
//
//   6. Other modules read `perf.settings` (shadows cascades + shadowMapSize for the sun light, terrainLodBias,
//      buildingLodDistances, drawDistance/fogStart -> camera.far + scene.fog, treeImpostorDistance, propDensity,
//      interiorWindows, rainParticles, maxDynamicLights, remotePlayerDetail) at build time and on the change event.
//      Emissive signs/lights should use emissiveIntensity > 1 (bloom threshold is 1.0 in linear HDR).
//
//   7. Test handle: expose `getPerfReport: () => this.perf.getReport()` on window.__game (the existing getState()
//      fps / frameMs / pixelRatio fields can be filled from the same report).
//
//   8. Geometry workers (terrain / buildings): one shared pool, e.g. game.workers = new WorkerPool({ createEndpoint:
//      workersAvailable() ? () => webWorkerEndpoint(new Worker(new URL('../world/build.worker.ts', import.meta.url),
//      { type: 'module' })) : null, handlers });   worker script: serveWorker(handlers).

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
