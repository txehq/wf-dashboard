import { scaleUtc } from 'd3-scale';
import { type MouseEvent, useRef, useState } from 'react';
import { preciseDuration } from '@/lib/team-durations';
import { useSize } from '@/lib/use-size';

// The time scale and hover of one PR's time charts (Contracts 37.8), the commit timeline and the CI Gantt; their SVG
// pieces are in components/team/time-chart

// The label column beside every strip
export const LABEL_WIDTH = 'w-80';

// How far timeZone's wall clock is ahead of UTC at ms, so the ticks fall on its whole hours and midnights
function zoneOffset(ms: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(ms));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second'),
  );
  return wall - Math.floor(ms / 1000) * 1000;
}

export const clock = (ms: number, timeZone: string) =>
  new Intl.DateTimeFormat('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).format(new Date(ms));

export const clockSeconds = (ms: number, timeZone: string) =>
  new Intl.DateTimeFormat('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).format(new Date(ms));

// "13:55:01 → 13:57:09 · 2m 08s" for one part of a bar; — when a time is missing
export function spanText(from: number | null, to: number | null, timeZone: string): string {
  if (from === null || to === null) return '—';
  return `${clockSeconds(from, timeZone)} → ${clockSeconds(to, timeZone)} · ${to < from ? '—' : preciseDuration(to - from)}`;
}

export interface TimeAxis {
  width: number;
  timeZone: string;
  x: (ms: number) => number;
  ticks: number[];
}

// The scale from start to end (at least a minute) over the measured strip width
export function useTimeAxis(start: number, end: number, timeZone: string) {
  const [measure, { width }] = useSize();
  const offset = zoneOffset(start, timeZone);
  const local = scaleUtc()
    .domain([start + offset, Math.max(end, start + 60_000) + offset])
    .range([0, Math.max(width, 1)]);
  const axis: TimeAxis = {
    width,
    timeZone,
    x: (ms: number) => local(ms + offset),
    ticks: local.ticks(Math.max(2, Math.floor(width / 110))).map((t) => t.getTime() - offset),
  };
  return [measure, axis] as const;
}

export interface Marker {
  key: string;
  label: string;
  at: number;
  kind: 'opened' | 'ready' | 'draft' | 'merged';
}

// The hovered mark and where its card goes: right of and below the pointer, inside the chart (the card is w-72)
export function useChartHover<T>() {
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ item: T; left: number; top: number } | null>(null);
  const show = (item: T) => (e: MouseEvent) => {
    const rect = box.current?.getBoundingClientRect();
    if (rect === undefined) return;
    setHover({
      item,
      left: Math.max(0, Math.min(e.clientX - rect.left + 12, rect.width - 288)),
      top: e.clientY - rect.top + 14,
    });
  };
  const hide = () => {
    setHover(null);
  };
  return { box, hover, show, hide };
}
