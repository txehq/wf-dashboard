import type { CSSProperties, ReactNode } from 'react';
import { dateTimeSeconds, shortDate } from '@/lib/team-days';
import { clock, LABEL_WIDTH, type Marker, type TimeAxis } from '@/lib/time-axis';
import { cn } from '@/lib/utils';

// The SVG pieces of one PR's time charts (Contracts 37.8), the commit timeline and the CI Gantt: rows of a label
// beside a strip on one d3 time scale (lib/time-axis), ticks on the team time zone's whole hours and midnights,
// vertical markers, the hatch patterns, the hover card and the legend. Plain SVG: recharts places bars on a category
// axis, and time ranges in rows of varying height are not a shape it draws

// A label near either end of the strip grows inward, so it stays inside
const anchor = (px: number, room: number, width: number) =>
  px < room ? 'start' : px > width - room ? 'end' : 'middle';

const markerStyle: Record<Marker['kind'], { stroke: string; width: number; dash?: string }> = {
  opened: { stroke: 'var(--viz-muted)', width: 1, dash: '2 2' },
  ready: { stroke: 'var(--viz-muted)', width: 1 },
  draft: { stroke: 'var(--viz-muted)', width: 1, dash: '4 3' },
  merged: { stroke: 'var(--foreground)', width: 1.5 },
};

// Diagonal stripes of one color, for url(#id) fills anywhere on the page
export function Hatch({ id, stripe }: { id: string; stripe: string }) {
  return (
    <svg width={0} height={0} className="absolute" aria-hidden>
      <defs>
        <pattern
          id={id}
          width="4"
          height="4"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <rect width="1.5" height="4" fill={stripe} />
        </pattern>
      </defs>
    </svg>
  );
}

// The marker labels above the strips; one too close to the last on the first line goes to the second
export function MarkerLabels({
  axis,
  markers,
  measure,
}: {
  axis: TimeAxis;
  markers: Marker[];
  measure: (element: HTMLElement | null) => void;
}) {
  const levels: number[] = [];
  const lastAt = [-Infinity, -Infinity];
  for (const m of markers) {
    const px = axis.x(m.at);
    const level = px - (lastAt[0] ?? -Infinity) < 52 ? 1 : 0;
    levels.push(level);
    lastAt[level] = px;
  }
  const height = markers.length === 0 ? 4 : levels.some((l) => l === 1) ? 32 : 18;
  return (
    <div className="flex">
      <div className={cn(LABEL_WIDTH, 'shrink-0')} />
      <div ref={measure} className="min-w-0 flex-1">
        {axis.width > 0 && (
          <svg width={axis.width} height={height} className="block overflow-visible">
            {markers.map((m, i) => (
              <text
                key={m.key}
                x={axis.x(m.at)}
                y={(levels[i] ?? 0) === 0 ? 11 : 24}
                textAnchor={anchor(axis.x(m.at), 24, axis.width)}
                className="fill-muted-foreground text-[11px]"
              >
                <title>{`${m.label} ${dateTimeSeconds(m.at, axis.timeZone)}`}</title>
                {m.label}
              </text>
            ))}
          </svg>
        )}
      </div>
    </div>
  );
}

// One row: the label beside a strip carrying the tick grid and the marker lines under its own marks
export function ChartRow({
  axis,
  markers,
  height,
  label,
  className,
  children,
}: {
  axis: TimeAxis;
  markers: Marker[];
  height: number;
  label: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn('flex', className)}>
      <div className={cn(LABEL_WIDTH, 'flex shrink-0')} style={{ height }}>
        {label}
      </div>
      <div className="min-w-0 flex-1">
        {axis.width > 0 && (
          <svg width={axis.width} height={height} className="block">
            {axis.ticks.map((t) => (
              <line
                key={t}
                x1={axis.x(t)}
                x2={axis.x(t)}
                y1={0}
                y2={height}
                stroke="var(--viz-grid)"
              />
            ))}
            {markers.map((m) => {
              const s = markerStyle[m.kind];
              return (
                <line
                  key={m.key}
                  x1={axis.x(m.at)}
                  x2={axis.x(m.at)}
                  y1={0}
                  y2={height}
                  stroke={s.stroke}
                  strokeWidth={s.width}
                  strokeDasharray={s.dash}
                />
              );
            })}
            {children}
          </svg>
        )}
      </div>
    </div>
  );
}

// The time labels under the strips: the first tick and each midnight with their date
export function AxisRow({ axis }: { axis: TimeAxis }) {
  return (
    <div className="flex border-t">
      <div className={cn(LABEL_WIDTH, 'shrink-0')} />
      <div className="min-w-0 flex-1">
        {axis.width > 0 && (
          <svg width={axis.width} height={20} className="block overflow-visible">
            {axis.ticks.map((t, i) => {
              const time = clock(t, axis.timeZone);
              const label =
                i === 0 || time === '00:00' ? `${shortDate(t, axis.timeZone)} ${time}` : time;
              return (
                <text
                  key={t}
                  x={axis.x(t)}
                  y={14}
                  textAnchor={anchor(axis.x(t), 40, axis.width)}
                  className="fill-muted-foreground text-[11px] tabular-nums"
                >
                  {label}
                </text>
              );
            })}
          </svg>
        )}
      </div>
    </div>
  );
}

export function ChartTooltip({
  at,
  title,
  rows,
  notes,
}: {
  at: { left: number; top: number };
  title: ReactNode;
  rows: [string, string][];
  notes: string[];
}) {
  return (
    <div
      className="pointer-events-none absolute z-10 w-72 rounded-md border bg-background px-3 py-2 text-xs shadow-sm"
      style={{ left: at.left, top: at.top }}
    >
      <p className="mb-1 flex items-center gap-2 font-medium">{title}</p>
      {rows.map(([k, v]) => (
        <p key={k} className="flex gap-3">
          <span className="shrink-0 text-muted-foreground">{k}</span>
          <span className="ml-auto text-right tabular-nums">{v}</span>
        </p>
      ))}
      {notes.map((n) => (
        <p key={n} className="mt-1 text-muted-foreground">
          {n}
        </p>
      ))}
    </div>
  );
}

// What a chart's marks mean, each with a sample of its fill
export function Legend({
  items,
}: {
  items: { key: string; label: string; style: CSSProperties }[];
}) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Legend">
      {items.map((i) => (
        <li key={i.key} className="flex items-center gap-1.5">
          <span className="h-2 w-3.5 shrink-0 rounded-sm" style={i.style} />
          {i.label}
        </li>
      ))}
    </ul>
  );
}
