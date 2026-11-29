import { queryOptions, useQueryClient } from '@tanstack/react-query';
import type {
  CloseTimes,
  DayCell,
  Person,
  PersonStats,
  PrDetailCommit,
  PrDetailJob,
  PrDetailJobTimes,
  PrDetailRun,
  PrDetailRunJobs,
  PrDetailView,
  PrProblem,
  PrTimingDay,
  PrTimingRow,
  Spread,
  TeamIssuePr,
  TeamIssueRow,
  TeamIssues,
  TeamPrCommitJobs,
  TeamPrDetail,
  TeamPrTimings,
  TeamStats,
  TeamSyncState,
  TeamSyncView,
} from '@wf-dashboard/server/team/views';
import { requestJson } from '@/lib/http';
import { invalidateThrottled, useLiveEvent } from '@/lib/live-events';

// Linear stats (Contracts 37.5)
export type {
  CloseTimes,
  DayCell,
  Person,
  PersonStats,
  PrDetailCommit,
  PrDetailJob,
  PrDetailJobTimes,
  PrDetailRun,
  PrDetailRunJobs,
  PrDetailView,
  PrProblem,
  PrTimingDay,
  PrTimingRow,
  Spread,
  TeamIssuePr,
  TeamIssueRow,
  TeamPrCommitJobs,
  TeamPrDetail,
  TeamPrTimings,
  TeamStats,
  TeamSyncState,
  TeamSyncView,
};

export interface StatsQuery {
  from: string | null;
  to: string | null;
  // Person keys; empty is everyone
  people: string[];
}

const search = (params: Record<string, string | null>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== '') s.set(k, v);
  const q = s.toString();
  return q === '' ? '' : `?${q}`;
};

export const teamStatsQuery = (q: StatsQuery) =>
  queryOptions({
    queryKey: ['team', 'stats', q],
    queryFn: async () =>
      (await requestJson(
        'GET',
        `/api/team/stats${search({ from: q.from, to: q.to, people: q.people.join(',') })}`,
      )) as TeamStats,
  });

export interface IssuesQuery extends StatsQuery {
  person: string | null;
  day: string | null;
  doneNotClosed: boolean;
}

export const teamIssuesQuery = (q: IssuesQuery) =>
  queryOptions({
    queryKey: ['team', 'issues', q],
    queryFn: async () =>
      (
        (await requestJson(
          'GET',
          `/api/team/issues${search({
            from: q.from,
            to: q.to,
            people: q.people.join(','),
            person: q.person,
            day: q.day,
            doneNotClosed: q.doneNotClosed ? '1' : null,
          })}`,
        )) as TeamIssues
      ).issues,
  });

// txe PR timings (37.6): the summary and days of the range, and the PRs of day (or of the range)
export const teamPrsQuery = (q: StatsQuery & { day: string | null }) =>
  queryOptions({
    queryKey: ['team', 'prs', q],
    queryFn: async () =>
      (await requestJson(
        'GET',
        `/api/team/prs${search({ from: q.from, to: q.to, people: q.people.join(','), day: q.day })}`,
      )) as TeamPrTimings,
  });

export const teamSyncQuery = queryOptions({
  queryKey: ['team', 'sync'],
  queryFn: async () => (await requestJson('GET', '/api/team/sync')) as TeamSyncState,
});

// One PR's run detail (37.8). The server reads GitHub unless it has the PR settled; refresh reads it anyway. Its keys
// are outside ['team'], so the end of a sync does not read it again
export const prDetailUrl = (number: number, refresh: boolean) =>
  `/api/team/prs/${String(number)}${refresh ? '?refresh=1' : ''}`;

export const teamPrDetailQuery = (number: number) =>
  queryOptions({
    queryKey: ['team-pr', number],
    queryFn: async () => (await requestJson('GET', prDetailUrl(number, false))) as TeamPrDetail,
    // Opening the page is what reads it: not again on focus
    refetchOnWindowFocus: false,
  });

export const prCommitJobsUrl = (number: number, sha: string, refresh: boolean) =>
  `/api/team/prs/${String(number)}/commits/${sha}${refresh ? '?refresh=1' : ''}`;

export const teamPrCommitJobsQuery = (number: number, sha: string) =>
  queryOptions({
    queryKey: ['team-pr', number, 'commit', sha],
    queryFn: async () =>
      (await requestJson('GET', prCommitJobsUrl(number, sha, false))) as TeamPrCommitJobs,
    refetchOnWindowFocus: false,
  });

export async function startTeamSync(): Promise<TeamSyncView> {
  return (await requestJson('POST', '/api/team/sync')) as TeamSyncView;
}

// team.sync: progress updates the sync state in place; when a sync ends the stats and lists are read again
export function useTeamSyncEvents() {
  const client = useQueryClient();
  useLiveEvent((type, data) => {
    if (type !== 'team.sync') return;
    const event = data as Pick<TeamSyncView, 'status' | 'progress'> & { syncId: number };
    if (event.status === 'running') {
      // The counts follow a long sync every few seconds, the txe PRs too: their timings are read beside the issues
      invalidateThrottled(client, ['team', 'stats'], 5_000);
      invalidateThrottled(client, ['team', 'prs'], 5_000);
      client.setQueryData(teamSyncQuery.queryKey, (state) =>
        state?.latest?.id === event.syncId
          ? { ...state, latest: { ...state.latest, progress: event.progress } }
          : state,
      );
      // A new sync's first event: read its row
      if (client.getQueryData(teamSyncQuery.queryKey)?.latest?.id !== event.syncId) {
        void client.invalidateQueries({ queryKey: teamSyncQuery.queryKey });
      }
      return;
    }
    void client.invalidateQueries({ queryKey: ['team'] });
  });
}
