// Gameplay slice entry point: directory + waypoint guidance, Class Rush (opt-in,
// with an offline fallback), scoreboard, Esc menu / settings / controls help.
//
//   const campus = new Campus(game.zoneData('ucla')!, await loadClassrooms());
//   const interiors = registerInteriors(game, campus);
//   const gameplay = registerGameplay(game, campus, { interiors });
//
// `game` is core/game.ts Game (see GameplayHost in ./host.ts for what is used).
// `interiors` is optional; with it the guidance continues indoors ("go to floor N,
// room X") and classroom waypoints know the generated floor of each room.
// Nothing here edits existing modules: widgets are appended to game.ui.root, the
// directory replaces the full map's built-in list from outside (DirectoryPanel.
// mountIntoMap) and the engine is driven through public fields and bus events.

import '../ui/gameplay.css';
import type { DirectoryEntry } from '../data/campus.ts';
import { isTyping } from '../player/input.ts';
import { Menu } from '../menu/menu.ts';
import { SettingsApplier, SettingsStore } from '../menu/settings.ts';
import { DirectoryPanel } from '../ui/directoryPanel.ts';
import { h } from '../ui/dom.ts';
import { Sparkles, icon } from '../ui/kit.ts';
import { GuideBar } from '../ui/guideBar.ts';
import { RushBanner } from '../ui/rushBanner.ts';
import { Scoreboard } from '../ui/scoreboard.ts';
import { Guidance } from './guidance.ts';
import type { GameplayCampus, GameplayHost, IndoorGuideProvider } from './host.ts';
import { RushMode, type RushOptions } from './rushMode.ts';

export interface GameplayOptions {
  interiors?: IndoorGuideProvider | null;
  /** Offline Class Rush timing overrides (tests). */
  rush?: RushOptions;
  settings?: SettingsStore;
}

export interface Gameplay {
  readonly guidance: Guidance;
  readonly rush: RushMode;
  readonly menu: Menu;
  readonly settings: SettingsStore;
  readonly scoreboard: Scoreboard;
  readonly directory: DirectoryPanel | null;
  /** Set a waypoint to a Building.id / Classroom.id; false when unknown. */
  goTo(id: string): boolean;
  /** Snapshot for tests / debugging. */
  describe(): Record<string, unknown>;
  dispose(): void;
}

export function registerGameplay(host: GameplayHost, campus: GameplayCampus | null, opts: GameplayOptions = {}): Gameplay {
  const root = host.ui.root, offs: Array<() => void> = [];
  const settings = opts.settings ?? new SettingsStore();
  const applier = new SettingsApplier(host, settings);
  const guidance = new Guidance(host, campus, opts.interiors ?? null);
  const rush = new RushMode(host, campus, guidance, opts.rush);

  // ---- widgets ----
  const guideBar = new GuideBar(host, () => guidance.clear());
  const banner = new RushBanner(() => rush.view());
  const scoreboard = new Scoreboard(rush, (open) => { host.blockInput('scores', open); if (open) host.input.releaseLock(); });
  const top = h('div', { class: 'gp-top', id: 'gp-top' }, guideBar.el, banner.el);
  const map = host.ui.fullmap;
  const menu = new Menu(host, settings, {
    rushJoined: () => rush.joined,
    toggleRush: () => rush.toggle(),
    openMap: () => host.bus.emit('ui:map', { open: true }),
    openScoreboard: () => scoreboard.setSticky(true),
    clearWaypoint: () => guidance.clear(),
    onRushChange: (fn) => rush.onChange(fn),
  });
  root.append(top, scoreboard.el, menu.el);
  // the Menu button sits under the HUD's location line when there is one
  (root.querySelector('.hud-buttons') ?? root).append(menu.buttonEl);
  // Touch players have no hotkeys: ONE compact button under the Menu button opens the menu at its Activities
  // section (Quests, Almanac, Emote, Social ...). It is not part of .hud-buttons, which holds the Menu button only.
  let activitiesBtn: HTMLButtonElement | null = null;
  if (root.classList.contains('touch-ui')) {
    activitiesBtn = h('button', { type: 'button', id: 'touch-activities', class: 'gp-touch-activities kit-ibtn gold hidden', 'aria-label': 'Activities: quests, almanac, emotes, social', onclick: () => menu.openActivities() }, icon(Sparkles, 20));
    (root.querySelector('.hud-left') ?? root).append(activitiesBtn);
    offs.push(() => activitiesBtn?.remove());
  }

  // ---- directory inside the full map ----
  let directory: DirectoryPanel | null = null;
  if (campus) {
    const pick = (e: DirectoryEntry): void => {
      // entries with their own action (off-campus visits, info cards — added by feature modules) do not set a waypoint
      if (e.action) { map?.setOpen(false); e.action(); return; }
      if (!guidance.goTo(e)) return;
      const b = campus.buildingById.get(e.buildingId);
      if (b && host.state.zone === 'ucla') map?.centerOn(b.centroid[0], b.centroid[1], 1.2);
      if (window.innerWidth < 700) map?.setOpen(false); // phones: the list covers the map anyway
    };
    directory = new DirectoryPanel(() => campus.directory(), pick, () => map?.setOpen(false));
    if (map) directory.mountIntoMap(map.el); else root.append(directory.el);
  }

  // ---- keys: Tab = scoreboard (hold), R = join/leave Class Rush ----
  const onKeyDown = (e: KeyboardEvent): void => {
    if (!host.state.started || isTyping(e.target)) return;
    if (e.code === 'Tab') { e.preventDefault(); if (host.input.enabled || scoreboard.open) scoreboard.setHeld(true); }
    else if (e.code === 'KeyR' && !e.repeat && host.input.enabled && !e.ctrlKey && !e.metaKey) rush.toggle();
    else if (e.code === 'Escape' && scoreboard.isSticky) scoreboard.setSticky(false);
  };
  const onKeyUp = (e: KeyboardEvent): void => { if (e.code === 'Tab') scoreboard.setHeld(false); };
  const onBlur = (): void => scoreboard.setHeld(false);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  offs.push(() => { window.removeEventListener('keydown', onKeyDown); window.removeEventListener('keyup', onKeyUp); window.removeEventListener('blur', onBlur); });

  // ---- per frame ----
  let layoutKey = '', layoutAcc = 1;
  offs.push(host.addSystem((dt) => {
    guideBar.update(dt); banner.update(dt); scoreboard.update(dt);
    // Tell the stylesheet where the top stack goes and how much room it takes: it sits at the top centre, or
    // below the interior system's top-centre chip (".int-chip", building / floor / buttons) while indoors;
    // toasts move below it.
    layoutAcc += dt;
    if (layoutAcc < 0.25) return;
    layoutAcc = 0;
    const any = guideBar.visible || banner.visible;
    let topPx = 0;
    if (host.state.interior) {
      const chip = root.querySelector<HTMLElement>('.int-chip:not(.hidden)')?.getBoundingClientRect();
      if (chip && chip.height > 0 && chip.top < 260) topPx = Math.round(chip.bottom + 6);
    }
    const key = `${guideBar.visible ? 1 : 0}${banner.visible ? 1 : 0}|${topPx}|${any ? top.offsetHeight : 0}`;
    if (key === layoutKey) return;
    layoutKey = key;
    root.style.setProperty('--gp-h', `${any ? top.offsetHeight + 6 : 0}px`);
    if (topPx) root.style.setProperty('--gp-top', `${topPx}px`); else root.style.removeProperty('--gp-top');
  }));
  const showAll = (): void => { top.classList.remove('hidden'); menu.button.classList.remove('hidden'); activitiesBtn?.classList.remove('hidden'); };
  if (host.state.started) showAll(); else { top.classList.add('hidden'); menu.button.classList.add('hidden'); offs.push(host.bus.on('game:started', showAll)); }

  return {
    guidance, rush, menu, settings, scoreboard, directory,
    goTo: (id) => !!guidance.goTo(id),
    describe: () => ({
      waypoint: host.state.waypoint, guide: host.state.guide, markerVisible: guidance.marker.visible,
      rush: rush.view(), scores: rush.scores(), menuOpen: menu.open, menuTab: menu.currentTab,
      scoreboardOpen: scoreboard.open, settings: { ...settings.get() }, directoryMounted: !!directory?.el.isConnected,
    }),
    dispose: () => {
      for (const off of offs) off();
      rush.dispose(); guidance.dispose(); applier.dispose(); menu.dispose();
      top.remove(); scoreboard.el.remove(); directory?.el.remove();
      root.style.removeProperty('--gp-h'); root.style.removeProperty('--gp-top');
    },
  };
}
