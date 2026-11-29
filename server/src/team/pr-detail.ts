import { and, eq } from 'drizzle-orm';
import pLimit from 'p-limit';
import { z } from 'zod';
import type { Db } from '../db/index.js';
import { teamPrDetails } from '../db/schema.js';
import { HttpError } from '../variants/errors.js';
import { between } from './durations.js';
import {
  ciOf,
  type DetailCommit,
  PrDetail,
  readPrDetail,
  readRunAttemptStart,
  readRunJobs,
  RunJob,
} from './github.js';
import {
  type PrDetailCommit,
  type PrDetailEvent,
  type PrDetailRun,
  type PrDetailRunJobs,
  type PrDetailView,
  SLOW_CI_MS,
  type TeamPrCommitJobs,
  type TeamPrDetail,
} from './views.js';

// One PR's run detail (Contracts 37.8): read from GitHub when the page opens it, saved in team_pr_details. A merged PR
// whose runs all ended is not read again; one with a run still going is read again on every open, and refresh reads
// it anyway. The jobs of a commit's runs are read when the page expands the commit, at most JOBS_AT_ONCE requests at a
// time across the server

const PR_PART = 'pr';
const JOBS_AT_ONCE = 4;

// A commit's saved jobs: per run id, the run's last update when they were read, the jobs of every attempt, and the
// start (run_started_at) of each re-run attempt among the shown jobs; details saved before attempt starts were read
// have none, and the next expansion reads them
const CommitJobs = z.record(
  z.string(),
  z.object({
    updatedAt: z.iso.datetime(),
    jobs: z.array(RunJob),
    attemptStarts: z.record(z.string(), z.iso.datetime()).default({}),
  }),
);
type CommitJobs = z.infer<typeof CommitJobs>;

const at = (iso: string) => Date.parse(iso);
const atOrNull = (iso: string | null) => (iso === null ? null : Date.parse(iso));

// The PR's commits and the heads its force pushes replaced
const allCommits = (pr: PrDetail): DetailCommit[] => [
  ...pr.commits.nodes.map((n) => n.commit),
  ...pr.forcePushes.nodes.flatMap((n) => (n.beforeCommit === null ? [] : [n.beforeCommit])),
];

const settled = (pr: PrDetail) =>
  pr.state === 'MERGED' &&
  allCommits(pr).every((c) => c.checkSuites.nodes.every((s) => s.status === 'COMPLETED'));

// A re-run of failed jobs carries the passed ones over into the new attempt with their old start and end
const keptJobs = (jobs: RunJob[]) =>
  jobs.filter(
    (j) =>
      !jobs.some(
        (e) =>
          e.run_attempt < j.run_attempt &&
          e.name === j.name &&
          e.started_at === j.started_at &&
          e.completed_at === j.completed_at,
      ),
  );

// The re-run attempts whose start the shown jobs need
const reranAttempts = (jobs: RunJob[]) => [
  ...new Set(keptJobs(jobs).flatMap((j) => (j.run_attempt > 1 ? [j.run_attempt] : []))),
];

export function runJobsView(
  runId: number,
  createdAt: number,
  jobs: RunJob[],
  attemptStarts: Record<string, string>,
): PrDetailRunJobs {
  const kept = keptJobs(jobs);
  const rows = kept.map((j) => {
    const created = at(j.created_at);
    const started = atOrNull(j.started_at);
    const completed = atOrNull(j.completed_at);
    const attemptStartedAt =
      j.run_attempt === 1 ? createdAt : atOrNull(attemptStarts[String(j.run_attempt)] ?? null);
    return {
      id: j.id,
      name: j.name,
      attempt: j.run_attempt,
      status: j.status,
      conclusion: j.conclusion,
      labels: j.labels,
      runner: j.runner_name,
      attemptStartedAt,
      createdAt: created,
      startedAt: started,
      completedAt: completed,
      blocked: attemptStartedAt === null ? null : between(attemptStartedAt, created),
      queued: started === null ? null : between(created, started),
      runTime: started === null || completed === null ? null : between(started, completed),
    };
  });
  type Row = (typeof rows)[number];
  const most = (value: (r: Row) => number | null) =>
    rows.reduce<Row | null>((a, b) => {
      const v = value(b);
      if (v === null) return a;
      const best = a === null ? null : value(a);
      return best === null || v > best ? b : a;
    }, null);
  const times = (r: Row | null) =>
    r === null
      ? null
      : { id: r.id, name: r.name, blocked: r.blocked, queued: r.queued, runTime: r.runTime };
  const longest = most((r) => r.runTime);
  // The job that ended last, once every job ended: the run's end waits on it
  const last = rows.every((r) => r.completedAt !== null) ? most((r) => r.completedAt) : null;
  return {
    runId,
    attempts: Math.max(1, ...kept.map((j) => j.run_attempt)),
    lastJob: times(last),
    longestQueue: times(most((r) => r.queued)),
    jobs: rows
      .map((r) => ({ ...r, slowest: r === longest }))
      .sort(
        (a, b) =>
          (a.startedAt ?? Infinity) - (b.startedAt ?? Infinity) || a.name.localeCompare(b.name),
      ),
  };
}

const runOf = (s: DetailCommit['checkSuites']['nodes'][number]) => {
  const run = s.workflowRun;
  if (run === null) return null;
  return {
    run,
    createdAt: at(run.createdAt),
    endedAt: s.status === 'COMPLETED' ? at(run.updatedAt) : null,
  };
};

export function prDetailView(
  repo: string,
  pr: PrDetail,
  jobs: Map<string, CommitJobs>,
): PrDetailView {
  const createdAt = at(pr.createdAt);
  const mergedAt = atOrNull(pr.mergedAt);
  const events = pr.events.nodes.map((e): PrDetailEvent => ({
    type:
      e.__typename === 'ReadyForReviewEvent'
        ? 'ready'
        : e.__typename === 'ConvertToDraftEvent'
          ? 'draft'
          : 'merged',
    at: at(e.createdAt),
  }));
  const readies = events.filter((e) => e.type === 'ready').map((e) => e.at);
  const readyAt = readies.length === 0 ? null : Math.max(...readies);
  const current = pr.commits.nodes.map((n) => n.commit);
  const headSha = current.at(-1)?.oid ?? null;
  const pushes = new Map<string, number>();
  const replaced = new Map<string, { commit: DetailCommit; at: number }>();
  for (const f of pr.forcePushes.nodes) {
    if (f.afterCommit !== null) pushes.set(f.afterCommit.oid, at(f.createdAt));
    if (f.beforeCommit !== null && !current.some((c) => c.oid === f.beforeCommit?.oid)) {
      replaced.set(f.beforeCommit.oid, { commit: f.beforeCommit, at: at(f.createdAt) });
    }
  }
  const commitView = (c: DetailCommit, forcePushedAt: number | null): PrDetailCommit => {
    const saved = jobs.get(c.oid);
    const runs = c.checkSuites.nodes.flatMap((s): PrDetailRun[] => {
      const r = runOf(s);
      if (r === null) return [];
      const stored = saved?.[String(r.run.databaseId)];
      const read =
        stored === undefined
          ? null
          : runJobsView(r.run.databaseId, r.createdAt, stored.jobs, stored.attemptStarts);
      return [
        {
          id: r.run.databaseId,
          workflow: r.run.workflow.name,
          url: r.run.url,
          event: r.run.event,
          status: s.status,
          conclusion: s.conclusion,
          createdAt: r.createdAt,
          endedAt: r.endedAt,
          duration: r.endedAt === null ? null : between(r.createdAt, r.endedAt),
          jobs: s.jobs.totalCount,
          attempts: read?.attempts ?? null,
          lastJob: read?.lastJob ?? null,
          longestQueue: read?.longestQueue ?? null,
          afterMerge: mergedAt !== null && r.createdAt > mergedAt,
          slow: r.endedAt !== null && r.endedAt - r.createdAt >= SLOW_CI_MS,
        },
      ];
    });
    runs.sort((a, b) => a.createdAt - b.createdAt || a.workflow.localeCompare(b.workflow));
    const outcomes: Record<string, number> = {};
    for (const r of runs) {
      const key = r.status === 'COMPLETED' ? (r.conclusion ?? 'none').toLowerCase() : 'running';
      outcomes[key] = (outcomes[key] ?? 0) + 1;
    }
    const ci = ciOf(c.checkSuites.nodes, mergedAt);
    const duration =
      ci.ciStartedAt === null || ci.ciEndedAt === null
        ? null
        : between(ci.ciStartedAt, ci.ciEndedAt);
    const firstRun = runs[0]?.createdAt ?? null;
    return {
      sha: c.oid,
      message: c.messageHeadline,
      committedAt: at(c.committedDate),
      pushedAt: pushes.get(c.oid) ?? firstRun,
      pushedWith: null,
      forcePushedAt,
      head: c.oid === headSha,
      runs,
      outcomes,
      ci: duration,
      ciRunning: ci.ciStartedAt !== null && ci.ciEndedAt === null,
      slowCi: duration !== null && duration >= SLOW_CI_MS,
    };
  };
  const shown = current.map((c) => commitView(c, null));
  // Only the head of a push gets runs: a commit pushed below it reached GitHub with it
  for (let i = shown.length - 1; i >= 0; i--) {
    const c = shown[i];
    const next = shown[i + 1];
    if (c?.pushedAt === null && next?.pushedAt != null) {
      shown[i] = { ...c, pushedAt: next.pushedAt, pushedWith: next.pushedWith ?? next.sha };
    }
  }
  const commits = [...[...replaced.values()].map((r) => commitView(r.commit, r.at)), ...shown]
    .map((c, i) => ({ c, i }))
    .sort(
      (a, b) => (a.c.pushedAt ?? a.c.committedAt) - (b.c.pushedAt ?? b.c.committedAt) || a.i - b.i,
    )
    .map(({ c }) => c);
  const head = commits.find((c) => c.head);
  const headCi =
    head === undefined
      ? null
      : ciOf(current.find((c) => c.oid === head.sha)?.checkSuites.nodes ?? [], mergedAt);
  return {
    repo,
    number: pr.number,
    title: pr.title,
    url: pr.url,
    state: pr.state,
    author: pr.author?.login ?? null,
    mergedBy: pr.mergedBy?.login ?? null,
    createdAt,
    readyAt,
    mergedAt,
    openToMerge: mergedAt === null ? null : between(createdAt, mergedAt),
    readyToMerge: mergedAt === null ? null : between(readyAt ?? createdAt, mergedAt),
    ci: head?.ci ?? null,
    slowCi: head?.slowCi ?? false,
    slowest:
      headCi?.slowest == null
        ? null
        : {
            workflow: headCi.slowest.workflow,
            duration: headCi.slowest.ms,
            afterMerge: headCi.slowest.afterMerge,
          },
    events,
    commits,
    settled: settled(pr),
  };
}

export interface PrDetails {
  pr: (number: number, refresh: boolean) => Promise<Omit<TeamPrDetail, 'timezone'>>;
  jobs: (number: number, sha: string, refresh: boolean) => Promise<TeamPrCommitJobs>;
}

export function createPrDetails({
  db,
  repo,
  now = Date.now,
}: {
  db: Db;
  repo: string;
  now?: () => number;
}): PrDetails {
  const limit = pLimit(JOBS_AT_ONCE);
  // A read in flight is shared by the requests that come for it meanwhile
  const reading = new Map<string, Promise<unknown>>();
  const once = <T>(key: string, read: () => Promise<T>): Promise<T> => {
    const going = reading.get(key);
    if (going !== undefined) return going as Promise<T>;
    const started = read().finally(() => reading.delete(key));
    reading.set(key, started);
    return started;
  };
  const load = (number: number) =>
    db
      .select()
      .from(teamPrDetails)
      .where(and(eq(teamPrDetails.repo, repo), eq(teamPrDetails.number, number)))
      .all();
  const save = (number: number, part: string, data: unknown) => {
    const readAt = new Date(now());
    db.insert(teamPrDetails)
      .values({ repo, number, part, data, readAt })
      .onConflictDoUpdate({
        target: [teamPrDetails.repo, teamPrDetails.number, teamPrDetails.part],
        set: { data, readAt },
      })
      .run();
  };
  const savedJobs = (rows: ReturnType<typeof load>) =>
    new Map(rows.filter((r) => r.part !== PR_PART).map((r) => [r.part, CommitJobs.parse(r.data)]));

  return {
    async pr(number, refresh) {
      const row = load(number).find((r) => r.part === PR_PART);
      let error: string | null = null;
      if (refresh || row === undefined || !settled(PrDetail.parse(row.data))) {
        const read = await once(`pr:${String(number)}`, async () => {
          const result = await readPrDetail(repo, number);
          if (result.ok) save(number, PR_PART, result.value);
          return result;
        });
        if (!read.ok) error = read.error;
      }
      const rows = load(number);
      const saved = rows.find((r) => r.part === PR_PART);
      return {
        detail:
          saved === undefined
            ? null
            : prDetailView(repo, PrDetail.parse(saved.data), savedJobs(rows)),
        readAt: saved?.readAt.getTime() ?? null,
        error,
      };
    },

    async jobs(number, sha, refresh) {
      const prRow = load(number).find((r) => r.part === PR_PART);
      if (prRow === undefined) {
        throw new HttpError(404, `${repo}#${String(number)} is not read yet; open it first`);
      }
      const commit = allCommits(PrDetail.parse(prRow.data)).find((c) => c.oid === sha);
      if (commit === undefined) {
        throw new HttpError(404, `${sha} is not a commit of ${repo}#${String(number)}`);
      }
      const runs = commit.checkSuites.nodes.flatMap((s) => {
        const r = runOf(s);
        return r === null ? [] : [{ ...r, status: s.status }];
      });
      const jobsRow = () => load(number).find((r) => r.part === sha);
      const before = jobsRow();
      const saved: CommitJobs = before === undefined ? {} : CommitJobs.parse(before.data);
      // Read again: a run not read, re-run or still going since its jobs were read
      const toRead = runs.filter((r) => {
        const s = saved[String(r.run.databaseId)];
        return (
          refresh ||
          s?.updatedAt !== r.run.updatedAt ||
          r.status !== 'COMPLETED' ||
          s.jobs.some((j) => j.status !== 'completed')
        );
      });
      // A re-run attempt's start is read once its jobs show it, and with every refresh
      const missingStarts = (jobs: CommitJobs) =>
        runs.flatMap((r) => {
          const s = jobs[String(r.run.databaseId)];
          return s === undefined
            ? []
            : reranAttempts(s.jobs)
                .filter((n) => s.attemptStarts[String(n)] === undefined)
                .map((n) => ({ r, n }));
        });
      const errors =
        toRead.length === 0 && missingStarts(saved).length === 0
          ? []
          : await once(`jobs:${String(number)}:${sha}`, async () => {
              const merged: CommitJobs = { ...saved };
              const failed: string[] = [];
              let changed = false;
              const reads = await Promise.all(
                toRead.map((r) =>
                  limit(async () => ({ r, read: await readRunJobs(repo, r.run.databaseId) })),
                ),
              );
              for (const { r, read } of reads) {
                const id = String(r.run.databaseId);
                if (read.ok) {
                  merged[id] = {
                    updatedAt: r.run.updatedAt,
                    jobs: read.value,
                    attemptStarts: refresh ? {} : (saved[id]?.attemptStarts ?? {}),
                  };
                  changed = true;
                } else {
                  failed.push(`${r.run.workflow.name}: ${read.error}`);
                }
              }
              const starts = await Promise.all(
                missingStarts(merged).map(({ r, n }) =>
                  limit(async () => ({
                    r,
                    n,
                    read: await readRunAttemptStart(repo, r.run.databaseId, n),
                  })),
                ),
              );
              for (const { r, n, read } of starts) {
                const id = String(r.run.databaseId);
                const s = merged[id];
                if (s === undefined) throw new Error(`Run ${id} has no saved jobs`);
                if (read.ok) {
                  merged[id] = {
                    ...s,
                    attemptStarts: { ...s.attemptStarts, [String(n)]: read.value },
                  };
                  changed = true;
                } else {
                  failed.push(`${r.run.workflow.name} attempt ${String(n)}: ${read.error}`);
                }
              }
              if (changed) save(number, sha, merged);
              return failed;
            });
      const after = jobsRow();
      const final: CommitJobs = after === undefined ? {} : CommitJobs.parse(after.data);
      return {
        sha,
        readAt: after?.readAt.getTime() ?? null,
        error: errors.length === 0 ? null : errors.join('\n'),
        runs: runs.flatMap((r) => {
          const s = final[String(r.run.databaseId)];
          return s === undefined
            ? []
            : [runJobsView(r.run.databaseId, r.createdAt, s.jobs, s.attemptStarts)];
        }),
      };
    },
  };
}
