// Lazy build / unbuild of the network in spatial clusters (pure logic; the builder is injected).
// The network is ~7.7 km long: only clusters near the player hold GPU geometry.

import type { TunnelLayout } from './layout.ts';

export interface Cluster {
  id: number;
  /** Grid cell "cx,cz". */
  key: string;
  segs: number[];
  nodes: number[];
  minX: number; maxX: number; minZ: number; maxZ: number;
}

/** Group segments (by midpoint) and nodes (by position) into square cells. Every segment / node is in exactly one cluster. */
export function buildClusters(layout: TunnelLayout, cell = 96): Cluster[] {
  const map = new Map<string, Cluster>();
  const get = (x: number, z: number): Cluster => {
    const key = `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
    let c = map.get(key);
    if (!c) { c = { id: map.size, key, segs: [], nodes: [], minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity }; map.set(key, c); }
    return c;
  };
  const grow = (c: Cluster, x: number, z: number, pad: number): void => {
    c.minX = Math.min(c.minX, x - pad); c.maxX = Math.max(c.maxX, x + pad); c.minZ = Math.min(c.minZ, z - pad); c.maxZ = Math.max(c.maxZ, z + pad);
  };
  for (const s of layout.segs) {
    const st = s.stations, mid = st[Math.floor(st.length / 2)], first = st[0];
    const c = get(st.length === 2 ? (first.x + st[1].x) / 2 : mid.x, st.length === 2 ? (first.z + st[1].z) / 2 : mid.z);
    c.segs.push(s.index);
    for (const q of st) grow(c, q.x, q.z, s.halfW + 0.5);
  }
  for (const n of layout.nodes) {
    const c = get(n.node.pos[0], n.node.pos[1]);
    c.nodes.push(n.index);
    grow(c, n.node.pos[0], n.node.pos[1], n.node.size ? Math.max(n.node.size[0], n.node.size[1]) / 2 + 4 : 5);
  }
  return [...map.values()];
}

export function clusterDistance(c: Cluster, x: number, z: number): number {
  const dx = x < c.minX ? c.minX - x : x > c.maxX ? x - c.maxX : 0;
  const dz = z < c.minZ ? c.minZ - z : z > c.maxZ ? z - c.maxZ : 0;
  return Math.hypot(dx, dz);
}

export interface StreamerOptions<H> {
  /** Clusters closer than this get built ... */
  loadRadius: number;
  /** ... and are disposed once farther than this (> loadRadius, hysteresis). */
  unloadRadius: number;
  /** Upper bound on builds per update() call, so a frame never builds the whole neighbourhood. */
  maxBuildsPerUpdate?: number;
  build(cluster: Cluster): H;
  dispose(handle: H, cluster: Cluster): void;
}

export class ClusterStreamer<H> {
  readonly loaded = new Map<number, H>();
  builds = 0; disposals = 0;
  private order: Cluster[] = [];

  constructor(readonly clusters: readonly Cluster[], private opts: StreamerOptions<H>) {
    if (!(opts.unloadRadius > opts.loadRadius)) throw new Error('ClusterStreamer: unloadRadius must exceed loadRadius');
  }

  /**
   * Build what is near (nearest first, at most maxBuildsPerUpdate), drop what is far.
   * Returns the number of clusters still waiting to be built.
   */
  update(x: number, z: number, maxBuilds = this.opts.maxBuildsPerUpdate ?? 1): number {
    const { loadRadius, unloadRadius } = this.opts;
    // a NaN position compares "inside" every box (distance 0) and would build the whole network: ignore it
    if (!Number.isFinite(x) || !Number.isFinite(z)) return 0;
    for (const [id, h] of this.loaded) {
      const c = this.clusters[id];
      if (clusterDistance(c, x, z) > unloadRadius) { this.opts.dispose(h, c); this.loaded.delete(id); this.disposals++; }
    }
    const want = this.order; want.length = 0;
    for (const c of this.clusters) if (!this.loaded.has(c.id) && clusterDistance(c, x, z) <= loadRadius) want.push(c);
    if (!want.length) return 0;
    want.sort((a, b) => clusterDistance(a, x, z) - clusterDistance(b, x, z));
    let built = 0;
    for (const c of want) {
      if (built >= maxBuilds) break;
      this.loaded.set(c.id, this.opts.build(c)); this.builds++; built++;
    }
    return want.length - built;
  }

  /** Build everything in range right now (scene entry / teleports). */
  flush(x: number, z: number): void { this.update(x, z, Infinity); }

  disposeAll(): void {
    for (const [id, h] of this.loaded) { this.opts.dispose(h, this.clusters[id]); this.disposals++; }
    this.loaded.clear();
  }
}
