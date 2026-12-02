// Lazy Hub inputs built from WorldFiles: quest configs and tunnel courses (relocation anchors: worldAnchors.ts).
// Shared by the Node server (server.ts, files on disk) and the Durable Object (worker.ts, files fetched at start).
import type { TunnelFile } from '../../shared/types.ts';
import { activityConfigsFromQuestData, loadQuestData, type ActivityConfigs } from './quests/index.ts';
import type { WorldFiles } from './worldFiles.ts';

const RETRY_MS = 30_000;

/**
 * Bear Tag / Hide and Seek configs from the published world files (ucla.json + classrooms.json + pois.json), taken
 * from the first source that has them. Loaded lazily and retried while missing, so a server started before the
 * first client build still gets real configs once the files exist.
 */
export function worldQuestConfigs(sources: readonly WorldFiles[], log: (m: string) => void): ActivityConfigs {
  let data: ReturnType<typeof loadQuestData> = null;
  let lastTry = -Infinity;
  return activityConfigsFromQuestData(() => {
    if (data || Date.now() - lastTry < RETRY_MS) return data;
    lastTry = Date.now();
    for (const source of sources) { data = loadQuestData(source); if (data) { log(`quests: world data from ${source.label}`); break; } }
    if (!data) log('quests: no world data found - Bear Tag / Hide and Seek lobbies are unavailable');
    return data;
  });
}

/**
 * Building names by Building.id (PlayerState.interior) from the zone files, for the play statistics (stats/report.ts).
 * Lazy and retried while missing, like the quest data; an unknown or unnamed building gives undefined.
 */
export function worldBuildingNames(sources: readonly WorldFiles[]): (id: string) => string | undefined {
  let names: Map<string, string> | null = null;
  let lastTry = -Infinity;
  return (id) => {
    if (!names && Date.now() - lastTry >= RETRY_MS) {
      lastTry = Date.now();
      const found = new Map<string, string>();
      for (const zone of ['ucla.json', 'rosebowl.json', 'jrs.json']) {
        for (const source of sources) {
          const f = source.read(zone) as { buildings?: { id?: unknown; name?: unknown }[] } | null;
          if (!f || !Array.isArray(f.buildings)) continue;
          for (const b of f.buildings) if (typeof b?.id === 'string' && typeof b.name === 'string' && b.name) found.set(b.id, b.name);
          break;
        }
      }
      if (found.size) names = found;
    }
    return names?.get(id);
  };
}

/** tunnels.json for the Tunnel Maze Dash leaderboards (lazy, retried while missing, like the quest data). */
export function worldTunnels(sources: readonly WorldFiles[], log: (m: string) => void): () => TunnelFile | null {
  let file: TunnelFile | null = null;
  let lastTry = -Infinity;
  return () => {
    if (file || Date.now() - lastTry < RETRY_MS) return file;
    lastTry = Date.now();
    for (const source of sources) {
      const f = source.read('tunnels.json') as TunnelFile | null;
      if (f && Array.isArray(f.nodes) && Array.isArray(f.segments)) { file = f; log(`minigames: tunnels from ${source.label}`); break; }
    }
    return file;
  };
}

