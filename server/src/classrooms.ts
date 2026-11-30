// Loads the classroom list published by the data pipeline and keeps it fresh.
import { readFileSync, statSync } from 'node:fs';
import { BUILTIN_CLASSROOMS, type TargetRoom } from './game.ts';

/** Extract usable targets from a parsed ClassroomFile; null when the shape is wrong or empty. */
export function parseClassroomFile(json: unknown): TargetRoom[] | null {
  if (typeof json !== 'object' || json === null) return null;
  const list = (json as { classrooms?: unknown }).classrooms;
  if (!Array.isArray(list)) return null;
  const out: TargetRoom[] = [];
  const seen = new Set<string>();
  for (const c of list) {
    if (typeof c !== 'object' || c === null) continue;
    const { id, osmBuildingId } = c as { id?: unknown; osmBuildingId?: unknown };
    if (typeof id !== 'string' || id.length === 0 || id.length > 64 || seen.has(id)) continue;
    seen.add(id);
    out.push(typeof osmBuildingId === 'string' && osmBuildingId ? { id, osmBuildingId } : { id });
  }
  return out.length > 0 ? out : null;
}

export class ClassroomStore {
  private list: readonly TargetRoom[] = BUILTIN_CLASSROOMS;
  private timer: NodeJS.Timeout | null = null;
  private stamp = '';
  source = 'builtin';

  /** `paths` are tried in order; the first one that parses wins. */
  constructor(private readonly paths: readonly string[], private readonly log: (m: string) => void = () => {}) {}

  get = (): readonly TargetRoom[] => this.list;

  reload(): void {
    for (const p of this.paths) {
      let text: string;
      try { text = readFileSync(p, 'utf8'); } catch { continue; }
      let parsed: TargetRoom[] | null = null;
      try { parsed = parseClassroomFile(JSON.parse(text)); } catch { /* half-written file: keep what we have */ }
      if (!parsed) { this.log(`classrooms: ${p} unreadable or empty, keeping ${this.list.length} from ${this.source}`); return; }
      this.list = parsed;
      this.source = p;
      this.log(`classrooms: loaded ${parsed.length} (${parsed.filter((c) => c.osmBuildingId).length} mapped to a building) from ${p}`);
      return;
    }
    if (this.source !== 'builtin') this.log('classrooms: file disappeared, keeping last good list');
  }

  /** mtime+size of every candidate; changes when a file appears, disappears or is rewritten. */
  private fingerprint(): string {
    return this.paths.map((p) => {
      try { const st = statSync(p); return `${st.mtimeMs}:${st.size}`; } catch { return '-'; }
    }).join('|');
  }

  /** Poll for the file appearing or changing (works even when it does not exist yet). */
  watch(intervalMs = 2000): void {
    if (this.timer) return;
    this.stamp = this.fingerprint();
    this.timer = setInterval(() => {
      const f = this.fingerprint();
      if (f === this.stamp) return;
      this.stamp = f;
      this.reload();
    }, intervalMs);
    this.timer.unref();
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
