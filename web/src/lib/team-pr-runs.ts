import type { PrDetailRun, PrDetailRunJobs } from '@/lib/team-api';

// The runs of one PR's detail (Contracts 37.8): how a run's outcome reads and colors, and its times once its commit's
// jobs are read

export type RunTone = 'passed' | 'failed' | 'other' | 'running';

const FAILED = new Set(['failure', 'timed_out', 'startup_failure', 'action_required']);

// From a run's check suite (uppercase) or a job's REST status (lowercase)
export function runTone(status: string, conclusion: string | null): RunTone {
  if (status.toLowerCase() !== 'completed') return 'running';
  const c = (conclusion ?? '').toLowerCase();
  if (c === 'success') return 'passed';
  return FAILED.has(c) ? 'failed' : 'other';
}

// Fills of the timeline bars and the dots beside an outcome
export const toneColor: Record<RunTone, string> = {
  passed: 'var(--series-1)',
  running: 'var(--series-1)',
  failed: 'var(--destructive)',
  other: 'var(--viz-axis)',
};

const words: Record<string, string> = {
  success: 'passed',
  failure: 'failed',
  cancelled: 'cancelled',
  skipped: 'skipped',
  running: 'running',
  timed_out: 'timed out',
  startup_failure: 'failed to start',
  action_required: 'needs action',
};

export const outcomeWord = (conclusion: string | null, status: string) =>
  status.toLowerCase() !== 'completed'
    ? 'running'
    : (words[(conclusion ?? 'none').toLowerCase()] ?? (conclusion ?? 'none').toLowerCase());

// "11 passed · 1 skipped", the most first
export const outcomesText = (outcomes: Record<string, number>) =>
  Object.entries(outcomes)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([k, n]) => `${String(n)} ${words[k] ?? k}`)
    .join(' · ');

// A commit's CI as one tone: any failure fails it, else any run going, else any pass
export function commitTone(outcomes: Record<string, number>): RunTone {
  const tones = Object.keys(outcomes).map((k) =>
    k === 'running' ? 'running' : runTone('completed', k),
  );
  if (tones.includes('failed')) return 'failed';
  if (tones.includes('running')) return 'running';
  return tones.includes('passed') ? 'passed' : 'other';
}

// A run with what its jobs give, from this page's read of them when there is one, else from the saved detail
export function withJobs(run: PrDetailRun, jobs: PrDetailRunJobs | undefined): PrDetailRun {
  if (jobs === undefined) return run;
  return {
    ...run,
    attempts: jobs.attempts,
    lastJob: jobs.lastJob,
    longestQueue: jobs.longestQueue,
  };
}
