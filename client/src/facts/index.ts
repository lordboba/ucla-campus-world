// facts — fun facts in the world, the collectible "Bruin Almanac" and the Campus Explorer stamp book.
//
// Self-contained: imports only three, shared/types.ts and shared/protocol-ext.ts (types only from shared/).
// Cost: 2 draw calls for all markers of a zone (160 triangles per visible plaque; at most 24 / 64 / 160 plaques
// on phone / laptop / desktop), no per-frame allocations, DOM only touched when a card or the panel changes. Nothing here touches
// main.ts; the integrator wires it into Game roughly like this (all hooks exist in core/game.ts today):
//
//   import { FactsFeature, loadFactsData } from './facts/index.ts';
//
//   const facts = new FactsFeature({
//     uiRoot: game.ui.root,                                        // card + panel are appended here
//     quality,                                                     // 'phone' | 'laptop' | 'desktop'
//     onOpenChange: (open) => game.blockInput('almanac', open),    // panel is modal; the card never blocks
//     onStamp: (s) => game.bus.emit('ui:toast', { text: `Stamp collected: ${s[0].name}` }),
//     // onHint: (text) => game.bus.emit('ui:toast', { text }),    // optional, rate-limited, off unless given
//     onDiscover: (fs) => fs.forEach((f) => refreshPrompt(f.placeId)),          // see refreshPrompt below
//     onMarkersChanged: (m) => { game.interactions.removeByOwner(OWNER);        // only fires when setData() swaps
//       for (const it of m.interactables(OWNER)) game.interactions.add(it); },  // the facts while a zone is live
//   });                                                            // binds key B / Esc (bindKeys: false to opt out)
//   document.querySelector('.hud-buttons')?.append(facts.panel.createHudButton());
//
//   // data: zone files come from the core loader, the rest via loadFactsData() (null when a file is missing)
//   facts.setData({ ...(await loadFactsData('world/')), zones: [uclaZone, roseBowlZone] /*, landmarks */ });
//   // setData may be called again at any time (e.g. facts.json arrives late): totals, panel and proximity stamps
//   // follow at once; if a zone is live its markers are rebuilt in place (same scene parent) -> onMarkersChanged.
//   //
//   // STAMP BOOK CONSISTENCY with shared/quests: the catalog rules mirror buildStampBook() key for key (same
//   // `${category}:${id}` keys; tests/facts/review.test.ts compares both on the real files). For the landmark
//   // category to match as well, pass the quest landmarks instead of the built-in fallback list:
//   //   const book = buildStampBook(questData);
//   //   landmarks: landmarksFromStampKeys(book.keys.landmark, resolveLandmarks(questData).values(), pois)
//   // (the fallback buildLandmarks() uses the same ids but cannot place 'Jackie Robinson Stadium' — see
//   // facts.unresolvedLandmarks.) The Almanac is the store: forward its changes to the quests (bottom of this
//   // comment) rather than keeping a second collected-set.
//
//   // per zone (bus 'zone:loaded' / after game.setZone): markers + interactables
//   const OWNER = 'facts';
//   function enter(zoneId, exteriorScene, heightfield) {
//     game.interactions.removeByOwner(OWNER);
//     const markers = facts.enterZone(zoneId, (x, z) => heightfield.heightAt(x, z));
//     exteriorScene.scene.add(markers.object);                     // 2 draw calls, disposed by the next enterZone()
//     for (const it of facts.interactables(OWNER)) game.interactions.add(it);
//   }
//   const refreshPrompt = (placeId) => {                           // prompts carry "(1/2 found)" / "Re-read"
//     const fresh = facts.markers?.interactable(placeId, OWNER);
//     if (fresh) game.interactions.add(fresh);                     // add() replaces the entry with the same id
//   };
//   game.bus.on('interact', (ev) => {                              // works for world markers AND interior plaques
//     if (ev.target.kind === 'fact' && facts.handleInteract(ev.target)) ev.handled = true;   // id 'fact:<placeId>'
//   });
//   game.addSystem((dt) => {
//     const s = game.state;                                        // outdoors = not inside a building
//     facts.update(dt, s.pos[0], s.pos[2], s.interior === null);   // NaN / negative dt and non-finite positions
//   });                                                            // are ignored (nothing is collected)
//   // on zone unload without a successor: facts.leaveZone(); on shutdown: facts.dispose()
//   // Proximity discovery reveals ONE fact per visit (step away and return, or press E, for the next one);
//   // markers turn blue only when every fact of the place is found. Pass { skipIndoor: true } as the third
//   // enterZone argument once interiors show classroom-tied plaques themselves.
//
//   // explicit stamps from the other features (proximity ones — landmarks, dining, libraries, sports venues,
//   // sculptures — are awarded by facts.update itself):
//   facts.stamp('building', building.id);      // on entering a building
//   facts.stamp('classroom', classroom.id);    // on entering a classroom (only on-campus rooms count to the total)
//   facts.stamp('dorm', dorm.id);              // on visiting a dorm (Dorm.id, e.g. 'dykstra-hall')
//   facts.stamp('tunnel', tunnelStamp.id);     // TunnelStamp.id, e.g. "stamp/steam-junction"
//   // quests: stamp keys are `${category}:${id}` (stampKey()), matching shared/quests' { t: 'collected', stampKey };
//   // forward them with facts.almanac.onChange((c) => { if (c.type === 'stamp') questEvent({ t: 'collected', stampKey: c.key }); });
//
//   // interiors: plaques for a building / dorm / classroom
//   for (const p of facts.plaquesFor(building.id)) { /* place a mesh (createPlaqueGeometry) or a second
//     FactMarkers with { placements: [{ placeId: p.place.id, x, y, z, yaw }] }; on use: facts.readPlaque(p.place.id) */ }
//   // facts.reground(groundAt?) re-seats the live markers after the terrain / a landmark surface changed;
//   // facts.discover(factId) discovers a fact from anywhere (quests, tests).
//   // building / dorm info plaques: buildingPlaque(b) / dormPlaque(d) -> renderInfoPlaque(model) (DOM)
//   //                               or drawInfoPlaque(ctx, model, 512, 384) (CanvasTexture for a wall)
//
// Public surface (everything else in this directory is an implementation detail):

export { FactsFeature, loadFactsData } from './feature.ts';
export type { FactsData, FactsFeatureOptions } from './feature.ts';

// model
export { Almanac, GentleHint, safeLocalStorage, migrateAlmanacData, ALMANAC_VERSION, ALMANAC_STORAGE_KEY } from './almanac.ts';
export type { AlmanacData, AlmanacProgress, CategoryProgress, AlmanacChange, NearestHint, StorageLike, LoadResult } from './almanac.ts';
export { StampCatalog, poiStampCategory } from './catalog.ts';
export type { CatalogSources, CatalogZone, CatalogBuilding } from './catalog.ts';
export { FactIndex } from './factIndex.ts';
export { buildLandmarks, landmarksFromStampKeys } from './landmarks.ts';
export { ProximityStamper, PROXIMITY_CATEGORIES } from './stamper.ts';
export { stampKey, parseStampKey, STAMP_CATEGORIES, CATEGORY_LABEL, areaOf } from './types.ts';
export type { StampCategory, StampDef, LandmarkDef } from './types.ts';

// world markers
export { FactMarkers, createPlaqueGeometry, createPlaqueMaterial } from './factMarkers.ts';
export type { FactMarkersOptions } from './factMarkers.ts';
export { FactField, layoutMarkers, selectVisible, MARKER_BUDGET } from './markerModel.ts';
export type { MarkerSpec, FactInteractable, ShowResult, PlaqueInfo, FactFieldOptions } from './markerModel.ts';

// UI
export { FactCardView, renderFactCard } from './ui/factCard.ts';
export { AlmanacPanel, CREDITS_LINE } from './ui/almanacPanel.ts';
export type { AlmanacPanelOptions, AlmanacTab } from './ui/almanacPanel.ts';
export { CardQueue } from './cardQueue.ts';
export type { CardItem } from './cardQueue.ts';
export { stampArt, paintStamp } from './stampArt.ts';
export type { StampArt, DrawCmd } from './stampArt.ts';
export { buildingPlaque, dormPlaque, drawInfoPlaque } from './infoPlaque.ts';
export type { InfoPlaqueModel } from './infoPlaque.ts';
export { renderInfoPlaque } from './ui/infoPlaqueView.ts';
export { createLobbyPlaque } from './lobbyPlaque.ts';
export type { LobbyPlaque } from './lobbyPlaque.ts';
export { PlaquePop } from './ui/plaquePop.ts';
export type { PlaquePopAction } from './ui/plaquePop.ts';
export { escapeHtml, safeHttpUrl, safeLink, linkHost, isLegend } from './sanitize.ts';
