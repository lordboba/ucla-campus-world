// Per-frame time-budgeted job scheduler. Pure (no timers, no DOM): the caller pumps it once per frame.
//
// Each job carries a cost ESTIMATE in milliseconds. pump(budgetMs) runs jobs in priority order while the sum of
// the estimates of the jobs run in this pump stays within the budget. A job whose estimate alone is larger than
// the budget can never fit in one frame; it is paid for in instalments: the scheduler banks the unused budget of
// consecutive pumps ("credit") and runs the job only once credit >= estimate, so the AVERAGE spend per pump never
// exceeds the budget even then. Credit is only banked while such an oversized job is at the head of the queue and
// is dropped as soon as it has run, so idle frames do not allow a later burst.

export interface BudgetJob {
  /** Lower runs first. May be changed at any time through `setPriority`. */
  priority: number;
  /** Estimated cost, milliseconds (> 0). */
  cost: number;
  run(): void;
}

export interface PumpResult { ran: number; spent: number; }

interface Entry extends BudgetJob { id: number; seq: number; cancelled: boolean; }

export class BudgetScheduler {
  private entries: Entry[] = [];
  private dirty = false;
  private nextId = 1;
  private credit = 0;
  /** Totals since construction (estimates, not measurements). */
  readonly totals = { pumps: 0, ran: 0, spent: 0, maxSpentInPump: 0 };
  private readonly result: PumpResult = { ran: 0, spent: 0 };

  get length(): number { return this.entries.length; }

  /** Queue a job; returns a handle for `cancel` / `setPriority`. */
  add(job: BudgetJob): number {
    const cost = Number.isFinite(job.cost) && job.cost > 0 ? job.cost : 0.01;
    const id = this.nextId++;
    this.entries.push({ id, seq: id, cancelled: false, priority: Number.isFinite(job.priority) ? job.priority : Infinity, cost, run: job.run });
    this.dirty = true;
    return id;
  }

  cancel(id: number): boolean {
    const i = this.entries.findIndex((e) => e.id === id);
    if (i < 0) return false;
    this.entries.splice(i, 1);
    return true;
  }

  setPriority(id: number, priority: number): void {
    const e = this.entries.find((x) => x.id === id);
    if (e && e.priority !== priority) { e.priority = priority; this.dirty = true; }
  }

  clear(): void { this.entries.length = 0; this.credit = 0; }

  /**
   * Run queued jobs within `budgetMs`. The returned object is reused between calls.
   * Guarantee: result.spent <= budgetMs, unless a single oversized job ran, in which case
   * result.spent == that job's cost <= the budget banked over the preceding pumps + this one.
   */
  pump(budgetMs: number): PumpResult {
    const res = this.result;
    res.ran = 0; res.spent = 0;
    this.totals.pumps++;
    if (!(budgetMs > 0)) return res;
    while (this.entries.length) {
      if (this.dirty) {
        // best candidate LAST so that pop() is O(1); re-sorted when a running job queued more work
        this.entries.sort((a, b) => (a.priority !== b.priority ? b.priority - a.priority : b.seq - a.seq));
        this.dirty = false;
      }
      const head = this.entries[this.entries.length - 1];
      if (head.cost > budgetMs) {
        // oversized: needs banked credit; never shares its pump with other jobs
        if (res.ran > 0) break;
        this.credit += budgetMs;
        if (this.credit + 1e-9 < head.cost) break;
        this.entries.pop();
        this.credit = 0;
        res.ran = 1; res.spent = head.cost;
        head.run();
        break;
      }
      if (res.spent + head.cost > budgetMs + 1e-9) break;
      this.entries.pop();
      this.credit = 0;
      res.ran++; res.spent += head.cost;
      head.run();
    }
    this.totals.ran += res.ran; this.totals.spent += res.spent;
    if (res.spent > this.totals.maxSpentInPump) this.totals.maxSpentInPump = res.spent;
    return res;
  }
}
