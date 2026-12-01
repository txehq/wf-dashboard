import { ChevronDown, ChevronRight } from 'lucide-react';
import { Fragment } from 'react';
import type {
  PrDetailCommit,
  PrDetailJobTimes,
  PrDetailView,
  TeamPrCommitJobs,
} from '@/lib/team-api';
import { dateTimeSeconds, shortDate } from '@/lib/team-days';
import { duration, preciseDuration } from '@/lib/team-durations';
import { outcomesText, outcomeWord, runTone, toneColor } from '@/lib/team-pr-runs';
import { clockSeconds } from '@/lib/time-axis';
import { cn } from '@/lib/utils';

// One PR's commits (Contracts 37.8), pushed first to last: each with its runs and their CI; an expanded commit lists
// its runs, an expanded run its jobs. Slow CI (25m+) colors as in the PR list

export interface CommitJobsState {
  data: TeamPrCommitJobs | undefined;
  error: Error | null;
}

const cell = 'px-3 py-1.5 whitespace-nowrap';
const num = `${cell} text-right tabular-nums`;

function Outcome({ status, conclusion }: { status: string; conclusion: string | null }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        className="size-2 shrink-0 rounded-full"
        style={{ background: toneColor[runTone(status, conclusion)] }}
      />
      {outcomeWord(conclusion, status)}
    </span>
  );
}

function Toggle({ open, label }: { open: boolean; label: string }) {
  const Icon = open ? ChevronDown : ChevronRight;
  return <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-label={label} />;
}

const ms = (value: number | null) => (value === null ? '—' : preciseDuration(value));

// Run sits next to the name, so how long each job really ran reads at a glance (37.8)
const jobHeads = [
  { label: 'Job', left: true },
  { label: 'Run', title: 'From the job’s start to its end' },
  { label: 'Result', left: true },
  {
    label: 'Blocked',
    title:
      'From its attempt’s start to the job’s creation: waiting for the jobs it needs or a concurrency group',
  },
  {
    label: 'Queued',
    title: 'From the job’s creation to its start: waiting for a runner with its labels',
  },
  { label: 'Created' },
  { label: 'Started' },
  { label: 'Ended' },
  { label: 'Runner', left: true },
];

// A blocked or queued time of 0 leaves its cell empty
const wait = (value: number | null) => (value === 0 ? '' : ms(value));

function JobsTable({
  runId,
  jobs,
  marked,
  timeZone,
}: {
  runId: number;
  jobs: TeamPrCommitJobs['runs'][number];
  marked: number | null;
  timeZone: string;
}) {
  const attempts = jobs.attempts > 1;
  const time = (value: number | null) => (value === null ? '—' : dateTimeSeconds(value, timeZone));
  // A time on the day of its job's creation without the date
  const sameDay = (value: number | null, created: number) =>
    value !== null && shortDate(value, timeZone) === shortDate(created, timeZone)
      ? clockSeconds(value, timeZone)
      : time(value);
  return (
    <table className="w-full text-xs" data-testid={`jobs-${String(runId)}`}>
      <thead>
        <tr className="text-muted-foreground">
          {jobHeads.map((h) => (
            <th
              key={h.label}
              scope="col"
              className={cn('px-3 py-1 font-medium', h.left === true ? 'text-left' : 'text-right')}
              title={h.title}
            >
              {h.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {jobs.jobs.map((j) => (
          <tr
            key={j.id}
            id={`job-${String(j.id)}`}
            className={cn('border-t', marked === j.id && 'bg-muted font-medium')}
          >
            <td className="w-full max-w-0 px-3 py-1">
              <span className="flex min-w-0 items-center gap-2" title={j.name}>
                <span className="truncate">{j.name}</span>
                {attempts && (
                  <span className="shrink-0 text-muted-foreground">attempt {j.attempt}</span>
                )}
                {j.slowest && (
                  <span
                    className="shrink-0 rounded bg-(--slow-ci-cell) px-1.5 font-medium"
                    title="The longest run of this run’s jobs"
                  >
                    slowest
                  </span>
                )}
              </span>
            </td>
            <td className="px-3 py-1 text-right font-semibold whitespace-nowrap tabular-nums">
              {ms(j.runTime)}
            </td>
            <td className="px-3 py-1 whitespace-nowrap">
              <Outcome status={j.status} conclusion={j.conclusion} />
            </td>
            <td
              className="px-3 py-1 text-right whitespace-nowrap tabular-nums"
              title={
                j.attemptStartedAt === null ? 'Its re-run attempt’s start is not read' : undefined
              }
            >
              {wait(j.blocked)}
            </td>
            <td className="px-3 py-1 text-right whitespace-nowrap tabular-nums">
              {wait(j.queued)}
            </td>
            <td className="px-3 py-1 text-right whitespace-nowrap tabular-nums">
              {time(j.createdAt)}
            </td>
            <td
              className="px-3 py-1 text-right whitespace-nowrap tabular-nums"
              title={time(j.startedAt)}
            >
              {sameDay(j.startedAt, j.createdAt)}
            </td>
            <td
              className="px-3 py-1 text-right whitespace-nowrap tabular-nums"
              title={time(j.completedAt)}
            >
              {sameDay(j.completedAt, j.createdAt)}
            </td>
            <td className="px-3 py-1 whitespace-nowrap" title={j.runner ?? undefined}>
              {j.labels.join(', ') || '—'}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// "1h 12m 58s · 7s · 32s": a job's blocked, queued and run
const partsText = (t: PrDetailJobTimes | null) =>
  t === null ? '—' : [t.blocked, t.queued, t.runTime].map(ms).join(' · ');

const runHeads = [
  { label: 'Workflow' },
  { label: 'Result' },
  { label: 'Attempt', title: 'Re-runs keep the run and count up its attempt' },
  { label: 'Created' },
  { label: 'Ended' },
  { label: 'Duration', title: 'From the run’s creation to its end. 25m+ is slow CI' },
  { label: 'Jobs', title: 'Jobs of the latest attempt' },
  {
    label: 'Last job',
    title: 'Blocked · queued · run of the job that ended last, which the run’s end waits on',
  },
  { label: 'Longest queue', title: 'The job that waited longest for a runner' },
];

function RunsTable({
  commit,
  jobs,
  openRuns,
  onToggleRun,
  marked,
  timeZone,
}: {
  commit: PrDetailCommit;
  jobs: CommitJobsState | undefined;
  openRuns: Set<number>;
  onToggleRun: (id: number) => void;
  marked: number | null;
  timeZone: string;
}) {
  const time = (value: number | null, none: string) =>
    value === null ? none : dateTimeSeconds(value, timeZone);
  const read = new Map((jobs?.data?.runs ?? []).map((r) => [r.runId, r]));
  return (
    <div className="flex flex-col gap-2 py-2 pr-2 pl-8">
      {jobs?.error != null && <p className="text-xs text-destructive">{jobs.error.message}</p>}
      {jobs?.data?.error != null && (
        <p className="text-xs whitespace-pre-wrap text-destructive">{jobs.data.error}</p>
      )}
      {jobs?.data === undefined && jobs?.error == null && (
        <p className="text-xs text-muted-foreground">Reading the jobs…</p>
      )}
      <table className="w-full text-xs" data-testid={`runs-${commit.sha}`}>
        <thead>
          <tr className="text-muted-foreground">
            {runHeads.map((h, i) => (
              <th
                key={h.label}
                scope="col"
                title={h.title}
                className={cn('px-3 py-1 font-medium', i < 2 ? 'text-left' : 'text-right')}
              >
                {h.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {commit.runs.map((r) => {
            const open = openRuns.has(r.id);
            const runJobs = read.get(r.id);
            const slowestJob = runJobs?.jobs.find((j) => j.slowest);
            return (
              <Fragment key={r.id}>
                <tr
                  id={`run-${String(r.id)}`}
                  className="cursor-pointer border-t align-top hover:bg-muted/50"
                  onClick={() => {
                    onToggleRun(r.id);
                  }}
                >
                  <td className="w-full max-w-0 px-3 py-1">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <Toggle open={open} label={open ? 'Hide jobs' : 'Show jobs'} />
                      <a
                        href={r.url}
                        target="_blank"
                        rel="noreferrer"
                        className="truncate hover:underline"
                        onClick={(e) => {
                          e.stopPropagation();
                        }}
                      >
                        {r.workflow}
                      </a>
                      {r.event !== 'pull_request' && (
                        <span className="shrink-0 text-muted-foreground">{r.event}</span>
                      )}
                    </span>
                  </td>
                  <td className="px-3 py-1 whitespace-nowrap">
                    <span className="inline-flex items-center gap-2">
                      <Outcome status={r.status} conclusion={r.conclusion} />
                      {r.afterMerge && (
                        <span className="text-muted-foreground" title="Not part of CI">
                          after the merge
                        </span>
                      )}
                    </span>
                  </td>
                  <td className="px-3 py-1 text-right tabular-nums">{r.attempts ?? '—'}</td>
                  <td className="px-3 py-1 text-right whitespace-nowrap tabular-nums">
                    {time(r.createdAt, '—')}
                  </td>
                  <td
                    className="px-3 py-1 text-right whitespace-nowrap tabular-nums"
                    title={time(r.endedAt, 'Still running')}
                  >
                    {r.endedAt !== null &&
                    shortDate(r.endedAt, timeZone) === shortDate(r.createdAt, timeZone)
                      ? clockSeconds(r.endedAt, timeZone)
                      : time(r.endedAt, 'running')}
                  </td>
                  <td
                    className="px-3 py-1 text-right whitespace-nowrap tabular-nums"
                    title={r.slow ? 'Slow CI (25m+)' : undefined}
                  >
                    <span
                      className={cn(r.slow && '-mx-1 rounded bg-(--slow-ci-cell) px-1 font-medium')}
                    >
                      {ms(r.duration)}
                    </span>
                    {/* A second line as wide as the cell that overflows to the left under Ended and Created, so the
                        note widens no column and Workflow keeps its width */}
                    {slowestJob?.runTime != null && (
                      <span className="flex w-0 min-w-full justify-end text-muted-foreground">
                        <span title={slowestJob.name}>
                          slowest job ran {ms(slowestJob.runTime)}
                        </span>
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-1 text-right tabular-nums">{r.jobs}</td>
                  <td
                    className="px-3 py-1 text-right whitespace-nowrap tabular-nums"
                    title={
                      r.lastJob === null
                        ? undefined
                        : `${r.lastJob.name}: blocked ${ms(r.lastJob.blocked)}, queued ${ms(r.lastJob.queued)}, run ${ms(r.lastJob.runTime)}`
                    }
                  >
                    {partsText(r.lastJob)}
                  </td>
                  <td className="max-w-40 px-3 py-1 text-right whitespace-nowrap">
                    {r.longestQueue === null ? (
                      '—'
                    ) : (
                      <span
                        className="flex min-w-0 items-center justify-end gap-1.5"
                        title={r.longestQueue.name}
                      >
                        <span className="tabular-nums">{ms(r.longestQueue.queued)}</span>
                        <span className="truncate text-muted-foreground">
                          {r.longestQueue.name}
                        </span>
                      </span>
                    )}
                  </td>
                </tr>
                {open && (
                  <tr>
                    <td colSpan={runHeads.length} className="bg-muted/30 pl-6">
                      {runJobs === undefined ? (
                        <p className="px-3 py-1 text-muted-foreground">
                          {jobs?.data === undefined
                            ? 'Reading the jobs…'
                            : 'Its jobs could not be read.'}
                        </p>
                      ) : (
                        <JobsTable
                          runId={r.id}
                          jobs={runJobs}
                          marked={marked}
                          timeZone={timeZone}
                        />
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function PrCommits({
  detail,
  expanded,
  onToggle,
  openRuns,
  onToggleRun,
  marked,
  jobs,
  timeZone,
}: {
  detail: PrDetailView;
  expanded: Set<string>;
  onToggle: (sha: string) => void;
  openRuns: Set<number>;
  onToggleRun: (id: number) => void;
  // The job picked in the Gantt
  marked: number | null;
  jobs: Map<string, CommitJobsState>;
  timeZone: string;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm" data-testid="pr-commits">
        <thead>
          <tr className="border-b bg-muted/40 text-xs text-muted-foreground">
            <th scope="col" className={cn(cell, 'text-left font-medium')}>
              Commit
            </th>
            <th
              scope="col"
              className={cn(cell, 'text-right font-medium')}
              title="When it reached GitHub: the force push that brought it, else its first run’s creation. A commit pushed below a later one shares that one’s push"
            >
              Pushed
            </th>
            <th scope="col" className={cn(cell, 'text-right font-medium')}>
              Runs
            </th>
            <th scope="col" className={cn(cell, 'text-left font-medium')}>
              Outcome
            </th>
            <th
              scope="col"
              className={cn(cell, 'text-right font-medium')}
              title="From the first run’s creation to the last run’s end, runs created after the merge left out (as the PR list’s CI)"
            >
              CI
            </th>
          </tr>
        </thead>
        <tbody>
          {detail.commits.map((c) => {
            const open = expanded.has(c.sha);
            return (
              <Fragment key={c.sha}>
                <tr
                  id={`commit-${c.sha}`}
                  className={cn(
                    'cursor-pointer border-b last:border-0',
                    c.slowCi ? 'bg-(--slow-ci-row)' : 'hover:bg-muted/50',
                  )}
                  onClick={() => {
                    onToggle(c.sha);
                  }}
                >
                  <td className="w-full max-w-0 px-3 py-1.5">
                    <span className="flex min-w-0 items-center gap-2" title={c.message}>
                      <Toggle open={open} label={open ? 'Hide runs' : 'Show runs'} />
                      <a
                        href={`https://github.com/${detail.repo}/commit/${c.sha}`}
                        target="_blank"
                        rel="noreferrer"
                        className="shrink-0 font-mono text-xs text-muted-foreground hover:underline"
                        onClick={(e) => {
                          e.stopPropagation();
                        }}
                      >
                        {c.sha.slice(0, 7)}
                      </a>
                      <span
                        className={cn(
                          'truncate',
                          c.forcePushedAt !== null && 'text-muted-foreground',
                        )}
                      >
                        {c.message}
                      </span>
                      {c.head && (
                        <span
                          className="shrink-0 rounded border px-1.5 text-xs text-muted-foreground"
                          title="The last head before the merge: its CI is the PR’s"
                        >
                          head
                        </span>
                      )}
                      {c.forcePushedAt !== null && (
                        <span
                          className="shrink-0 rounded border px-1.5 text-xs text-muted-foreground"
                          title={`Replaced by a force push ${dateTimeSeconds(c.forcePushedAt, timeZone)}`}
                        >
                          force-pushed away
                        </span>
                      )}
                    </span>
                  </td>
                  <td
                    className={num}
                    title={
                      c.pushedWith === null ? undefined : `Pushed with ${c.pushedWith.slice(0, 7)}`
                    }
                  >
                    {c.pushedAt === null ? '—' : dateTimeSeconds(c.pushedAt, timeZone)}
                  </td>
                  <td className={num}>{c.runs.length}</td>
                  <td className={cell}>{c.runs.length === 0 ? '—' : outcomesText(c.outcomes)}</td>
                  <td
                    className={cn(num, c.slowCi && 'bg-(--slow-ci-cell) font-medium')}
                    title={c.slowCi ? 'Slow CI (25m+)' : undefined}
                  >
                    {c.ci === null ? (c.ciRunning ? 'running' : '—') : duration(c.ci)}
                  </td>
                </tr>
                {open && (
                  <tr className="border-b last:border-0">
                    <td colSpan={5} className="bg-muted/20">
                      {c.runs.length === 0 ? (
                        <p className="py-2 pl-8 text-xs text-muted-foreground">
                          No workflow run on this commit
                          {c.pushedWith === null
                            ? '.'
                            : `: it was pushed with ${c.pushedWith.slice(0, 7)}.`}
                        </p>
                      ) : (
                        <RunsTable
                          commit={c}
                          jobs={jobs.get(c.sha)}
                          openRuns={openRuns}
                          onToggleRun={onToggleRun}
                          marked={marked}
                          timeZone={timeZone}
                        />
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
