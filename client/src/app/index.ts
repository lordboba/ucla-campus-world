// Feature registry. Order matters only where stated: world features (terrain -> sky -> stream ->
// landmarks -> pois) before traversal; everything else is independent.
// Each entry is a file in ./features/ exporting `register(ctx)`. Add features HERE, not in main.ts.
import type { ZoneId } from '../../../shared/types.ts';
import type { Game } from '../core/game.ts';
import type { Campus } from '../data/campus.ts';
import type { Gameplay } from '../game/index.ts';
import type { InteriorSystem } from '../interior/index.ts';
import { layeredGround, type AppContext, type ZoneWorld } from './context.ts';
import { register as registerFacts } from './features/facts.ts';
import { register as ambient } from './features/ambient.ts';
import { register as campusLife } from '../life/feature.ts';
import { register as audio } from './features/audio.ts';
import { register as benchmark } from './features/benchmark.ts';
import { register as bikes } from './features/bikes.ts';
import { register as boelter3420 } from './features/boelter3420.ts';
import { register as sciLab } from './features/sciLab.ts';
import { register as cheerSpots } from './features/cheerSpots.ts';
import { register as dorms } from './features/dorms.ts';
import { register as dining } from './features/dining.ts';
import { register as hillVenues } from './features/hillVenues.ts';
import { register as ackermanInterior } from './features/ackermanInterior.ts';
import { register as gymInteriors } from './features/gymInteriors.ts';
import { register as diddyRiese } from './features/diddyRiese.ts';
import { register as interiorsPlus } from './features/interiorsPlus.ts';
import { register as tunnels } from './features/tunnels.ts';
import { register as landmarks } from './features/landmarks.ts';
import { register as minigames } from './features/minigames.ts';
import { register as siteLandmarks } from './features/siteLandmarks.ts';
import { register as perf } from './features/perf.ts';
import { register as propCull } from './features/propCull.ts';
import { register as pois } from './features/pois.ts';
import { register as stairs } from './features/stairs.ts';
import { register as tennisCourts } from './features/tennisCourts.ts';
import { register as intramuralField } from './features/intramuralField.ts';
import { register as courtyards } from './features/courtyards.ts';
import { register as passages } from './features/passages.ts';
import { register as traffic } from './features/traffic.ts';
import { register as softBounds } from './features/softBounds.ts';
import { register as scrimmage } from './features/scrimmage.ts';
import { register as stadiumReturn } from './features/stadiumReturn.ts';
import { register as quests } from './features/quests.ts';
import { register as sky } from './features/sky.ts';
import { register as social } from './features/social.ts';
import { register as terrain } from './features/terrain.ts';
import { register as traversal } from './features/traversal.ts';
import { register as mount } from './features/mount.ts';
import { register as vehicles } from './features/vehicles.ts';
import { register as blackMarket } from './features/blackMarket.ts';
import { register as campusHeat } from './features/campusHeat.ts';
import { register as squirrelFeed } from './features/squirrelFeed.ts';
import { register as remoteSync } from '../mount/remoteSync.ts';
import { register as mascots } from './features/mascots.ts';
import { register as starship } from './features/starship.ts';

type Feature = { name: string; register: (ctx: AppContext) => void | Promise<void> };

/** Features in registration order. Each agent adds its own line(s). */
const FEATURES: Feature[] = [
  // world foundation (keep first, in this order): quality preset -> terrain (fills ZoneWorld) -> sky/weather
  { name: 'perf', register: perf },
  { name: 'terrain', register: terrain },
  { name: 'sky', register: sky },
  // world content on top of the lit exterior (keep after terrain + sky and before facts / quests / traversal):
  { name: 'landmarks', register: landmarks },     // landmark models, registry (services 'landmarks'), map stars, Rose Bowl extras
  { name: 'siteLandmarks', register: siteLandmarks }, // free-standing GLB landmarks (bear, fountain, Janss Steps, sculpture garden): placement, solids, ramps, water
  { name: 'stairs', register: stairs },           // OSM stairways through one stair abstraction (railings from OSM tags); before pois, which then skips its own stair corridors
  { name: 'tennisCourts', register: tennisCourts }, // fences, nets and their collision on the levelled tennis pads (world/courts.ts; steps are outdoor stairs)
  { name: 'intramuralField', register: intramuralField }, // the Intramural Field east of Drake: turf, fence, netting, light towers, goals, bleachers, scaffold tower
  { name: 'passages', register: passages },       // portal frames + lights of the passages the loader cut open (world/passages.json)
  { name: 'courtyards', register: courtyards },   // courtyard ground treatment, plants, passages (the loader already cut / opened them)
  { name: 'bikes', register: bikes },             // bike racks, shelters, share docks, parked bicycles (world/bike.json; before pois: its procedural racks step aside)
  { name: 'pois', register: pois },               // street furniture, stairs / bridges / walls, name signs, Places directory
  { name: 'traffic', register: traffic },         // traffic signals / pedestrian signals / crosswalk paint / stop signs (world/street-furniture.json)
  { name: 'softBounds', register: softBounds },
  { name: 'stadiumReturn', register: stadiumReturn }, // Rose Bowl / Jackie Robinson Stadium: return beacons, "Back to campus" in the menu and on the map
  // movement on the finished world (keep AFTER the world features above; quests look the service up when they register)
  { name: 'traversal', register: traversal },   // grapple-and-swing outdoors, game feel + its bus events, services 'traversal'   // gentle push back at Zone.softBounds (UCLA: south of the Fox theater)
  { name: 'mount', register: mount },           // ride the mini Bruin Bear (C): wraps the traversal mover, bear stops, remote bears (client/src/mount)
  { name: 'vehicles', register: vehicles },     // rideable campus bicycles (tap Shift to pedal) & e-scooters (Eco / Sport 15 / Sport+ 18 m/s)
  { name: 'blackMarket', register: blackMarket }, // Scooter Black Market near Centennial, Banana Man costume + banana throws, Quad student swiping
  { name: 'campusHeat', register: campusHeat },   // Lightweight 1-3 star Campus Heat meter + patrolling & chasing UCPD golf carts
  { name: 'remoteSync', register: remoteSync },   // others see your Banana Man costume + HYPER underglow (status ids in PlayerState.cos)
  { name: 'facts', register: registerFacts },       // gameplay: fun facts, Bruin Almanac, Campus Explorer stamps
  // interiors (keep this order: interiorsPlus provides the info card / off-campus sites, dorms before tunnels)
  { name: 'interiorsPlus', register: interiorsPlus }, // off-campus Clark Library, info card, sweep helpers
  { name: 'dorms', register: dorms },                 // dorm interiors for every building of dorms.json
  { name: 'dining', register: dining },               // Hill dining venues (world/dining.json; lazy chunk client/src/dining)
  { name: 'hillVenues', register: hillVenues },       // Hill storefronts + walk-in Hill Top Shop & Eclipse Gaming Lounge (RH145) + direct FEAST/dining doors
  { name: 'ackermanInterior', register: ackermanInterior }, // walk-in Ackerman Union: B-Level UCLA Store, A-Level esports + textbooks, 1st floor food court
  { name: 'gymInteriors', register: gymInteriors },   // walk-in John Wooden Center + Bruin Fitness Center (BFit, Carnesale Commons): E doors, BFit storefront, directory
  { name: 'diddyRiese', register: diddyRiese },       // Diddy Riese Cookies (926 Broxton Ave, Westwood Village) — press E for cookies (+$10 BruinBucks)
  { name: 'tunnels', register: tunnels },             // underground level (imagined layout) + its entrances
  { name: 'boelter3420', register: boelter3420 },     // landmark room on Boelter Hall floor 3
  { name: 'sciLab', register: sciLab },
  // gameplay: opt-in quests (keep AFTER facts / dorms / tunnels / landmark rooms; other services are looked up lazily)
  { name: 'quests', register: quests },
  // social: emotes, sitting, quick chat / pings / bubbles, character look, photo mode, friends (after pois + quests: seats, one wardrobe)
  { name: 'social', register: social },
  { name: 'cheerSpots', register: cheerSpots },
  // minigames: six opt-in activities on the quest board's "Activities" section + in-world posts (after quests / tunnels / facts / social)
  { name: 'minigames', register: minigames },
  // atmosphere (keep AFTER pois / tunnels / facts / quests: their services are read at registration and lazily)
  { name: 'ambient', register: ambient },             // NPC students, squirrels, birds, bus traffic, sprinklers, leaves (services 'ambient')
  { name: 'squirrelFeed', register: squirrelFeed },   // Press E near campus squirrels: feed one (first-person cutscene) or fight it (turn-based showdown)
  { name: 'starship', register: starship },           // Starship delivery robots on the sidewalks (after 'ambient': reuses its walk graph; client/src/mount/starshipRobots.ts)
  { name: 'scrimmage', register: scrimmage },         // Game Day at the Rose Bowl: two teams run a passing play on the field
  { name: 'campusLife', register: campusLife },       // client/src/life: role/schedule NPC crowd, chatter, club eggs (after 'ambient': reuses its walk graph)
  { name: 'mascots', register: mascots },             // Joe and Josie Bruin tour campus and the Rose Bowl on the shared clock (client/src/life/mascots.ts)
  { name: 'audio', register: audio },                 // procedural sound: ambience beds, footsteps, UI / quest sounds (services 'audio')
  { name: 'propCull', register: propCull },           // phone preset only: hide tiny far props (parked scooters, riders, carts, storefronts) past 150-250 m
  // tools (keep last): Menu › Settings › Graphics › "Run benchmark", ?bench=1, window.__game.benchmark()
  { name: 'benchmark', register: benchmark },
];

export function createContext(game: Game, campus: Campus, interiors: InteriorSystem, gameplay: Gameplay): AppContext {
  const zoneCbs: Array<(w: ZoneWorld) => void> = [];
  let resolveReady = (): void => {};
  const featuresReady = new Promise<void>((resolve) => { resolveReady = resolve; });
  const ctx: AppContext = {
    game, campus, interiors, gameplay,
    quality: 'laptop',
    weather: new Map(),
    worlds: new Map(),
    world(zone: ZoneId = game.state.zone): ZoneWorld {
      let w = ctx.worlds.get(zone);
      if (!w) {
        const data = game.zoneData(zone);
        if (!data) throw new Error(`zone ${zone} is not loaded`);
        const world: ZoneWorld = {
          zone: data, heightfield: null,
          terrainAt: () => 0,
          groundAt: (x, z, probe) => layeredGround(world, x, z, probe),
          buildingBaseY: () => 0,
          surfaces: [], solids: [], grapplePoints: [], replacedBuildings: new Set(),
        };
        w = world;
        ctx.worlds.set(zone, w);
      }
      return w;
    },
    onZone(cb) {
      zoneCbs.push(cb);
      for (const w of ctx.worlds.values()) cb(w);
    },
    services: new Map(),
    featuresReady,
    testApi: {},
  };
  featuresRegistered.set(ctx, resolveReady);
  const announce = (zone: ZoneId): void => { const w = ctx.world(zone); for (const cb of zoneCbs) cb(w); };
  game.bus.on('zone:loaded', ({ zone }) => announce(zone.id));
  // zones loaded before the context existed (the start zone): create their worlds now so onZone() sees them
  for (const id of game.loadedZones()) ctx.world(id);
  return ctx;
}

/** Register every feature in order; a failing feature is logged and skipped so the base game still runs. */
export async function registerFeatures(ctx: AppContext): Promise<void> {
  for (const f of FEATURES) {
    try { await f.register(ctx); }
    catch (err) { console.error(`[app] feature "${f.name}" failed to register`, err); }
  }
  featuresRegistered.get(ctx)?.();
}

/** Resolvers of AppContext.featuresReady, by context. */
const featuresRegistered = new WeakMap<AppContext, () => void>();
