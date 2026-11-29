import { useId } from 'react';
import type { PrDetailCommit, PrDetailView } from '@/lib/team-api';
import { dateTimeSeconds } from '@/lib/team-days';
import { duration } from '@/lib/team-durations';
import { commitTone, outcomesText, toneColor } from '@/lib/team-pr-runs';
import { clock, type Marker, spanText, useChartHover, useTimeAxis } from '@/lib/time-axis';
import { cn } from '@/lib/utils';
import { AxisRow, ChartRow, ChartTooltip, Hatch, Legend, MarkerLabels } from './time-chart';

// One PR's timeline (Contracts 37.8), the overview that picks a commit: time runs left to right from the PR's creation
// to its last run's end; the markers are its creation, each ready for review and conversion to draft, and the merge.
// Each commit is a row with one bar, its CI from the first run's creation to the last run's end, colored by its runs'
// outcomes, the part after the merge hatched. Clicking a row selects its commit

const ROW = 22;
const BAR = 10;

// The span of a commit's runs; null without runs
function ciSpan(c: PrDetailCommit, now: number): { from: number; to: number } | null {
  if (c.runs.length === 0) return null;
  return {
    from: Math.min(...c.runs.map((r) => r.createdAt)),
    to: Math.max(...c.runs.map((r) => r.endedAt ?? now)),
  };
}

function prMarkers(detail: PrDetailView): Marker[] {
  return [
    { key: 'opened', label: 'Opened', at: detail.createdAt, kind: 'opened' as const },
    ...detail.events.map((e, i) => ({
      key: `${e.type}-${String(i)}`,
      label: e.type === 'ready' ? 'Ready' : e.type === 'draft' ? 'Draft' : 'Merged',
      at: e.at,
      kind: e.type,
    })),
  ].sort((a, b) => a.at - b.at);
}

export function PrTimeline({
  detail,
  timeZone,
  now,
  selected,
  onSelect,
}: {
  detail: PrDetailView;
  timeZone: string;
  now: number;
  selected: string | null;
  onSelect: (sha: string) => void;
}) {
  const hatch = `after-merge-${useId().replace(/:/g, '')}`;
  const runs = detail.commits.flatMap((c) => c.runs);
  const start = Math.min(detail.createdAt, ...runs.map((r) => r.createdAt));
  const end = Math.max(detail.mergedAt ?? detail.createdAt, ...runs.map((r) => r.endedAt ?? now));
  const [measure, axis] = useTimeAxis(start, end, timeZone);
  const { x, width } = axis;
  const markers = prMarkers(detail);
  const { box, hover, show, hide } = useChartHover<PrDetailCommit>();
  const xm = detail.mergedAt === null ? null : x(detail.mergedAt);

  return (
    <div ref={box} className="relative flex flex-col" data-testid="pr-timeline" onMouseLeave={hide}>
      <Hatch id={hatch} stripe="var(--viz-surface)" />
      <MarkerLabels axis={axis} markers={markers} measure={measure} />
      {detail.commits.map((c) => {
        const span = ciSpan(c, now);
        const picked = c.sha === selected;
        const pick = () => {
          onSelect(c.sha);
        };
        return (
          <ChartRow
            key={c.sha}
            axis={axis}
            markers={markers}
            height={ROW}
            className={cn('cursor-pointer border-t', picked ? 'bg-muted' : 'hover:bg-muted/50')}
            label={
              <button
                type="button"
                aria-pressed={picked}
                className={cn(
                  'flex w-full items-center gap-2 overflow-hidden px-2 text-left text-xs',
                  picked && 'font-medium',
                  c.forcePushedAt !== null && 'text-muted-foreground',
                )}
                title={`${c.message}${c.forcePushedAt === null ? '' : `\nReplaced by a force push ${dateTimeSeconds(c.forcePushedAt, timeZone)}`}`}
                onClick={pick}
              >
                <span className="shrink-0 font-mono text-muted-foreground">
                  {c.sha.slice(0, 7)}
                </span>
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {c.pushedAt === null ? '—' : clock(c.pushedAt, timeZone)}
                </span>
                <span className="truncate">{c.message}</span>
              </button>
            }
          >
            {/* The whole strip selects the commit */}
            <rect
              width={width}
              height={ROW}
              fill="transparent"
              onClick={pick}
              onMouseMove={span === null ? undefined : show(c)}
              onMouseLeave={hide}
            />
            {span === null && c.pushedAt !== null && (
              <g className="pointer-events-none">
                <circle cx={x(c.pushedAt)} cy={ROW / 2} r={3} fill="var(--viz-muted)" />
                <text
                  x={x(c.pushedAt) > width - 140 ? x(c.pushedAt) - 7 : x(c.pushedAt) + 7}
                  y={ROW / 2 + 4}
                  textAnchor={x(c.pushedAt) > width - 140 ? 'end' : 'start'}
                  className="fill-muted-foreground text-[11px]"
                >
                  {c.pushedWith === null ? 'no runs' : `pushed with ${c.pushedWith.slice(0, 7)}`}
                </text>
              </g>
            )}
            {span !== null &&
              (() => {
                const x0 = x(span.from);
                const x1 = Math.max(x(span.to), x0 + 2);
                const y = (ROW - BAR) / 2;
                return (
                  <g className="pointer-events-none">
                    <rect
                      x={x0}
                      y={y}
                      width={x1 - x0}
                      height={BAR}
                      rx={2}
                      fill={toneColor[commitTone(c.outcomes)]}
                    />
                    {xm !== null && x1 > xm && (
                      <rect
                        x={Math.max(x0, xm)}
                        y={y}
                        width={x1 - Math.max(x0, xm)}
                        height={BAR}
                        fill={`url(#${hatch})`}
                      />
                    )}
                  </g>
                );
              })()}
          </ChartRow>
        );
      })}
      <AxisRow axis={axis} />
      {hover !== null &&
        (() => {
          const c = hover.item;
          const span = ciSpan(c, now);
          return (
            <ChartTooltip
              at={hover}
              title={
                <>
                  <span
                    className="size-2.5 shrink-0 rounded-sm"
                    style={{ background: toneColor[commitTone(c.outcomes)] }}
                  />
                  <span className="shrink-0 font-mono">{c.sha.slice(0, 7)}</span>
                  <span className="truncate">{c.message}</span>
                </>
              }
              rows={[
                ['Runs', `${String(c.runs.length)} · ${outcomesText(c.outcomes)}`],
                [
                  'First run to last end',
                  span === null ? '—' : spanText(span.from, span.to, timeZone),
                ],
                ['CI', c.ci === null ? (c.ciRunning ? 'running' : '—') : duration(c.ci)],
              ]}
              notes={[
                ...(span !== null && xm !== null && x(span.to) > xm
                  ? ['Hatched: after the merge']
                  : []),
                'Click to show its CI below.',
              ]}
            />
          );
        })()}
    </div>
  );
}

// What the timeline's bars mean
export function TimelineLegend() {
  return (
    <Legend
      items={[
        { key: 'passed', label: 'Passed', style: { background: toneColor.passed } },
        { key: 'failed', label: 'Failed', style: { background: toneColor.failed } },
        { key: 'other', label: 'Cancelled or skipped', style: { background: toneColor.other } },
        {
          key: 'after',
          label: 'After the merge',
          style: {
            background: `repeating-linear-gradient(45deg, ${toneColor.passed} 0 2px, var(--viz-surface) 2px 3.5px)`,
          },
        },
      ]}
    />
  );
}
