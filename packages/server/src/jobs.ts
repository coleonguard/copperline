import { randomUUID } from 'node:crypto';

export interface Job<T = unknown> { id: string; what: string; state: 'running' | 'done' | 'failed'; started_ms: number; ended_ms?: number; result?: T; error?: string }

/** Long runs (checks, previews) that an agent can start without waiting, then follow with get_job. */
export class Jobs {
  private readonly jobs = new Map<string, Job>();

  constructor(private readonly onEnd: (job: Job) => void = () => {}, private readonly clock: () => number = Date.now) {}

  start<T>(what: string, run: () => Promise<T>): Job<T> {
    const job: Job<T> = { id: `j${randomUUID().slice(0, 6)}`, what, state: 'running', started_ms: this.clock() };
    this.jobs.set(job.id, job);
    // Keep the last 50.
    if (this.jobs.size > 50) this.jobs.delete(this.jobs.keys().next().value!);
    void run().then(
      (result) => { Object.assign(job, { state: 'done', result, ended_ms: this.clock() }); this.onEnd(job); },
      (e: unknown) => { Object.assign(job, { state: 'failed', error: e instanceof Error ? e.message : String(e), ended_ms: this.clock() }); this.onEnd(job); },
    );
    return job;
  }

  get(id: string): Job | undefined { return this.jobs.get(id); }
}
