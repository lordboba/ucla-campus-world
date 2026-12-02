// Where the server's world data comes from. The loaders (worldAnchors.ts, quests/configs.ts) only parse;
// they ask a WorldFiles for the published client/public/world/*.json files by name, so the same code runs in
// Node (read from disk: worldFilesNode.ts) and in the Cloudflare Durable Object (fetched once at start: worker.ts).

/** One directory of published world files (classrooms.json, ucla.json, ...). */
export interface WorldFiles {
  /** Shown in logs, e.g. the directory path. */
  readonly label: string;
  /** The parsed JSON of `name` (e.g. 'ucla.json'), or null when it is missing or not valid JSON. */
  read(name: string): unknown;
}

/** WorldFiles over files that are already parsed (the Durable Object; tests). */
export function worldFilesFrom(label: string, files: Readonly<Record<string, unknown>>): WorldFiles {
  return { label, read: (name) => files[name] ?? null };
}
