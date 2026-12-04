// blackMarket feature: Scooter Black Market next to Southern Regional Library Facility,
// the Hill tennis courts, and Centennial Hall; wearable Banana Man costume (B) + throw/sell bananas (G);
// and Royce-Powell Quad student swiping (R) to earn BruinBucks.
import * as THREE from 'three';
import { isTyping } from '../../player/input.ts';
import { ExteriorScene } from '../../world/exteriorScene.ts';
import { DustPuffs } from '../../mount/props.ts';
import { VehicleSounds } from '../../mount/vehicleSounds.ts';
import type { EngineLike } from '../../mount/sounds.ts';
import {
  BLACK_MARKET_ITEMS,
  BLACK_MARKET_POS,
  BLACK_MARKET_YAW,
  bananaSalePayout,
  buildBananaMesh,
  buildBananaSuit,
  buildBlackMarketStall,
  buyBlackMarketItem,
  hasBlackMarketHyper,
  hasBlackMarketItem,
  isInQuad,
  loadBlackMarket,
  quadSwipeCooldown,
  recordBananaSale,
  recordQuadSwipe,
  saveBlackMarket,
  stepBananaProjectile,
  type BananaProjectile,
  type BananaSuitHandle,
  type BlackMarketItemId,
  type BlackMarketStall,
  type BlackMarketState,
} from '../../mount/blackMarket.ts';
import { S_FREE, S_LEAVE } from '../../ambient/students.ts';
import type { AppContext } from '../context.ts';
import { ambientService } from './ambient.ts';
import { audioService } from './audio.ts';
import type { VehiclesService } from './vehicles.ts';

const OWNER = 'blackMarket:stall';

interface LifeCrowdLike {
  live: readonly { x: number; z: number }[];
}

export function register(ctx: AppContext): void {
  const { game } = ctx;
  const player = game.player;
  const s = game.state;

  const state: BlackMarketState = loadBlackMarket();
  const sounds = new VehicleSounds(() => (audioService(ctx)?.kit().engine as unknown as EngineLike | undefined) ?? null);

  const fxGroup = new THREE.Group();
  fxGroup.name = 'black-market-fx';
  const dust = new DustPuffs();
  fxGroup.add(dust.group);

  let stall: BlackMarketStall | null = null;
  let bananaSuit: BananaSuitHandle | null = null;
  let wearingBanana = false;
  let shopOpen = false;
  let dirAdded = false;
  let stallSynced = false;
  let throwCooldown = 0;
  let swipeCooldown = 0;
  const bananas: BananaProjectile[] = [];

  const toast = (text: string, ms = 2600): void => game.bus.emit('ui:toast', { text, ms });
  const vehiclesSvc = (): VehiclesService | undefined => ctx.services.get('vehicles') as VehiclesService | undefined;
  const exterior = (): ExteriorScene | null => {
    const sc = game.scenes.current;
    return sc instanceof ExteriorScene && !s.interior ? sc : null;
  };
  const groundAt = (x: number, z: number): number => {
    const w = ctx.worlds.get('ucla');
    return w ? w.groundAt(x, z, 'floor') : (player.groundProbe ? player.groundProbe(x, z, player.position.y) : 0);
  };

  // Sync unlocked HYPER mode to vehicles service if already owned on load
  if (hasBlackMarketHyper(state)) {
    vehiclesSvc()?.unlockHyper();
  }

  // ---- Compact BruinBucks & Banana Man HUD pill (bottom-left)
  const hud = document.createElement('div');
  hud.style.cssText = 'position:fixed;left:16px;bottom:20px;z-index:21;display:none;align-items:center;gap:10px;padding:7px 13px;border-radius:999px;background:rgba(14,18,26,0.82);backdrop-filter:blur(8px);color:#f3f6fa;font:600 12.5px/1.2 system-ui,-apple-system,sans-serif;border:1px solid rgba(57,255,122,0.28);pointer-events:none;white-space:nowrap;';
  document.body.appendChild(hud);

  // refreshHud runs every frame: touch the DOM only when the pill's markup or visibility changes (an innerHTML write
  // forces a style recalc and layout even when the markup is the same)
  let hudDisplay = 'none', hudHtml = '';
  const setHud = (display: 'none' | 'flex', html?: string): void => {
    if (display !== hudDisplay) hud.style.display = hudDisplay = display;
    if (html !== undefined && html !== hudHtml) hud.innerHTML = hudHtml = html;
  };
  const refreshHud = (): void => {
    if (!s.started || !exterior() || s.zone !== 'ucla') {
      setHud('none');
      return;
    }
    const inQuad = isInQuad(player.position.x, player.position.z);
    const nearMarket = Math.hypot(player.position.x - BLACK_MARKET_POS[0], player.position.z - BLACK_MARKET_POS[1]) < 24;
    const show = wearingBanana || state.bucks > 0 || state.owned.length > 0 || inQuad || nearMarket;
    if (!show) {
      setHud('none');
      return;
    }
    const suitTag = wearingBanana
      ? `<span style="color:#ffe135">BANANA MAN</span><span style="opacity:.8">G Throw Banana ($${bananaSalePayout(state)})</span>`
      : '<span style="opacity:.75">N Banana Suit</span>';
    const quadTag = inQuad ? '<span style="color:#ff7b7b">R Swipe Quad Student</span>' : '';
    setHud('flex', `<span style="color:#39ff7a;font-weight:800">$${state.bucks}</span>${suitTag}${quadTag}`);
  };

  // ---- Black Market Shop Modal
  const modal = document.createElement('div');
  modal.style.cssText = 'position:fixed;inset:0;z-index:45;display:none;align-items:center;justify-content:center;background:rgba(6,8,14,0.68);backdrop-filter:blur(6px);font-family:system-ui,-apple-system,sans-serif;color:#eef2f7;';
  document.body.appendChild(modal);

  const closeShop = (): void => {
    if (!shopOpen) return;
    shopOpen = false;
    modal.style.display = 'none';
    game.input.enabled = true;
  };

  const renderShop = (): void => {
    const rows = BLACK_MARKET_ITEMS.map((item) => {
      const owned = hasBlackMarketItem(state, item.id);
      const canBuy = !owned && state.bucks >= item.price;
      const btnStyle = owned
        ? 'background:#1e3a2f;color:#39ff7a;border:1px solid #39ff7a55;cursor:default;'
        : canBuy
          ? 'background:#39ff7a;color:#0a1210;border:none;cursor:pointer;font-weight:700;'
          : 'background:#252a36;color:#8a94a6;border:1px solid rgba(255,255,255,0.1);cursor:not-allowed;';
      const action = owned && item.id === 'stealth-scooter'
        ? `<button data-summon="1" style="padding:7px 12px;border-radius:8px;background:#f038ff;color:#fff;border:none;cursor:pointer;font-weight:700;">Ride 40 m/s</button>`
        : `<button data-buy="${item.id}" ${owned || !canBuy ? 'disabled' : ''} style="padding:7px 12px;border-radius:8px;${btnStyle}">${owned ? 'Owned' : `$${item.price}`}</button>`;
      return `<div style="display:flex;align-items:center;justify-content:space-between;gap:14px;padding:11px 12px;border-radius:10px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);">
        <div>
          <div style="font-weight:700;font-size:14px;color:#fff">${item.name}</div>
          <div style="font-size:12px;color:#aeb7c6;margin-top:2px">${item.summary}</div>
        </div>
        ${action}
      </div>`;
    }).join('');

    modal.innerHTML = `<div style="width:min(490px,92vw);border-radius:16px;background:#11131d;border:1px solid rgba(57,255,122,0.4);box-shadow:0 22px 60px rgba(0,0,0,0.65);padding:20px 22px;">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
        <div>
          <div style="font-size:18px;font-weight:800;color:#39ff7a;letter-spacing:0.3px;">SCOOTER BLACK MARKET</div>
          <div style="font-size:12px;color:#b8c0d0;">Library & Tennis Courts Alley near Centennial</div>
        </div>
        <div style="font-size:18px;font-weight:800;color:#ffe135;">$${state.bucks}</div>
      </div>
      <div style="font-size:12px;color:#9aa5b8;background:rgba(255,225,53,0.08);border:1px solid rgba(255,225,53,0.22);border-radius:9px;padding:8px 10px;margin-bottom:12px;">
        Earn cash: press <b>N</b> for the Banana Man costume and <b>G</b> to throw/sell bananas to students ($${bananaSalePayout(state)} each), or head to the Royce-Powell Quad and press <b>R</b> near students.
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;">${rows}</div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:14px;font-size:12px;color:#8a94a6;">
        <span>Banana sales: ${state.bananaSales} | Quad swipes: ${state.quadSwipes}</span>
        <button data-close="1" style="padding:7px 14px;border-radius:8px;background:rgba(255,255,255,0.1);color:#fff;border:1px solid rgba(255,255,255,0.16);cursor:pointer;font-weight:600;">Close (Esc)</button>
      </div>
    </div>`;
  };

  const openShop = (): void => {
    if (shopOpen) return;
    shopOpen = true;
    game.input.enabled = false;
    renderShop();
    modal.style.display = 'flex';
  };

  modal.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target === modal || target.dataset.close) {
      closeShop();
      return;
    }
    if (target.dataset.summon) {
      closeShop();
      const [sx, sz] = BLACK_MARKET_POS;
      vehiclesSvc()?.rideHyperScooter(sx + 3.2, sz + 1.8, BLACK_MARKET_YAW);
      toast('Rolled out on your 40 m/s Black Market Hyper-Scooter!', 3200);
      return;
    }
    const buyId = target.dataset.buy as BlackMarketItemId | undefined;
    if (!buyId) return;
    const res = buyBlackMarketItem(state, buyId);
    if (res.ok && res.item) {
      sounds.modeBeep(2);
      if (buyId === 'hyper-ecu' || buyId === 'stealth-scooter') {
        vehiclesSvc()?.unlockHyper();
      }
      if (buyId === 'banana-gold' && bananaSuit) {
        bananaSuit.setGolden(true);
      }
      toast(`Bought ${res.item.name}!`, 3000);
      renderShop();
      refreshHud();
      if (buyId === 'stealth-scooter') {
        closeShop();
        const [sx, sz] = BLACK_MARKET_POS;
        vehiclesSvc()?.rideHyperScooter(sx + 3.2, sz + 1.8, BLACK_MARKET_YAW);
      }
    } else if (res.reason === 'insufficient_funds' && res.item) {
      toast(`Need $${res.item.price - state.bucks} more for ${res.item.name}.`, 2400);
    }
  });

  // ---- Banana Man Costume toggle
  const setBananaSuit = (on: boolean): void => {
    wearingBanana = on;
    if (on) {
      if (!bananaSuit) {
        bananaSuit = buildBananaSuit();
        bananaSuit.setGolden(hasBlackMarketItem(state, 'banana-gold'));
        player.avatar.group.add(bananaSuit.group);
      }
      bananaSuit.group.visible = true;
      sounds.modeBeep(1);
      toast(`Banana Man suit ON! Press G near students to throw and sell bananas ($${bananaSalePayout(state)} each).`, 3200);
    } else {
      if (bananaSuit) bananaSuit.group.visible = false;
      toast('Took off the Banana Man costume.', 1800);
      (ctx.services.get('campusHeat') as { onDisguiseRemoved?(): void } | undefined)?.onDisguiseRemoved?.();
    }
    refreshHud();
  };

  // ---- Nearby student query (ambient students + campusLife crowd)
  const findNearestStudent = (x: number, z: number, radius: number): { x: number; z: number } | null => {
    let bestD2 = radius * radius;
    let best: { x: number; z: number } | null = null;
    const amb = ambientService(ctx)?.life('ucla')?.students;
    if (amb) {
      for (let i = 0; i < amb.capacity; i++) {
        const st = amb.state[i];
        if (st === S_FREE || st === S_LEAVE) continue;
        const dx = amb.x[i] - x, dz = amb.z[i] - z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = { x: amb.x[i], z: amb.z[i] };
        }
      }
    }
    const lifeSvc = ctx.services.get('campusLife') as { crowd(): LifeCrowdLike | null } | undefined;
    const live = lifeSvc?.crowd()?.live;
    if (live) {
      for (const n of live) {
        const dx = n.x - x, dz = n.z - z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = { x: n.x, z: n.z };
        }
      }
    }
    return best;
  };

  // ---- Throw / sell a banana (while wearing Banana Man costume)
  const throwBanana = (): void => {
    const ext = exterior();
    if (!ext || s.zone !== 'ucla') return;
    if (!wearingBanana) {
      toast('Press N to put on the Banana Man costume before throwing bananas!', 2600);
      return;
    }
    if (throwCooldown > 0) return;
    throwCooldown = 0.42;

    const mesh = buildBananaMesh();
    const yaw = player.yaw;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const bx = player.position.x + fx * 0.65;
    const by = player.position.y + 1.35;
    const bz = player.position.z + fz * 0.65;
    mesh.group.position.set(bx, by, bz);
    fxGroup.add(mesh.group);
    bananas.push({
      x: bx,
      y: by,
      z: bz,
      vx: fx * 11.5,
      vy: 4.4,
      vz: fz * 11.5,
      age: 0,
      mesh,
    });
    sounds.bikeBell();
  };

  // ---- Swipe BruinBucks from a student at the Royce-Powell Quad
  const attemptQuadSwipe = (): void => {
    const ext = exterior();
    if (!ext || s.zone !== 'ucla') return;
    const px = player.position.x, pz = player.position.z;
    if (!isInQuad(px, pz)) {
      toast('Head to the Royce-Powell Quad to swipe students for BruinBucks!', 2600);
      return;
    }
    if (swipeCooldown > 0) return;
    const near = findNearestStudent(px, pz, 4.2);
    if (!near) {
      toast('Get closer to a student in the Quad first!', 2000);
      return;
    }
    swipeCooldown = quadSwipeCooldown(state);
    const earned = recordQuadSwipe(state);
    const dx = near.x - px, dz = near.z - pz;
    const d = Math.hypot(dx, dz) || 1;
    const vx = (dx / d) * 6.5, vz = (dz / d) * 6.5;
    ambientService(ctx)?.knockdown(near.x, near.z, vx, vz, 1.8);
    const lifeKnock = ctx.services.get('campusLifeKnockdown') as { knockdown(x: number, z: number, vx: number, vz: number, r?: number): number } | undefined;
    lifeKnock?.knockdown(near.x, near.z, vx, vz, 1.8);
    dust.puff(near.x, groundAt(near.x, near.z) + 0.4, near.z, 7, 1.4);
    sounds.knockdownBump();
    toast(`Swiped $${earned} from a Quad student! (Total: $${state.bucks})`, 2600);
    (ctx.services.get('campusHeat') as { reportOffense?(x: number, z: number, amount: number, label: string): void } | undefined)
      ?.reportOffense?.(px, pz, 1.15, 'swiping a Quad student');
    refreshHud();
  };

  // ---- Keyboard controls: N Banana Suit, G Throw Banana, R Quad Swipe, Escape Close Shop
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape' && shopOpen) {
      closeShop();
      e.preventDefault();
      return;
    }
    if (e.repeat || isTyping(e.target) || !s.started || !game.input.enabled || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!exterior() || s.zone !== 'ucla') return;
    if (e.code === 'KeyN') {
      setBananaSuit(!wearingBanana);
      e.preventDefault();
    } else if (e.code === 'KeyG') {
      throwBanana();
      e.preventDefault();
    } else if (e.code === 'KeyR') {
      attemptQuadSwipe();
      e.preventDefault();
    }
  });

  // ---- World placement & map directory entry
  const ensureStall = (): void => {
    const ext = exterior();
    if (!ext || s.zone !== 'ucla') {
      if (stallSynced) {
        game.interactions.removeByOwner(OWNER);
        stallSynced = false;
      }
      return;
    }
    if (fxGroup.parent !== ext.scene) ext.scene.add(fxGroup);
    if (!stall) {
      stall = buildBlackMarketStall(groundAt);
      ext.scene.add(stall.group);
    } else if (stall.group.parent !== ext.scene) {
      ext.scene.add(stall.group);
    }
    if (!dirAdded) {
      dirAdded = true;
      ctx.campus.addDirectoryEntries([{
        kind: 'place',
        category: 'Landmarks',
        badge: 'Market',
        id: 'landmark:scooter-black-market',
        title: 'Scooter Black Market (Centennial)',
        sub: 'Library & Tennis Courts Alley · 40 m/s ECUs & Banana Cash',
        hay: 'scooter black market centennial tennis courts library banana man hyper',
        buildingId: 'way/422876641',
        action: () => {
          game.setWaypoint({ x: BLACK_MARKET_POS[0], z: BLACK_MARKET_POS[1], label: 'Scooter Black Market', zone: 'ucla' });
        },
      }]);
    }
    if (!stallSynced) {
      stallSynced = true;
      game.interactions.removeByOwner(OWNER);
      game.interactions.add({
        id: 'scooter-black-market-stall',
        kind: 'scooterBlackMarket',
        owner: OWNER,
        x: BLACK_MARKET_POS[0] + Math.sin(BLACK_MARKET_YAW) * 2.2,
        z: BLACK_MARKET_POS[1] + Math.cos(BLACK_MARKET_YAW) * 2.2,
        radius: 4.5,
        prompt: 'Open Scooter Black Market',
      });
    }
  };

  game.bus.on('interact', (ev) => {
    if (ev.handled) return;
    if (ev.target.kind === 'scooterBlackMarket') {
      openShop();
      ev.handled = true;
    }
  });

  game.bus.on('scene:changed', () => {
    closeShop();
    stallSynced = false;
    refreshHud();
  });

  // ---- Per-frame update
  game.addSystem((dt) => {
    ensureStall();
    dust.update(dt);
    if (throwCooldown > 0) throwCooldown = Math.max(0, throwCooldown - dt);
    if (swipeCooldown > 0) swipeCooldown = Math.max(0, swipeCooldown - dt);

    // Step flying bananas and check student sales
    for (let i = bananas.length - 1; i >= 0; i--) {
      const b = bananas[i];
      const done = stepBananaProjectile(b, dt, groundAt);
      const hit = findNearestStudent(b.x, b.z, done ? 3.2 : 2.3);
      if (hit) {
        const earned = recordBananaSale(state);
        ambientService(ctx)?.life('ucla')?.students.wave(hit.x, hit.z, 5);
        dust.puff(b.x, b.y, b.z, 5, 1.0);
        sounds.modeBeep(2);
        toast(`Sold a banana for $${earned}! (Total: $${state.bucks})`, 2400);
        b.mesh.dispose();
        bananas.splice(i, 1);
        refreshHud();
        continue;
      }
      if (done) {
        b.mesh.dispose();
        bananas.splice(i, 1);
      }
    }

    refreshHud();
  });

  // remoteSync (mount/remoteSync.ts) sends bananaLook so other players see the costume
  ctx.services.set('blackMarket', {
    bananaLook: (): 'gold' | 'plain' | null => (wearingBanana ? (hasBlackMarketItem(state, 'banana-gold') ? 'gold' : 'plain') : null),
    addBucks: (amount: number): number => {
      const add = Math.max(0, Math.floor(amount));
      if (add > 0) {
        state.bucks += add;
        saveBlackMarket(state);
        refreshHud();
      }
      return state.bucks;
    },
    /** Take up to `amount` BruinBucks (never below zero); returns how many were taken. */
    spendBucks: (amount: number): number => {
      const take = Math.min(state.bucks, Math.max(0, Math.floor(amount)));
      if (take > 0) {
        state.bucks -= take;
        saveBlackMarket(state);
        refreshHud();
      }
      return take;
    },
    bucks: () => state.bucks,
  });

  Object.assign(ctx.testApi, {
    blackMarket: {
      pos: () => [...BLACK_MARKET_POS],
      state: () => ({ ...state, owned: [...state.owned] }),
      wearingBanana: () => wearingBanana,
      setBananaSuit,
      throwBanana,
      attemptQuadSwipe,
      openShop,
      closeShop,
      grantBucks: (n: number) => {
        state.bucks += Math.max(0, Math.floor(n));
        refreshHud();
      },
      buy: (id: BlackMarketItemId) => buyBlackMarketItem(state, id),
    },
  });
}
