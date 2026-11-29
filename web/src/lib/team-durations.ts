import { formatNoun } from '@/lib/format';
import type { Spread } from '@/lib/team-api';

// Durations of the Team page (Contracts 37.6, 37.7): txe PRs and closed issues

const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// 45m, 3h 20m, 2d 4h
export function duration(ms: number): string {
  if (ms < MINUTE) return '<1m';
  if (ms < HOUR) return `${String(Math.floor(ms / MINUTE))}m`;
  if (ms < DAY) {
    const m = Math.floor((ms % HOUR) / MINUTE);
    return `${String(Math.floor(ms / HOUR))}h${m === 0 ? '' : ` ${String(m)}m`}`;
  }
  const h = Math.floor((ms % DAY) / HOUR);
  return `${String(Math.floor(ms / DAY))}d${h === 0 ? '' : ` ${String(h)}h`}`;
}

const two = (n: number) => String(n).padStart(2, '0');

// To the second, for one run or job (37.8): 45s, 2m 08s, 1h 08m 43s; from a day on as duration
export function preciseDuration(ms: number): string {
  if (ms >= DAY) return duration(ms);
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${String(s)}s`;
  const sec = two(s % 60);
  if (s < 3600) return `${String(Math.floor(s / 60))}m ${sec}s`;
  return `${String(Math.floor(s / 3600))}h ${two(Math.floor((s % 3600) / 60))}m ${sec}s`;
}

// The hover of a spread: what it measures, then its numbers over the PRs or issues (noun) that have it
export const spreadTitle = (title: string, s: Spread, noun: string) =>
  s === null
    ? `${title}. None has it`
    : `${title}. Average ${duration(s.mean)}, median ${duration(s.median)}, P90 ${duration(s.p90)}, over ${formatNoun(s.count, noun)}`;
