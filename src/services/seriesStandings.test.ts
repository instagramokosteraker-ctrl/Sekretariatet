import { describe, expect, it } from 'vitest';
import { calculateSeriesStandings } from './seriesStandings';

function makeEvent(competitors: Array<{
  id: string;
  classId: string;
  fullName: string;
  club: string;
  status: string;
  runningTimeSec: number | null;
}>) {
  return {
    competition: {
      id: 'event-1',
      shortCode: 'T1',
      name: 'Testtavling',
      date: '2026-11-29',
      status: 'LIVE' as const,
      seriesName: 'Testserie',
    },
    classes: [{ id: 'class-1', name: 'Herrar' }],
    competitors,
  };
}

describe('calculateSeriesStandings', () => {
  it('does not award participation points to runners still in the forest', () => {
    const standings = calculateSeriesStandings([
      makeEvent([
        {
          id: 'runner-1',
          classId: 'class-1',
          fullName: 'Anders Larsson',
          club: 'OK Osteraker',
          status: 'IN_FOREST',
          runningTimeSec: null,
        },
        {
          id: 'runner-2',
          classId: 'class-1',
          fullName: 'Lisa Berndolf',
          club: 'OK Osteraker',
          status: 'IN_FOREST',
          runningTimeSec: null,
        },
      ]),
    ]);

    expect(standings).toEqual([
      expect.objectContaining({
        seriesName: 'Testserie',
        classes: [],
      }),
    ]);
  });

  it('awards participation points only when a runner has a completed result status', () => {
    const standings = calculateSeriesStandings([
      makeEvent([
        {
          id: 'runner-1',
          classId: 'class-1',
          fullName: 'Anders Larsson',
          club: 'OK Osteraker',
          status: 'IN_FOREST',
          runningTimeSec: null,
        },
        {
          id: 'runner-2',
          classId: 'class-1',
          fullName: 'Lisa Berndolf',
          club: 'OK Osteraker',
          status: 'PRELIMINARY_FIN',
          runningTimeSec: 3600,
        },
      ]),
    ]);

    expect(standings[0].classes[0].rows).toEqual([
      expect.objectContaining({
        fullName: 'Lisa Berndolf',
        totalPoints: 1,
        participations: 1,
      }),
    ]);
  });
});
