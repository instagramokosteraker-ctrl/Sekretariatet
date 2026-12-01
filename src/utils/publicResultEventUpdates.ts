import type { Competitor } from '../types/sportident';

type PublicResultEvent = Pick<
  Competitor,
  | 'id'
  | 'status'
  | 'startTimeSec'
  | 'finishTimeSec'
  | 'runningTimeSec'
  | 'radioSplits'
>;

export function updatePublicResultEventSnapshots(
  previousSnapshots: ReadonlyMap<string, string> | null,
  competitors: readonly PublicResultEvent[]
): { snapshots: Map<string, string>; updatedIds: string[] } {
  const snapshots = new Map(previousSnapshots ?? []);
  const updatedIds: string[] = [];

  for (const competitor of competitors) {
    const eventSignature = JSON.stringify([
      competitor.status,
      competitor.startTimeSec,
      competitor.finishTimeSec,
      competitor.runningTimeSec,
      competitor.radioSplits.map((split) => [
        split.controlCode,
        split.punchTimeSec,
      ]),
    ]);

    if (
      previousSnapshots !== null &&
      snapshots.get(competitor.id) !== eventSignature
    ) {
      updatedIds.push(competitor.id);
    }

    snapshots.set(competitor.id, eventSignature);
  }

  return { snapshots, updatedIds };
}
