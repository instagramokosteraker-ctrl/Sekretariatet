import { describe, expect, it } from 'vitest';
import type { Competitor } from '../types/sportident';
import { updatePublicResultEventSnapshots } from './publicResultEventUpdates';

const competitor: Pick<
  Competitor,
  | 'id'
  | 'status'
  | 'startTimeSec'
  | 'finishTimeSec'
  | 'runningTimeSec'
  | 'radioSplits'
> = {
  id: 'runner-1',
  status: 'IN_FOREST',
  startTimeSec: 36000,
  finishTimeSec: null,
  runningTimeSec: null,
  radioSplits: [],
};

describe('public result event updates', () => {
  it('does not treat hidden existing rows as new when a class becomes visible', () => {
    const classA = { ...competitor, id: 'runner-a' };
    const classB = { ...competitor, id: 'runner-b' };
    const baseline = updatePublicResultEventSnapshots(null, [classA, classB]);

    const afterClassA = updatePublicResultEventSnapshots(
      baseline.snapshots,
      [classA]
    );
    const afterClassB = updatePublicResultEventSnapshots(
      afterClassA.snapshots,
      [classB]
    );

    expect(baseline.updatedIds).toEqual([]);
    expect(afterClassA.updatedIds).toEqual([]);
    expect(afterClassB.updatedIds).toEqual([]);
  });

  it('highlights a changed finish punch or radio-control punch', () => {
    const baseline = updatePublicResultEventSnapshots(null, [competitor]);
    const finishUpdate = updatePublicResultEventSnapshots(
      baseline.snapshots,
      [{ ...competitor, status: 'OK', finishTimeSec: 36600, runningTimeSec: 600 }]
    );
    const radioUpdate = updatePublicResultEventSnapshots(
      finishUpdate.snapshots,
      [
        {
          ...competitor,
          radioSplits: [
            {
              controlCode: 137,
              stationName: 'Radio 137',
              punchTimeSec: 36300,
              runningTimeSec: 300,
              isPrewarning: false,
            },
          ],
        },
      ]
    );

    expect(finishUpdate.updatedIds).toEqual(['runner-1']);
    expect(radioUpdate.updatedIds).toEqual(['runner-1']);
  });

  it('treats first snapshots as baseline and ignores non-event display changes', () => {
    const baseline = updatePublicResultEventSnapshots(null, [competitor]);
    const displayChanged = {
      ...competitor,
      fullName: 'Updated display name',
      classId: 'class-2',
    };
    const displayUpdate = updatePublicResultEventSnapshots(
      baseline.snapshots,
      [displayChanged]
    );

    expect(baseline.updatedIds).toEqual([]);
    expect(displayUpdate.updatedIds).toEqual([]);
  });

  it('highlights a newly created result entry after the baseline', () => {
    const baseline = updatePublicResultEventSnapshots(null, [competitor]);
    const newEntry = updatePublicResultEventSnapshots(baseline.snapshots, [
      competitor,
      { ...competitor, id: 'runner-2' },
    ]);

    expect(newEntry.updatedIds).toEqual(['runner-2']);
  });
});
