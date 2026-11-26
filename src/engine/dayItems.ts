import { EventCluster, Signal } from '../types';

export type DayItem =
  | { kind: 'cluster'; cluster: EventCluster }
  | { kind: 'inferred'; signal: Signal };

/**
 * Merge a day's evidence clusters and inferred windows into one
 * chronological list. Sorting is stable: equal starts keep evidence first.
 */
export function buildDayItems(
  clusters: EventCluster[],
  inferred: Signal[],
): DayItem[] {
  const items: { start: number; kindRank: number; order: number; item: DayItem }[] = [];
  clusters.forEach((c, i) =>
    items.push({ start: c.start, kindRank: 0, order: i, item: { kind: 'cluster', cluster: c } }),
  );
  inferred.forEach((s, i) =>
    items.push({
      start: s.timestamp,
      kindRank: 1,
      order: i,
      item: { kind: 'inferred', signal: s },
    }),
  );
  // Equal start times: the anchoring evidence comes first, its inferred
  // window right after.
  return items
    .sort((a, b) => a.start - b.start || a.kindRank - b.kindRank || a.order - b.order)
    .map((x) => x.item);
}
