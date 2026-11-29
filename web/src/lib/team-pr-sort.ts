// The sort of the PR TXE list (Contracts 37.6, 37.8), kept in the address as sort=<column> and order=asc|desc, both
// left out for the default (open → merge, longest first), so a PR's detail can return to the list as it was

export const PR_SORT_COLUMNS = [
  'number',
  'author',
  'mergedAt',
  'openToMerge',
  'readyToMerge',
  'ci',
  'ciRuns',
] as const;
export type PrSortColumn = (typeof PR_SORT_COLUMNS)[number];

export interface PrSort {
  id: PrSortColumn;
  desc: boolean;
}

export const DEFAULT_PR_SORT: PrSort = { id: 'openToMerge', desc: true };

// A new column sorts longest or latest first, the author A to Z
export const firstOrder = (id: PrSortColumn) => id !== 'author';

const isColumn = (s: string | null): s is PrSortColumn => PR_SORT_COLUMNS.some((c) => c === s);

export function prSortFrom(sort: string | null, order: string | null): PrSort {
  if (!isColumn(sort)) return DEFAULT_PR_SORT;
  return { id: sort, desc: order === null ? firstOrder(sort) : order === 'desc' };
}

export const prSortParams = (sort: PrSort) =>
  sort.id === DEFAULT_PR_SORT.id && sort.desc === DEFAULT_PR_SORT.desc
    ? { sort: null, order: null }
    : { sort: sort.id, order: sort.desc ? 'desc' : 'asc' };
