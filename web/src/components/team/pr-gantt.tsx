import { ChevronDown, ChevronRight } from 'lucide-react';
import { Fragment, useId } from 'react';
import type { PrDetailCommit, PrDetailJob, PrDetailRun, PrDetailRunJobs } from '@/lib/team-api';
import { preciseDuration } from '@/lib/team-durations';
import { outcomeWord, runTone, toneColor } from '@/lib/team-pr-runs';
import { type Marker, spanText, useChartHover, useTimeAxis } from '@/lib/time-axis';
import { cn } from '@/lib/utils';
import type { CommitJobsState } from './pr-commits';
import { AxisRow, ChartRow, ChartTooltip, Hatch, Legend, MarkerLabels } from './time-chart';

// The CI Gantt of the selected commit (Contracts 37.8): time from its first run's creation to its last run's end, the
// merge marked. Each workflow run is a group whose title row carries its bar from creation to end; an expanded group
// has a row per job in three parts: blocked (its attempt's start to its creation) light gray hatched, queued (to its
// start) light, run (to its end) solid. Slow runs (25m+) start expanded. Rows grow the chart; they never squeeze

const ROW = 26;
const BAR = 16;
const HEAD = 30;

type Hovered =
  { kind: 'run'; run: PrDetailRun } | { kind: 'job'; run: PrDetailRun; job: PrDetailJob };

export function PrGantt({
  commit,
  jobs,
  mergedAt,
  timeZone,
  now,
  expanded,
  onToggle,
  marked,
  onPickJob,
}: {
  commit: PrDetailCommit;
  jobs: CommitJobsState | undefined;
  mergedAt: number | null;
  timeZone: string;
  now: number;
  // Runs expanded or collapsed by hand; the rest follow slow
  expanded: Map<number, boolean>;
  onToggle: (runId: number, open: boolean) => void;
  marked: number | null;
  onPickJob: (runId: number, jobId: number) => void;
}) {
  const id = useId().replace(/:/g, '');
  const blockedHatch = `blocked-${id}`;
  const afterHatch = `gantt-after-${id}`;
  const read = new Map<number, PrDetailRunJobs>((jobs?.data?.runs ?? []).map((r) => [r.runId, r]));
  const runs = commit.runs;
  const ends = [
    ...runs.map((r) => r.endedAt ?? now),
    ...[...read.values()].flatMap((r) => r.jobs.map((j) => j.completedAt ?? now)),
  ];
  const start = Math.min(...runs.map((r) => r.createdAt));
  const end = Math.max(start, ...ends);
  const [measure, axis] = useTimeAxis(start, end, timeZone);
  const { x } = axis;
  const markers: Marker[] =
    mergedAt !== null && mergedAt >= start && mergedAt <= end
      ? [{ key: 'merged', label: 'Merged', at: mergedAt, kind: 'merged' }]
      : [];
  const { box, hover, show, hide } = useChartHover<Hovered>();
  const xm = mergedAt === null ? null : x(mergedAt);

  // A bar from..to at y, at least 2px wide
  const bar = (key: string, from: number, to: number, y: number, fill: string, opacity = 1) => {
    const x0 = x(from);
    const x1 = Math.max(x(to), x0 + 2);
    return (
      <rect
        key={key}
        x={x0}
        y={y}
        width={x1 - x0}
        height={BAR}
        rx={2}
        fill={fill}
        fillOpacity={opacity}
      />
    );
  };

  return (
    <div ref={box} className="relative flex flex-col" data-testid="pr-gantt" onMouseLeave={hide}>
      <Hatch id={blockedHatch} stripe="var(--viz-axis)" />
      <Hatch id={afterHatch} stripe="var(--viz-surface)" />
      <MarkerLabels axis={axis} markers={markers} measure={measure} />
      {jobs?.error != null && <p className="py-1 text-xs text-destructive">{jobs.error.message}</p>}
      {jobs?.data?.error != null && (
        <p className="py-1 text-xs whitespace-pre-wrap text-destructive">{jobs.data.error}</p>
      )}
      {runs.map((r) => {
        const open = expanded.get(r.id) ?? r.slow;
        const runJobs = read.get(r.id);
        const color = toneColor[runTone(r.status, r.conclusion)];
        const x0 = x(r.createdAt);
        const x1 = Math.max(x(r.endedAt ?? now), x0 + 2);
        const Icon = open ? ChevronDown : ChevronRight;
        return (
          <Fragment key={r.id}>
            <ChartRow
              axis={axis}
              markers={markers}
              height={HEAD}
              className="border-t"
              label={
                <button
                  type="button"
                  aria-expanded={open}
                  className="flex w-full items-center gap-1.5 overflow-hidden px-2 text-left text-xs hover:bg-muted/50"
                  onClick={() => {
                    onToggle(r.id, !open);
                  }}
                >
                  <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate font-medium" title={r.workflow}>
                    {r.workflow}
                  </span>
                  <span className="ml-auto shrink-0 text-muted-foreground">
                    {outcomeWord(r.conclusion, r.status)} ·{' '}
                    <span
                      className={cn(
                        'tabular-nums',
                        r.slow && 'rounded bg-(--slow-ci-cell) px-1 text-foreground',
                      )}
                    >
                      {r.duration === null ? 'running' : preciseDuration(r.duration)}
                    </span>{' '}
                    · {r.jobs} {r.jobs === 1 ? 'job' : 'jobs'}
                  </span>
                </button>
              }
            >
              <g
                className="cursor-pointer"
                onMouseMove={show({ kind: 'run', run: r })}
                onClick={() => {
                  onToggle(r.id, !open);
                }}
              >
                {open ? (
                  // Expanded: the run's span as a bracket over its jobs
                  <g stroke={color} strokeWidth={2}>
                    <line x1={x0} x2={x1} y1={HEAD - 6} y2={HEAD - 6} />
                    <line x1={x0} x2={x0} y1={HEAD - 11} y2={HEAD - 4} />
                    <line x1={x1} x2={x1} y1={HEAD - 11} y2={HEAD - 4} />
                  </g>
                ) : (
                  <>
                    {bar('run', r.createdAt, r.endedAt ?? now, (HEAD - BAR) / 2, color)}
                    {xm !== null && x1 > xm && (
                      <rect
                        x={Math.max(x0, xm)}
                        y={(HEAD - BAR) / 2}
                        width={x1 - Math.max(x0, xm)}
                        height={BAR}
                        fill={`url(#${afterHatch})`}
                      />
                    )}
                  </>
                )}
                <rect x={x0} y={0} width={Math.max(x1 - x0, 8)} height={HEAD} fill="transparent" />
              </g>
            </ChartRow>
            {open && runJobs === undefined && (
              <p className="border-t py-1.5 pl-8 text-xs text-muted-foreground">
                {jobs?.data === undefined ? 'Reading the jobs…' : 'Its jobs could not be read.'}
              </p>
            )}
            {open &&
              runJobs?.jobs.map((j) => {
                const jc = toneColor[runTone(j.status, j.conclusion)];
                const y = (ROW - BAR) / 2;
                const ended = j.completedAt ?? now;
                return (
                  <ChartRow
                    key={j.id}
                    axis={axis}
                    markers={markers}
                    height={ROW}
                    className={cn(marked === j.id && 'bg-muted')}
                    label={
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 overflow-hidden pr-2 pl-8 text-left text-xs hover:bg-muted/50"
                        title={j.name}
                        onClick={() => {
                          onPickJob(r.id, j.id);
                        }}
                      >
                        <span className="truncate">{j.name}</span>
                        {runJobs.attempts > 1 && (
                          <span className="shrink-0 text-muted-foreground">
                            attempt {j.attempt}
                          </span>
                        )}
                        {j.runTime !== null && (
                          <span
                            className={cn(
                              'ml-auto shrink-0 tabular-nums',
                              j.slowest ? 'font-medium' : 'text-muted-foreground',
                            )}
                            title="From the job’s start to its end"
                          >
                            {preciseDuration(j.runTime)}
                          </span>
                        )}
                      </button>
                    }
                  >
                    <g
                      className="cursor-pointer"
                      onMouseMove={show({ kind: 'job', run: r, job: j })}
                      onClick={() => {
                        onPickJob(r.id, j.id);
                      }}
                    >
                      {j.attemptStartedAt !== null &&
                        j.createdAt > j.attemptStartedAt &&
                        bar('blocked', j.attemptStartedAt, j.createdAt, y, `url(#${blockedHatch})`)}
                      {bar('queued', j.createdAt, j.startedAt ?? ended, y, jc, 0.35)}
                      {j.startedAt !== null && bar('run', j.startedAt, ended, y, jc)}
                      <rect
                        x={x(j.attemptStartedAt ?? j.createdAt)}
                        y={0}
                        width={Math.max(x(ended) - x(j.attemptStartedAt ?? j.createdAt), 8)}
                        height={ROW}
                        fill="transparent"
                      />
                    </g>
                  </ChartRow>
                );
              })}
          </Fragment>
        );
      })}
      <AxisRow axis={axis} />
      {hover !== null && (
        <GanttTooltip
          hovered={hover.item}
          at={hover}
          mergedAt={mergedAt}
          timeZone={timeZone}
          now={now}
        />
      )}
    </div>
  );
}

function GanttTooltip({
  hovered,
  at,
  mergedAt,
  timeZone,
  now,
}: {
  hovered: Hovered;
  at: { left: number; top: number };
  mergedAt: number | null;
  timeZone: string;
  now: number;
}) {
  const { run } = hovered;
  if (hovered.kind === 'run') {
    return (
      <ChartTooltip
        at={at}
        title={
          <>
            <span
              className="size-2.5 shrink-0 rounded-sm"
              style={{ background: toneColor[runTone(run.status, run.conclusion)] }}
            />
            <span className="truncate">{run.workflow}</span>
            <span className="ml-auto font-normal text-muted-foreground">
              {outcomeWord(run.conclusion, run.status)}
            </span>
          </>
        }
        rows={[
          ['Created to end', spanText(run.createdAt, run.endedAt ?? now, timeZone)],
          ['Attempts', run.attempts === null ? '—' : String(run.attempts)],
          ['Jobs', String(run.jobs)],
        ]}
        notes={[
          ...(run.afterMerge
            ? ['Created after the merge: not part of CI']
            : mergedAt !== null && run.endedAt !== null && run.endedAt > mergedAt
              ? ['Ended after the merge']
              : []),
          ...(run.slow ? ['Slow CI (25m+)'] : []),
          'Click to show or hide its jobs.',
        ]}
      />
    );
  }
  const { job } = hovered;
  return (
    <ChartTooltip
      at={at}
      title={
        <>
          <span
            className="size-2.5 shrink-0 rounded-sm"
            style={{ background: toneColor[runTone(job.status, job.conclusion)] }}
          />
          <span className="truncate">{job.name}</span>
          <span className="ml-auto font-normal text-muted-foreground">
            {outcomeWord(job.conclusion, job.status)}
          </span>
        </>
      }
      rows={[
        ['Blocked', spanText(job.attemptStartedAt, job.createdAt, timeZone)],
        ['Queued', spanText(job.createdAt, job.startedAt, timeZone)],
        [
          'Run',
          job.startedAt === null
            ? '—'
            : job.completedAt === null
              ? `${spanText(job.startedAt, now, timeZone)} so far`
              : spanText(job.startedAt, job.completedAt, timeZone),
        ],
      ]}
      notes={[
        ...(job.labels.length === 0 ? [] : [`Runner: ${job.labels.join(', ')}`]),
        ...(job.attempt > 1 ? [`Attempt ${String(job.attempt)}, blocked from its start`] : []),
        'Click to show it in the list below.',
      ]}
    />
  );
}

// What the Gantt's parts mean
export function GanttLegend() {
  return (
    <Legend
      items={[
        {
          key: 'blocked',
          label: 'Blocked',
          style: {
            background:
              'repeating-linear-gradient(45deg, var(--viz-axis) 0 1.5px, transparent 1.5px 4px)',
          },
        },
        {
          key: 'queued',
          label: 'Queued',
          style: { background: toneColor.passed, opacity: 0.35 },
        },
        { key: 'run', label: 'Run', style: { background: toneColor.passed } },
        { key: 'failed', label: 'Failed', style: { background: toneColor.failed } },
        { key: 'other', label: 'Cancelled or skipped', style: { background: toneColor.other } },
      ]}
    />
  );
}
