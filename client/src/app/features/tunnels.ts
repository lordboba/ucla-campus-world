// Feature wiring: the explorable underground level (client/src/tunnels, world/tunnels.json).
//
// IMPORTANT: the procedural network is an IMAGINATIVE APPROXIMATION, not the real UCLA utility tunnels (only
// the blue OSM underpasses are real). Every way down says so — the hatch door inside buildings, the surface
// sign posts, the first-visit toast, the HUD chip, the minimap — and the scene itself hangs the notice on the
// wall at every entrance. TUNNEL_README is the text for the README / credits.
//
// Wiring:
//   - one TunnelScene (created on first use, kept registered; its exit() frees the GPU clusters);
//   - ways down, one per 'access' node: basement doors -> a "Utility tunnels" hatch at the east end of the
//     lowest floor of the served building's generic interior (interiors.addPortal) and in the lobby of the
//     three Hill dorm buildings (dorms service linkSources); outdoor stairs / hatches / OSM portals -> an
//     interactable + sign post at surfacePos on the ground (ctx.world().groundAt);
//   - ways up: any exit interactable -> back into that building (lowest floor, at the hatch) or to the surface;
//   - state.interior = 'tunnels' (one shared space: remote players down there are visible), room = null;
//     the feature keeps player.groundY on the tunnel floor every frame;
//   - 14 stamp pedestals -> facts service stamp('tunnel', id) (looked up at use time);
//   - "Read the notice" at every entrance sign -> card with the disclaimer + the verified fact
//     'ucla-six-mile-maintenance-tunnels' (the tunnels are real, THIS layout is imagined);
//   - minimap: schematic of the explored network + "UNDERGROUND"; HUD chip with the area name;
//   - window.__game.tunnels { enter, goToNode, exitVia, listNodes, listStamps, state, ... } (tunnelsService).

import * as THREE from 'three';
import type { Building, TunnelFile, TunnelNode } from '../../../../shared/types.ts';
import { isEnterable } from '../../data/campus.ts';
import type { DormLink } from '../../interior/dormProvider.ts';
import { drawTunnelMap, loadTunnelFile, mapProjection, tunnelDisclaimer, TunnelScene } from '../../tunnels/index.ts';
import { GeomBuilder } from '../../world/geomBuilder.ts';
import type { AppContext } from '../context.ts';
import { asCardFacts, discoverQuietly, infoCard, stampIfPossible, verifiedFacts } from './interiorsPlus.ts';

/** LocalState.interior while underground (stable id: one shared space for everybody down there). */
export const TUNNELS_INTERIOR = 'tunnels';
export const TUNNEL_FACT_ID = 'ucla-six-mile-maintenance-tunnels';
const SURFACE_OWNER = 'tunnels:surface';
const NOTICE_OWNER = 'tunnels:notice';
const SHORT_NOTE = 'Imagined layout, not the real tunnels';
const portalId = (nodeId: string): string => `tunnel:${nodeId}`;

/** README / credits text (set once tunnels.json is loaded; the fallback says the same thing). */
export let TUNNEL_README = 'The tunnel network in this game is an imaginative approximation made for exploration, not the real UCLA utility tunnel layout. Only the mapped pedestrian / road underpasses are real (© OpenStreetMap contributors).';

export interface TunnelNodeInfo { id: string; kind: TunnelNode['kind']; accessKind: TunnelNode['accessKind'] | null; label: string | null; buildingId: string | null; x: number; z: number; y: number; }

export interface TunnelsService {
  readonly file: TunnelFile;
  readonly disclaimer: string;
  /** True while the player is underground. */
  readonly inside: boolean;
  /** Go down through an access node (default: the Bruin Plaza stair). Works from outdoors and from inside a building. */
  enter(nodeId?: string): boolean;
  /** Stand at any node (enters the tunnels first when needed). */
  goToNode(nodeId: string): boolean;
  /** Leave through an access node: into its building (lowest floor, at the hatch) or up to the surface. */
  exitVia(nodeId: string): boolean;
  listNodes(): TunnelNodeInfo[];
  listStamps(): Array<{ id: string; nodeId: string; name: string; collected: boolean; x: number; z: number }>;
  /** Collect a stamp as if its pedestal was used. */
  collectStamp(stampId: string): boolean;
  state(): Record<string, unknown>;
  /** The scene (null until first used). */
  scene(): TunnelScene | null;
}
export const tunnelsService = (ctx: AppContext): TunnelsService | undefined => ctx.services.get('tunnels') as TunnelsService | undefined;

export async function register(ctx: AppContext): Promise<void> {
  const { game, campus, interiors } = ctx;
  const file = await loadTunnelFile();
  if (file.zone !== 'ucla') throw new Error(`tunnels.json is for zone ${file.zone}`);
  const disclaimer = tunnelDisclaimer(file);
  TUNNEL_README = disclaimer;
  const access = file.nodes.filter((n) => n.kind === 'access');
  const nodeById = new Map(file.nodes.map((n) => [n.id, n]));
  const doorBuilding = (n: TunnelNode): Building | undefined => {
    const b = n.accessKind === 'basement-door' && n.buildingId ? campus.buildingById.get(n.buildingId) : undefined;
    return b && isEnterable(b) ? b : undefined;
  };
  /** Outdoor tunnel sign posts / hatches to omit (keeps the surface patio clean outside James West Alumni Center). */
  const HIDE_SURFACE_TUNNEL_BUILDINGS = new Set(['way/422876655']);
  const surfaceAccess = access.filter((n) => !doorBuilding(n) && !(n.buildingId && HIDE_SURFACE_TUNNEL_BUILDINGS.has(n.buildingId)));
  const defaultNode = (access.find((n) => n.accessKind === 'stair') ?? access[0])?.id;

  let scene: TunnelScene | null = null;
  let active = false;
  let savedCamDist: number | null = null;
  let warned = false;
  let area = '';
  let stampViaFacts = false;
  let fact: Awaited<ReturnType<typeof verifiedFacts>> = [];
  void verifiedFacts([TUNNEL_FACT_ID]).then((f) => { fact = f; });

  // ---------------------------------------------------------------- HUD chip (same look as the interior chip)
  const chip = document.createElement('div');
  chip.className = 'int-chip hidden';
  chip.dataset.testid = 'tunnel-chip';
  const chipTitle = document.createElement('b'); chipTitle.textContent = 'Utility tunnels';
  const chipArea = document.createElement('span');
  const chipLine = document.createElement('div'); chipLine.append(chipTitle, chipArea);
  const chipSub = document.createElement('div'); chipSub.className = 'int-chip-sub'; chipSub.textContent = SHORT_NOTE;
  const chipActions = document.createElement('div'); chipActions.className = 'int-chip-actions';
  const btn = (text: string, fn: () => void): void => { const b = document.createElement('button'); b.textContent = text; b.addEventListener('click', (e) => { e.stopPropagation(); fn(); (e.currentTarget as HTMLElement).blur(); }); chipActions.append(b); };
  btn('Survey map', () => scene?.openMap());
  btn('About', () => showNotice());
  chip.append(chipLine, chipSub, chipActions);
  game.ui.root.append(chip);

  const showNotice = (): void => {
    infoCard(ctx).show({
      title: 'Utility tunnels (imagined layout)',
      subtitle: 'Exploration level under the campus',
      body: [file.disclaimer.trim()],
      facts: asCardFacts(fact),
      note: `${fact.length ? 'The fact above is real and sourced; t' : 'T'}he corridors, chambers and stamps you find down here are invented for the game. ${file.attribution.trim()}`,
    });
    discoverQuietly(ctx, fact.map((f) => f.id));
  };

  // ---------------------------------------------------------------- scene
  const ensureScene = (): TunnelScene => {
    if (scene) return scene;
    const almanac = (ctx.services.get('facts') as { almanac?: { hasStamp?(c: string, id: string): boolean } } | undefined)?.almanac;
    const collected = file.stamps.filter((s) => { try { return !!almanac?.hasStamp?.('tunnel', s.id); } catch { return false; } }).map((s) => s.id);
    scene = new TunnelScene({
      file, quality: ctx.quality, interactions: game.interactions, buildings: campus.zone.buildings, uiRoot: game.ui.root, collectedStamps: collected,
      hooks: {
        onExit: (ev) => { leaveThrough(ev.node); },
        onStamp: (ev) => {
          stampViaFacts = ev.firstTime && stampIfPossible(ctx, 'tunnel', ev.stamp.id);
          // every use of a pedestal (new or not) counts for a running Steam Tunnel Survey (quests feature)
          game.bus.emit('stamp:collected', { category: 'tunnel', id: ev.stamp.id });
        },
        // the survey map is a modal overlay: no walking behind it, and Esc closes it instead of opening the menu
        onMapToggle: (open) => { game.blockInput('tunnel-map', open); if (open) game.input.releaseLock(); },
        // the facts feature toasts a NEW stamp itself; do not say it twice
        toast: (text) => { const skip = stampViaFacts && text.startsWith('Stamp collected'); stampViaFacts = false; if (!skip) game.bus.emit('ui:toast', { text, ms: 3600 }); },
        onLocation: (ev) => {
          area = [ev.nodeLabel ?? ev.segmentName ?? '', ev.real ? 'real underpass (OpenStreetMap)' : '', ev.building?.name ? `under ${ev.building.name}` : ''].filter(Boolean).join(' · ');
          syncLabel();
        },
      },
    });
    game.scenes.register(scene);
    return scene;
  };

  const syncLabel = (): void => {
    if (!active) return;
    // HUD: keep it short (the chip shows the full area text)
    game.state.indoorLabel = ['Utility tunnels', area.split(/ \/ | · /)[0]].filter(Boolean).join(' · ');
    game.state.indoorNote = 'Underground · imagined layout, not the real UCLA tunnels';
    chipArea.textContent = area ? ` · ${area.split(' / ')[0]}` : '';
  };

  /** Reset everything we changed when going down (does not switch scenes). */
  const cleanup = (): void => {
    if (!active) return;
    active = false;
    const s = game.state;
    if (s.interior === TUNNELS_INTERIOR) { s.interior = null; s.room = null; s.floor = null; s.indoorLabel = null; }
    s.indoorNote = null;
    if (savedCamDist !== null) { game.player.camDist = savedCamDist; savedCamDist = null; }
    game.player.groundY = 0;
    game.interactions.removeByOwner(NOTICE_OWNER);
    chip.classList.add('hidden');
    area = '';
  };

  const placeAt = (p: { x: number; z: number; y: number; yaw: number }): void => {
    const sc = scene!;
    game.player.groundY = p.y;
    game.player.teleport(p.x, p.z, sc.collider, p.y);
    game.player.face(p.yaw);
    game.player.camPitch = Math.min(game.player.camPitch, 0.25);
    sc.prebuildAround(p.x, p.z);
  };

  const enter = (nodeId: string | undefined = defaultNode): boolean => {
    const node = nodeId ? nodeById.get(nodeId) : undefined;
    if (!node) return false;
    if (game.state.zone !== 'ucla') { game.bus.emit('ui:toast', { text: 'The tunnels are under the UCLA campus.' }); return false; }
    const sc = ensureScene();
    const p = node.kind === 'access' ? sc.entryPoint(node.id) : sc.layout.standPoint(sc.layout.node(node.id).index, 0);
    if (!active) {
      // leaving a building interior is handled by the interior system itself (it sees the scene change)
      game.scenes.switchTo(sc.id);
      active = true;
      const s = game.state;
      s.interior = TUNNELS_INTERIOR; s.room = null; s.floor = null;
      savedCamDist ??= game.player.camDist;
      game.player.camDist = Math.min(game.player.camDist, 3.6);
      chip.classList.remove('hidden');
      registerNotices(sc);
    }
    placeAt(p);
    game.renderer.compile(sc.scene, game.camera);
    syncLabel();
    // first visit: a short player-facing notice (the full data disclaimer is one tap away: chip "About" / every entrance sign);
    // the raw disclaimer is a paragraph about data fields and buried a phone screen for 7 s
    game.bus.emit('ui:toast', { text: warned ? 'Utility tunnels: an imagined layout, not the real UCLA tunnels' : 'Utility tunnels: an imagined layout made for exploration, not the real UCLA tunnels. Only the blue underpasses are real (OpenStreetMap). "About" has the details.', ms: warned ? 2400 : 6000 });
    warned = true;
    return true;
  };

  const goToNode = (nodeId: string): boolean => {
    const node = nodeById.get(nodeId);
    if (!node) return false;
    if (!active) return enter(nodeId);
    const sc = scene!;
    placeAt(node.kind === 'access' ? sc.entryPoint(node.id) : sc.layout.standPoint(sc.layout.node(node.id).index, 0));
    return true;
  };

  /** Up through an access node: into its building at the hatch, else to the surface point. */
  const leaveThrough = (node: TunnelNode): boolean => {
    if (!active || node.kind !== 'access') return false;
    const b = doorBuilding(node);
    cleanup();
    if (b && interiors.enterBuilding(b.id, 0, { silent: true })) {
      interiors.placeAtPortal(portalId(node.id));
      game.bus.emit('ui:toast', { text: `${b.name ?? 'Building'}: up from the tunnels`, ms: 2200 });
      return true;
    }
    const ext = game.scenes.switchTo(`exterior:${game.state.zone}`);
    const sp = node.surfacePos ?? node.pos;
    let y = 0;
    try { y = ctx.world().groundAt(sp[0], sp[1], 'floor'); } catch { /* flat */ }
    game.player.groundY = y;
    game.player.teleport(sp[0], sp[1], ext.collider, y);
    game.bus.emit('ui:toast', { text: `Back on the surface${node.label ? `: ${node.label.replace(/^↑\s*/, '')}` : ''}`, ms: 2200 });
    return true;
  };
  const exitVia = (nodeId: string): boolean => { const n = nodeById.get(nodeId); return !!n && leaveThrough(n); };

  // ---------------------------------------------------------------- notices inside (one per entrance sign)
  const registerNotices = (sc: TunnelScene): void => {
    game.interactions.removeByOwner(NOTICE_OWNER);
    for (const s of sc.signage.all()) {
      if (s.style !== 'notice') continue;
      game.interactions.add({ id: `${NOTICE_OWNER}:${s.id}`, kind: 'tunnel-notice', owner: NOTICE_OWNER, x: s.x + s.nx * 0.9, z: s.z + s.nz * 0.9, radius: 1.3, prompt: 'Read the notice', data: { id: s.id } });
    }
  };

  // ---------------------------------------------------------------- ways down
  // inside buildings: a hatch at the east end of the lowest floor (generic interior)
  const doorNodeOf = new Map<string, TunnelNode>();
  for (const n of access) {
    const b = doorBuilding(n);
    if (!b || doorNodeOf.has(b.id)) continue;
    doorNodeOf.set(b.id, n);
    interiors.addPortal(b.id, {
      id: portalId(n.id), floor: 'lowest', style: 'hatch', label: 'Utility tunnels', lines: [SHORT_NOTE],
      prompt: 'Utility tunnels (imagined layout): go down', onUse: () => { enter(n.id); },
    });
  }
  // dorm lobbies of the Hill buildings that have a basement door
  const dormLinks = (b: Building): DormLink[] => {
    const n = doorNodeOf.get(b.id);
    return n ? [{ id: portalId(n.id), style: 'hatch', label: 'Utility tunnels', lines: [SHORT_NOTE], prompt: 'Utility tunnels (imagined layout): go down', onUse: () => { enter(n.id); } }] : [];
  };
  const hookDorms = (): boolean => {
    const dorms = ctx.services.get('dorms') as { linkSources?: Array<(b: Building) => DormLink[]> } | undefined;
    if (!dorms?.linkSources) return false;
    if (!dorms.linkSources.includes(dormLinks)) dorms.linkSources.push(dormLinks);
    return true;
  };
  if (!hookDorms()) setTimeout(hookDorms, 3000); // the dorms feature registers before this one; the retry is only a safety net

  // outdoors: sign posts (+ a hatch lid for stairs / hatches) at grade, 3 draw calls in total
  let markers: THREE.Group | null = null;
  let markerYs: number[] = [];
  const groundAt = (x: number, z: number): number => { try { return ctx.world('ucla').groundAt(x, z, 'floor'); } catch { return 0; } };
  const buildMarkers = (): THREE.Group => {
    const g = new THREE.Group();
    g.name = 'tunnel-entrances';
    const gb = new GeomBuilder();
    const quads: Record<'down' | 'portal', { pos: number[]; uv: number[]; idx: number[] }> = { down: { pos: [], uv: [], idx: [] }, portal: { pos: [], uv: [], idx: [] } };
    markerYs = [];
    for (const n of surfaceAccess) {
      const [x, z] = n.surfacePos ?? n.pos, y = groundAt(x, z);
      markerYs.push(y);
      const portal = n.accessKind === 'portal';
      if (!portal) {
        gb.box(x, y, z, 0, 0, 0.06, 0, 1.5, 0.12, 1.5, '#e0b020');   // hazard rim
        gb.box(x, y, z, 0, 0, 0.1, 0, 1.3, 0.12, 1.3, '#59606a');     // lid
        gb.box(x, y, z, 0, 0.45, 0.2, 0, 0.12, 0.1, 0.5, '#2a2f36');  // handle
      }
      const px = x + 1.05, pz = z;                                    // sign post beside the lid, sign faces south and north
      gb.box(px, y, pz, 0, 0, 0.95, 0, 0.08, 1.9, 0.08, '#3a3f45');
      const q = quads[portal ? 'portal' : 'down'], w = 0.62, h = 0.78, cy = y + 1.75;
      for (const dir of [1, -1]) {
        const base = q.pos.length / 3, zz = pz + dir * 0.05;
        q.pos.push(px - w * dir, cy - h / 2, zz, px + w * dir, cy - h / 2, zz, px + w * dir, cy + h / 2, zz, px - w * dir, cy + h / 2, zz);
        q.uv.push(0, 0, 1, 0, 1, 1, 0, 1);
        q.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    }
    g.add(new THREE.Mesh(gb.build(), new THREE.MeshLambertMaterial({ vertexColors: true })));
    for (const kind of ['down', 'portal'] as const) {
      const q = quads[kind];
      if (!q.idx.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(q.pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(q.uv, 2));
      geo.setIndex(q.idx);
      const c = document.createElement('canvas'); c.width = 256; c.height = 320;
      const k = c.getContext('2d')!;
      k.fillStyle = '#20252b'; k.fillRect(0, 0, 256, 320);
      k.strokeStyle = '#e0b020'; k.lineWidth = 10; k.strokeRect(5, 5, 246, 310);
      k.fillStyle = '#ffd100'; k.textAlign = 'center'; k.font = '800 34px system-ui, sans-serif';
      k.fillText(kind === 'down' ? 'UTILITY' : 'UNDERPASS', 128, 62); k.fillText(kind === 'down' ? 'TUNNELS ↓' : '+ TUNNELS', 128, 102);
      k.fillStyle = '#ffffff'; k.font = '700 22px system-ui, sans-serif';
      const lines = kind === 'down' ? ['IMAGINED LAYOUT', 'made for exploration,', 'NOT the real', 'UCLA tunnels'] : ['this underpass is real', '(OpenStreetMap);', 'side tunnels are an', 'IMAGINED LAYOUT'];
      lines.forEach((t, i) => k.fillText(t, 128, 156 + i * 34));
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
      m.name = `tunnel-signs:${kind}`;
      g.add(m);
    }
    g.traverse((o) => { o.matrixAutoUpdate = false; o.updateMatrix(); });
    return g;
  };
  const disposeMarkers = (): void => {
    if (!markers) return;
    markers.removeFromParent();
    markers.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); const mat = m.material as THREE.MeshBasicMaterial | undefined; mat?.map?.dispose(); mat?.dispose(); });
    markers = null;
  };
  const syncSurface = (): void => {
    game.interactions.removeByOwner(SURFACE_OWNER);
    const cur = game.scenes.current;
    if (!cur || cur.id !== 'exterior:ucla') return;
    // (re)build when missing or when the ground moved under a marker (terrain / surfaces arrived later)
    if (markers && surfaceAccess.some((n, i) => Math.abs(groundAt(...(n.surfacePos ?? n.pos)) - markerYs[i]) > 0.05)) disposeMarkers();
    markers ??= buildMarkers();
    if (markers.parent !== cur.scene) cur.scene.add(markers);
    for (const n of surfaceAccess) {
      const [x, z] = n.surfacePos ?? n.pos;
      const what = n.accessKind === 'portal' ? 'Underpass + tunnels' : n.accessKind === 'stair' ? 'Stairs down to the utility tunnels' : 'Hatch down to the utility tunnels';
      game.interactions.add({ id: `${SURFACE_OWNER}:${n.id}`, kind: 'tunnel-entrance', owner: SURFACE_OWNER, x, z, radius: 2.4, prompt: `${what} (imagined layout)`, data: { nodeId: n.id } });
    }
  };
  ctx.onZone((w) => { if (w.zone.id === 'ucla') syncSurface(); });

  // ---------------------------------------------------------------- events
  game.bus.on('scene:changed', ({ id }) => {
    if (active && scene && id !== scene.id) cleanup();   // somebody else switched scenes (bus ride, zone change, building)
    syncSurface();
  });
  game.bus.on('interact', (ev) => {
    const t = ev.target;
    if (t.owner === SURFACE_OWNER) { ev.handled = enter((t.data as { nodeId: string }).nodeId); return; }
    if (t.owner === NOTICE_OWNER) { showNotice(); ev.handled = true; return; }
    if (scene && t.owner === scene.id) ev.handled = scene.handleInteract(t);
  });
  game.bus.on('quality:changed', ({ settings }) => { scene?.setQuality(settings.preset); });
  game.addSystem(() => {
    if (!active || !scene || game.scenes.current !== scene) return;
    const s = game.state;
    game.player.groundY = scene.groundAt(s.pos[0], s.pos[2]);
  });

  // minimap: the explored schematic instead of the bare "Indoors" notice
  game.ui.minimap.indoorPainter = (g, px, dpr) => {
    if (!active || !scene) return false;
    const s = game.state;
    // the schematic fits the whole network into the canvas; zoom in around the player so corridors are readable
    const pr = mapProjection(scene.layout, px, px), zoom = 3.2;
    g.save();
    g.fillStyle = '#0b1014'; g.fillRect(0, 0, px, px);
    g.translate(px / 2, px / 2); g.scale(zoom, zoom); g.translate(-(s.pos[0] * pr.scale + pr.ox), -(s.pos[2] * pr.scale + pr.oy));
    drawTunnelMap(g, scene.layout, px, px, { explored: scene.explored, collectedStamps: scene.collected, labels: false, showUnexplored: true, player: { x: s.pos[0], z: s.pos[2], yaw: s.yaw } });
    g.restore();
    g.fillStyle = 'rgba(8,12,16,0.78)'; g.fillRect(0, px - 30 * dpr, px, 30 * dpr);
    g.fillStyle = '#ffd100'; g.textAlign = 'center'; g.font = `700 ${10 * dpr}px sans-serif`;
    g.fillText('UNDERGROUND', px / 2, px - 18 * dpr);
    g.fillStyle = '#e6edf3'; g.font = `${8 * dpr}px sans-serif`;
    g.fillText('imagined layout', px / 2, px - 7 * dpr);
    return true;
  };

  // ---------------------------------------------------------------- service + test hooks
  const listNodes = (): TunnelNodeInfo[] => file.nodes.map((n) => ({ id: n.id, kind: n.kind, accessKind: n.accessKind ?? null, label: n.label ?? null, buildingId: n.buildingId ?? null, x: n.pos[0], z: n.pos[1], y: n.y }));
  const listStamps = (): ReturnType<TunnelsService['listStamps']> => {
    const sc = ensureScene();
    return sc.decor.stamps.map((s) => ({ id: s.stamp.id, nodeId: s.stamp.nodeId, name: s.stamp.name, collected: sc.collected.has(s.stamp.id), x: s.x, z: s.z }));
  };
  const service: TunnelsService = {
    file, disclaimer,
    get inside() { return active; },
    enter, goToNode, exitVia, listNodes, listStamps,
    collectStamp: (id) => ensureScene().collectStamp(id),
    scene: () => scene,
    state: () => ({
      inside: active, interior: game.state.interior, area, label: game.state.indoorLabel, y: game.state.pos[1], groundY: game.player.groundY,
      stats: scene ? scene.stats() : null, collected: scene ? [...scene.collected] : [], explored: scene ? Math.round(scene.explored.fraction * 1000) / 1000 : 0,
      nodes: file.nodes.length, access: access.length, surfaceEntrances: surfaceAccess.length, buildingDoors: doorNodeOf.size, stamps: file.stamps.length,
      mapOpen: scene?.mapOpen ?? false, disclaimer,
    }),
  };
  ctx.services.set('tunnels', service);
  ctx.testApi.tunnels = {
    enter, goToNode, exitVia, listNodes, listStamps,
    collectStamp: service.collectStamp, state: service.state,
    /** Open the notice card (like pressing E at an entrance sign). */
    readNotice: () => { showNotice(); return infoCard(ctx).current; },
    closeCard: () => infoCard(ctx).close(),
    /** Surface entrances (outdoor stairs / hatches / portals): [{ id, accessKind, x, z }]. */
    surfaceEntrances: () => surfaceAccess.map((n) => ({ id: n.id, accessKind: n.accessKind ?? null, x: (n.surfacePos ?? n.pos)[0], z: (n.surfacePos ?? n.pos)[1] })),
    /** Building.id -> access node id of its basement door. */
    buildingDoors: () => Object.fromEntries([...doorNodeOf].map(([b, n]) => [b, n.id])),
  };
}
