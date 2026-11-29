import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { type CommitJobsState, PrCommits } from '@/components/team/pr-commits';
import { GanttLegend, PrGantt } from '@/components/team/pr-gantt';
import { PrTimeline, TimelineLegend } from '@/components/team/pr-timeline';
import { Section } from '@/components/team/section';
import { StatTiles, TileNote } from '@/components/team/stat-tiles';
import { Button } from '@/components/ui/button';
import { requestJson } from '@/lib/http';
import {
  prCommitJobsUrl,
  prDetailUrl,
  type PrDetailView,
  type TeamPrCommitJobs,
  type TeamPrDetail,
  teamPrCommitJobsQuery,
  teamPrDetailQuery,
} from '@/lib/team-api';
import { dateTime } from '@/lib/team-days';
import { duration } from '@/lib/team-durations';
import { withJobs } from '@/lib/team-pr-runs';

// One txe PR's run detail (Contracts 37.8), opened from the PR TXE list: its header, the timeline that picks a commit
// (commit=<short sha> in the address, the head by default), the CI Gantt of that commit, and the commit list. The
// address keeps the list's selection, so Back returns to the list as it was. The head commit starts expanded;
// selecting or expanding a commit reads its runs' jobs

function Header({ detail, timeZone }: { detail: PrDetailView; timeZone: string }) {
  const time = (ms: number) => dateTime(ms, timeZone);
  const meta = [
    detail.author ?? 'Deleted account',
    `opened ${time(detail.createdAt)}`,
    detail.readyAt !== null && `last ready ${time(detail.readyAt)}`,
    detail.mergedAt === null
      ? detail.state === 'OPEN'
        ? 'open'
        : 'closed without merging'
      : `merged ${time(detail.mergedAt)}${detail.mergedBy === null ? '' : ` by ${detail.mergedBy}`}`,
  ].filter((s) => s !== false);
  const value = (ms: number | null) => (ms === null ? '—' : duration(ms));
  return (
    <>
      <p className="text-sm text-muted-foreground">{meta.join(' · ')}</p>
      <StatTiles
        className="grid-cols-2 xl:grid-cols-4"
        testId="pr-summary"
        tiles={[
          {
            key: 'open',
            label: 'Open → merge',
            value: value(detail.openToMerge),
            title: 'From opening the PR (as a draft too) to its merge',
          },
          {
            key: 'ready',
            label: 'Ready → merge',
            value: value(detail.readyToMerge),
            title:
              'From the last time the PR was marked ready for review to its merge; the same as open → merge for a PR that never was a draft',
          },
          {
            key: 'ci',
            label: 'CI',
            value: (
              <span className={detail.slowCi ? 'rounded bg-(--slow-ci-cell) px-1' : undefined}>
                {value(detail.ci)}
                {detail.slowCi && <TileNote> · slow CI (25m+)</TileNote>}
              </span>
            ),
            title:
              'GitHub Actions on the last head commit before the merge: from the first run’s creation to the last run’s end, runs created after the merge left out',
          },
          {
            key: 'slowest',
            label: 'Slowest workflow',
            value:
              detail.slowest === null ? (
                '—'
              ) : (
                <>
                  {detail.slowest.workflow} {duration(detail.slowest.duration)}
                  {detail.slowest.afterMerge && <TileNote> · ended after the merge</TileNote>}
                </>
              ),
            title: 'The longest run of the head commit’s CI, from its creation to its end',
          },
        ]}
      />
    </>
  );
}

export function TeamPrPage() {
  const number = Number(useParams().number);
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const detailQuery = useQuery(teamPrDetailQuery(number));
  const answer = detailQuery.data;
  const detail = answer?.detail ?? null;
  // null until the first toggle: the head commit expanded
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [openRuns, setOpenRuns] = useState<Set<number>>(new Set());
  // Gantt groups opened or closed by hand, and the job picked in it
  const [ganttOpen, setGanttOpen] = useState<Map<number, boolean>>(new Map());
  const [marked, setMarked] = useState<number | null>(null);
  const head = detail?.commits.find((c) => c.head);
  // The commit the timeline selects, by short sha in the address; the head by default
  const short = params.get('commit');
  const selected =
    detail?.commits.find((c) => short !== null && c.sha.startsWith(short)) ?? head ?? null;
  const expanded = picked ?? new Set(head === undefined ? [] : [head.sha]);
  const shas =
    detail === null
      ? []
      : detail.commits
          .filter((c) => expanded.has(c.sha) || c.sha === selected?.sha)
          .map((c) => c.sha);
  const jobQueries = useQueries({
    queries: shas.map((sha) => teamPrCommitJobsQuery(number, sha)),
  });
  const jobs = new Map<string, CommitJobsState>(
    shas.map((sha, i) => [sha, { data: jobQueries[i]?.data, error: jobQueries[i]?.error ?? null }]),
  );
  // Each run with the times of its jobs as read on this page
  const shown: PrDetailView | null =
    detail === null
      ? null
      : {
          ...detail,
          commits: detail.commits.map((c) => {
            const read = new Map((jobs.get(c.sha)?.data?.runs ?? []).map((r) => [r.runId, r]));
            return { ...c, runs: c.runs.map((r) => withJobs(r, read.get(r.id))) };
          }),
        };
  const shownSelected = shown?.commits.find((c) => c.sha === selected?.sha);

  const refresh = useMutation({
    mutationFn: async () => {
      const fresh = (await requestJson('GET', prDetailUrl(number, true))) as TeamPrDetail;
      client.setQueryData(teamPrDetailQuery(number).queryKey, fresh);
      await Promise.all(
        shas.map(async (sha) => {
          const read = (await requestJson(
            'GET',
            prCommitJobsUrl(number, sha, true),
          )) as TeamPrCommitJobs;
          client.setQueryData(teamPrCommitJobsQuery(number, sha).queryKey, read);
        }),
      );
    },
  });

  const toggle = (sha: string) => {
    const next = new Set(expanded);
    if (next.has(sha)) next.delete(sha);
    else next.add(sha);
    setPicked(next);
  };
  const toggleRun = (id: number) => {
    const next = new Set(openRuns);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setOpenRuns(next);
  };
  const select = (sha: string) => {
    const next = new URLSearchParams(params);
    if (sha === head?.sha) next.delete('commit');
    else next.set('commit', sha.slice(0, 7));
    setParams(next, { replace: true });
  };
  // From the Gantt: show the job in the list, its commit and run expanded
  const pickJob = (runId: number, jobId: number) => {
    if (selected === null) return;
    setPicked(new Set([...expanded, selected.sha]));
    setOpenRuns(new Set([...openRuns, runId]));
    setMarked(jobId);
    requestAnimationFrame(() => {
      document
        .getElementById(`job-${String(jobId)}`)
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
  };

  const back = new URLSearchParams(params);
  back.delete('fullscreen');
  back.delete('commit');
  const timeZone = answer?.timezone ?? 'UTC';
  const reading = detailQuery.isFetching || refresh.isPending;
  return (
    <div className="flex flex-col gap-6" data-testid="team-pr-page">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-x-3">
          <Button size="sm" variant="ghost" asChild>
            <Link to={`/team?${back.toString()}`}>
              <ArrowLeft />
              PR TXE
            </Link>
          </Button>
          <h1 className="flex min-w-0 flex-1 items-baseline gap-2 text-2xl font-semibold">
            <a
              href={detail?.url ?? `https://github.com/txehq/txe/pull/${String(number)}`}
              target="_blank"
              rel="noreferrer"
              className="flex min-w-0 items-baseline gap-2 hover:underline"
            >
              <span className="shrink-0 text-muted-foreground tabular-nums">#{number}</span>
              {detail !== null && <span className="truncate">{detail.title}</span>}
            </a>
          </h1>
          <span className="flex shrink-0 items-center gap-2 text-sm whitespace-nowrap text-muted-foreground">
            {reading
              ? 'Reading from GitHub…'
              : answer?.readAt != null && `Read ${dateTime(answer.readAt, timeZone)}`}
            <Button
              size="sm"
              variant="outline"
              disabled={reading}
              onClick={() => {
                refresh.mutate();
              }}
            >
              <RefreshCw />
              Refresh
            </Button>
          </span>
        </div>
        {detailQuery.isError && (
          <p className="text-sm text-destructive">{detailQuery.error.message}</p>
        )}
        {refresh.isError && <p className="text-sm text-destructive">{refresh.error.message}</p>}
        {answer?.error != null && (
          <p className="text-sm whitespace-pre-wrap text-destructive" data-testid="pr-read-error">
            {answer.error}
            {detail !== null && answer.readAt !== null && (
              <span className="text-muted-foreground">
                {' '}
                Showing what was read {dateTime(answer.readAt, timeZone)}.
              </span>
            )}
          </p>
        )}
        {shown !== null && <Header detail={shown} timeZone={timeZone} />}
      </div>
      {answer === undefined && !detailQuery.isError && (
        <p className="text-sm text-muted-foreground">Reading the PR from GitHub…</p>
      )}
      {shown !== null && (
        <>
          <Section
            title="Timeline"
            testId="pr-timeline-section"
            action={
              <span className="ml-auto">
                <TimelineLegend />
              </span>
            }
          >
            <PrTimeline
              detail={shown}
              timeZone={timeZone}
              now={detailQuery.dataUpdatedAt}
              selected={selected?.sha ?? null}
              onSelect={select}
            />
          </Section>
          {shownSelected !== undefined && (
            <Section
              title={
                <span className="flex min-w-0 items-baseline gap-2">
                  CI of
                  <span className="font-mono text-sm text-muted-foreground">
                    {shownSelected.sha.slice(0, 7)}
                  </span>
                  <span className="truncate text-sm font-normal text-muted-foreground">
                    {shownSelected.message}
                  </span>
                </span>
              }
              testId="pr-gantt-section"
              action={
                <span className="ml-auto">
                  <GanttLegend />
                </span>
              }
            >
              {shownSelected.runs.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No workflow run on this commit
                  {shownSelected.pushedWith === null
                    ? '.'
                    : `: it was pushed with ${shownSelected.pushedWith.slice(0, 7)}.`}
                </p>
              ) : (
                <PrGantt
                  commit={shownSelected}
                  jobs={jobs.get(shownSelected.sha)}
                  mergedAt={shown.mergedAt}
                  timeZone={timeZone}
                  now={detailQuery.dataUpdatedAt}
                  expanded={ganttOpen}
                  onToggle={(runId, open) => {
                    setGanttOpen(new Map([...ganttOpen, [runId, open]]));
                  }}
                  marked={marked}
                  onPickJob={pickJob}
                />
              )}
            </Section>
          )}
          <Section title={`Commits · ${String(shown.commits.length)}`} testId="pr-commits-section">
            <PrCommits
              detail={shown}
              expanded={expanded}
              onToggle={toggle}
              openRuns={openRuns}
              onToggleRun={toggleRun}
              marked={marked}
              jobs={jobs}
              timeZone={timeZone}
            />
          </Section>
        </>
      )}
    </div>
  );
}
