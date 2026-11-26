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
  const items: { start: number; order: number; item: DayItem }[] = [];
  clusters.forEach((c, i) =>
    items.push({ start: c.start, order: i * 2, item: { kind: 'cluster', cluster: c } }),
  );
  inferred.forEach((s, i) =>
    items.push({
      start: s.timestamp,
      order: i * 2 + 1,
      item: { kind: 'inferred', signal: s },
    }),
  );
  return items
    .sort((a, b) => a.start - b.start || a.order - b.order)
    .map((x) => x.item);
}
