// Minimal fake WebAudio graph recorder for node tests: records node creation, connections,
// start/stop times and AudioParam automation so tests can assert graph shape and scheduling.

export interface ParamEvent { type: 'set' | 'lin' | 'exp' | 'target' | 'cancel'; value: number; time: number; tc?: number }

export class FakeParam {
  events: ParamEvent[] = [];
  private v: number;
  constructor(v = 0) { this.v = v; }
  get value(): number { return this.v; }
  set value(x: number) { this.v = x; }
  setValueAtTime(value: number, time: number): this { this.events.push({ type: 'set', value, time }); return this; }
  linearRampToValueAtTime(value: number, time: number): this { this.events.push({ type: 'lin', value, time }); return this; }
  exponentialRampToValueAtTime(value: number, time: number): this {
    if (!(value > 0)) throw new RangeError('exponentialRampToValueAtTime needs a positive value');
    this.events.push({ type: 'exp', value, time }); return this;
  }
  setTargetAtTime(value: number, time: number, tc: number): this {
    if (!(tc >= 0)) throw new RangeError('bad time constant');
    this.events.push({ type: 'target', value, time, tc }); return this;
  }
  cancelScheduledValues(time: number): this { this.events.push({ type: 'cancel', value: 0, time }); return this; }
  /** Last value written by any automation call (or .value when none). */
  get last(): number { for (let i = this.events.length - 1; i >= 0; i--) if (this.events[i].type !== 'cancel') return this.events[i].value; return this.v; }
}

export class FakeNode {
  outputs: Array<FakeNode | FakeParam> = [];
  inputs: FakeNode[] = [];
  started: number | null = null;
  stopped: number | null = null;
  offset = 0;
  // every AudioParam / property any node kind may carry
  gain = new FakeParam(1);
  frequency = new FakeParam(440);
  Q = new FakeParam(1);
  threshold = new FakeParam(-24); knee = new FakeParam(30); ratio = new FakeParam(12); attack = new FakeParam(0.003); release = new FakeParam(0.25);
  positionX = new FakeParam(0); positionY = new FakeParam(0); positionZ = new FakeParam(0);
  type = '';
  buffer: FakeBuffer | null = null;
  loop = false;
  curve: Float32Array | null = null;
  panningModel = ''; distanceModel = ''; refDistance = 1; maxDistance = 10000; rolloffFactor = 1;
  constructor(readonly ctx: FakeContext, readonly kind: string) {}
  connect(dest: FakeNode | FakeParam): void {
    this.outputs.push(dest);
    if (dest instanceof FakeNode) dest.inputs.push(this);
  }
  disconnect(): void {
    for (const o of this.outputs) if (o instanceof FakeNode) o.inputs = o.inputs.filter((n) => n !== this);
    this.outputs = [];
  }
  start(when = 0, offset = 0): void {
    if (this.started !== null) throw new Error('start() called twice');
    this.started = when; this.offset = offset;
  }
  stop(when = 0): void {
    if (this.started === null) throw new Error('stop() before start()');
    this.stopped = this.stopped === null ? when : Math.min(this.stopped, when);
  }
  /** True when a path of connections leads from this node to `target`. */
  reaches(target: FakeNode, seen = new Set<FakeNode>()): boolean {
    if (this === target) return true;
    if (seen.has(this)) return false;
    seen.add(this);
    return this.outputs.some((o) => o instanceof FakeNode && o.reaches(target, seen));
  }
}

export class FakeBuffer {
  private data: Float32Array[];
  constructor(readonly numberOfChannels: number, readonly length: number, readonly sampleRate: number) {
    this.data = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  getChannelData(c: number): Float32Array { return this.data[c]; }
}

export class FakeListener {
  positionX = new FakeParam(0); positionY = new FakeParam(0); positionZ = new FakeParam(0);
  forwardX = new FakeParam(0); forwardY = new FakeParam(0); forwardZ = new FakeParam(-1);
  upX = new FakeParam(0); upY = new FakeParam(1); upZ = new FakeParam(0);
}

export class FakeContext {
  currentTime = 0;
  sampleRate = 8000; // small: the engine generates seconds of noise per context
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  destination = new FakeNode(this, 'destination');
  listener = new FakeListener();
  nodes: FakeNode[] = [];
  calls: string[] = [];
  private make(kind: string): FakeNode { const n = new FakeNode(this, kind); this.nodes.push(n); return n; }
  createGain(): FakeNode { return this.make('gain'); }
  createOscillator(): FakeNode { const n = this.make('osc'); n.type = 'sine'; return n; }
  createBufferSource(): FakeNode { return this.make('buffer'); }
  createBiquadFilter(): FakeNode { const n = this.make('filter'); n.frequency.value = 350; return n; }
  createDynamicsCompressor(): FakeNode { return this.make('compressor'); }
  createWaveShaper(): FakeNode { return this.make('shaper'); }
  createConvolver(): FakeNode { return this.make('convolver'); }
  createPanner(): FakeNode { return this.make('panner'); }
  createBuffer(channels: number, length: number, sampleRate: number): FakeBuffer { return new FakeBuffer(channels, length, sampleRate); }
  resume(): Promise<void> { this.calls.push('resume'); this.state = 'running'; return Promise.resolve(); }
  suspend(): Promise<void> { this.calls.push('suspend'); this.state = 'suspended'; return Promise.resolve(); }
  close(): Promise<void> { this.calls.push('close'); this.state = 'closed'; return Promise.resolve(); }
  ofKind(kind: string): FakeNode[] { return this.nodes.filter((n) => n.kind === kind); }
}

export class MemoryStore {
  data = new Map<string, string>();
  writes = 0;
  getItem(k: string): string | null { return this.data.get(k) ?? null; }
  setItem(k: string, v: string): void { this.writes++; this.data.set(k, v); }
}

/** Cast helper: the engine is typed against the DOM's BaseAudioContext. */
export const asCtx = (c: FakeContext): BaseAudioContext => c as unknown as BaseAudioContext;
