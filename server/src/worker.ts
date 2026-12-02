// Cloudflare Workers entry (wrangler.jsonc `main`): multiplayer for the Workers deploy.
//
// The Worker only routes: the WebSocket path, /healthz and /stats go to ONE global Durable Object (GameRoom, named
// 'world'), so every player on the site shares one Hub, the same game logic the Node server runs (server.ts).
// Every other path is the built client, served straight from static assets (wrangler.jsonc `run_worker_first`
// sends only those three paths through this code).
//
// GameRoom keeps its sockets with plain accept() rather than the hibernation API: the Hub ticks 10 times a
// second while anyone is connected, so the object has to stay awake anyway. Its state (players, Class Rush
// scores, leaderboards) lives in memory and starts fresh when the object is unloaded, which happens after the
// last player leaves or on a redeploy; clients reconnect on their own. The play statistics (stats/) are the
// exception: they are written to the object's SQLite storage and survive both.
import { DurableObject } from 'cloudflare:workers';
import { WS_PATH } from '../../shared/types.ts';
import { BUILTIN_CLASSROOMS, parseClassroomFile, type TargetRoom } from './game.ts';
import { Hub } from './hub.ts';
import { Room } from './room.ts';
import { SqlStatsStore, StatsTracker, STATS_PATH, statsResponse } from './stats/index.ts';
import { WeatherService, attachWeather } from './weather/index.ts';
import { worldBuildingNames, worldQuestConfigs, worldTunnels } from './worldData.ts';
import { loadWorldAnchors, reachableRooms } from './worldAnchors.ts';
import { worldFilesFrom, type WorldFiles } from './worldFiles.ts';

export interface Env {
  /** The built client (client/dist), wrangler.jsonc `assets`. */
  ASSETS: Fetcher;
  GAME_ROOM: DurableObjectNamespace<GameRoom>;
  /** "off" turns off the live weather poll (api.weather.gov); players then see clear skies. */
  WEATHER?: string;
}

/** The published world files the Hub reads (client/public/world, served from the assets under /world/). */
const WORLD_FILES = [
  'classrooms.json', 'ucla.json', 'rosebowl.json', 'jrs.json', 'dorms.json', 'dining.json', 'tunnels.json', 'facts.json', 'pois.json', 'courtyards.json',
];

const log = (m: string): void => console.log(m);

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === WS_PATH || path === '/healthz' || path === STATS_PATH) return env.GAME_ROOM.getByName('world').fetch(request);
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;

export class GameRoom extends DurableObject<Env> {
  private hub!: Hub;
  private room!: Room;
  private stats!: StatsTracker;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // No request is handled until the world files are in and the Hub exists.
    ctx.blockConcurrencyWhile(async () => this.setUp(await this.fetchWorldFiles()));
  }

  /** Fetch and parse the world files from the static assets once; a missing or broken file is left out. */
  private async fetchWorldFiles(): Promise<WorldFiles> {
    const files: Record<string, unknown> = {};
    await Promise.all(WORLD_FILES.map(async (name) => {
      try {
        const res = await this.env.ASSETS.fetch(`https://assets.local/world/${name}`);
        if (res.ok) files[name] = await res.json();
      } catch { log(`world: ${name} missing or not JSON`); }
    }));
    log(`world: loaded ${Object.keys(files).length} of ${WORLD_FILES.length} files`);
    return worldFilesFrom('assets /world', files);
  }

  private setUp(files: WorldFiles): void {
    const classrooms: readonly TargetRoom[] = parseClassroomFile(files.read('classrooms.json')) ?? BUILTIN_CLASSROOMS;
    const world = loadWorldAnchors([files], log);
    // Same options as server.ts startServer() with its defaults: Class Rush only targets rooms in enterable buildings.
    // Play statistics live in this object's SQLite, so they outlast restarts and redeploys (stats/store.ts).
    this.stats = new StatsTracker({ store: new SqlStatsStore(this.ctx.storage.sql), now: Date.now, log, placeName: worldBuildingNames([files]) });
    this.hub = new Hub({
      stats: this.stats,
      now: Date.now,
      random: Math.random,
      classrooms: () => reachableRooms(classrooms, world),
      minClaimMs: 3_000,
      spaceChangeMinMs: 1_000,
      quests: { configs: worldQuestConfigs([files], log) },
      minigames: { tunnels: worldTunnels([files], log) },
      world,
    });

    // Live weather for the default zones (ucla, rosebowl, jrs), polled only while someone is connected; the
    // service keeps its own 60 minute spacing per zone, so reconnects do not refetch.
    const weatherOn = !/^(off|0|false|no)$/i.test(this.env.WEATHER ?? '');
    const weather = new WeatherService({ log: (m) => log(`weather: ${m}`) });
    attachWeather({ broadcast: (m) => this.hub.broadcastAll(m), onJoin: (cb) => this.hub.onJoin((send) => cb(send)) }, weather);

    this.room = new Room({
      hub: this.hub,
      log,
      onActive: (active) => { if (!weatherOn) return; if (active) weather.start(); else weather.stop(); },
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === STATS_PATH) {
      const r = statsResponse(url, (days) => this.stats.report(days));
      return new Response(r.body, { status: r.status, headers: { 'content-type': r.contentType, 'cache-control': 'no-store' } });
    }
    if (url.pathname === '/healthz') {
      return Response.json({ ok: true, players: this.hub.playerCount }, { headers: { 'cache-control': 'no-store' } });
    }
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('websocket endpoint', { status: 426, headers: { upgrade: 'websocket' } });
    }
    const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
    const refused = this.room.refusal({ origin: request.headers.get('Origin') ?? undefined, host: request.headers.get('Host') ?? undefined, ip });
    if (refused !== null) return new Response(null, { status: refused });

    const { 0: client, 1: server } = new WebSocketPair();
    server.accept();
    const country = (request as { cf?: { country?: unknown } }).cf?.country;
    this.room.accept(server, ip, { userAgent: request.headers.get('User-Agent') ?? undefined, country: typeof country === 'string' ? country : undefined });
    return new Response(null, { status: 101, webSocket: client });
  }
}
