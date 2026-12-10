import { describe, expect, it } from 'vitest';
import type { Competitor } from '../types/sportident';
import {
  addPublicRadioSplit,
  createPublicResultDocument,
  parsePublicResultDocument,
  preservePublicCourseSplits,
  projectPublicResultAnalysis,
  toPublicCompetitorResult,
  toPublicResultCompetitor,
} from './publicResultProjection';

const competitor: Competitor = {
  id: 'runner-1',
  bib: 12,
  fullName: 'Runner One',
  club: 'Club',
  classId: 'class-1',
  siNumber: 12345678,
  cardSeries: 'SI-Card 10',
  isRentalCard: false,
  rentalReturned: false,
  status: 'IN_FOREST',
  allocatedStartSec: 36000,
  checkTimeSec: 35900,
  startTimeSec: 36005,
  finishTimeSec: null,
  runningTimeSec: null,
  guessedTimeSec: 3090,
  lastSeenControl: 1,
  lastSeenTimeSec: 36100,
  readoutAt: null,
  radioSplits: [
    {
      controlCode: 137,
      stationName: 'Radio 137',
      punchTimeSec: 36100,
      runningTimeSec: 1095,
      isPrewarning: false,
    },
  ],
  cardPunches: [{ code: 31, timeSec: 36060 }],
  rawReadout: {
    checkTimeSec: 35900,
    startTimeSec: 36005,
    finishTimeSec: null,
    punches: [{ code: 31, timeSec: 36060 }],
    rawHex: 'secret',
    receivedAt: '2025-01-01T10:00:00.000Z',
  },
  validation: {
    ok: false,
    matchedCourseId: null,
    matchedCourseName: null,
    missingControls: [32],
    extraControls: [],
    splits: [],
  },
};

describe('public result projection', () => {
  it('projects display-safe result fields without card identity or readout internals', () => {
    const projection = createPublicResultDocument('event-1', competitor);

    expect(projection).toMatchObject({
      competitionId: 'event-1',
      competitorId: 'runner-1',
      status: 'IN_FOREST',
      allocatedStartSec: 36000,
      startTimeSec: 36005,
      guessedTimeSec: 3090,
    });
    expect(projection.radioSplits).toEqual(competitor.radioSplits);
    expect(projection).not.toHaveProperty('siNumber');
    expect(projection).not.toHaveProperty('cardSeries');
    expect(projection).not.toHaveProperty('rawReadout');
    expect(projection).not.toHaveProperty('validation');
    expect(projection).not.toHaveProperty('cardPunches');
  });

  it('projects leg durations without exposing course punch timestamps', () => {
    const withSplits: Competitor = {
      ...competitor,
      validation: {
        ...competitor.validation!,
        totalTimeLossSec: 18,
        idealTimeSec: 100,
        mistakeFreeTimeSec: 97,
        splits: [
          {
            order: 1,
            controlCode: 31,
            label: '(31)',
            status: 'OK',
            punchTimeSec: 36120,
            cumulativeSec: 115,
            legSec: 115,
            legRank: 2,
            legBehindSec: 18,
            bestLegSec: 97,
            cumulativeRank: 1,
            cumulativeBehindSec: 0,
            timeLossSec: 18,
          },
        ],
      },
    };

    expect(createPublicResultDocument('event-1', withSplits).courseSplits).toEqual([
      {
        order: 1,
        controlCode: 31,
        status: 'OK',
        legSec: 115,
        cumulativeSec: 115,
        legRank: 2,
        legBehindSec: 18,
        bestLegSec: 97,
        cumulativeRank: 1,
        cumulativeBehindSec: 0,
        timeLossSec: 18,
      },
    ]);
    expect(createPublicResultDocument('event-1', withSplits).totalTimeLossSec).toBe(18);
    expect(createPublicResultDocument('event-1', withSplits)).toMatchObject({
      idealTimeSec: 100,
      mistakeFreeTimeSec: 97,
    });
    expect(toPublicCompetitorResult(withSplits).courseSplits).toEqual([
      {
        order: 1,
        controlCode: 31,
        status: 'OK',
        legSec: 115,
        cumulativeSec: 115,
        legRank: 2,
        legBehindSec: 18,
        bestLegSec: 97,
        cumulativeRank: 1,
        cumulativeBehindSec: 0,
        timeLossSec: 18,
      },
    ]);
    expect(toPublicCompetitorResult(withSplits).totalTimeLossSec).toBe(18);
    expect(toPublicCompetitorResult(withSplits)).toMatchObject({
      idealTimeSec: 100,
      mistakeFreeTimeSec: 97,
    });
    expect(toPublicResultCompetitor(toPublicCompetitorResult(withSplits)))
      .toMatchObject({
        publicTotalTimeLossSec: 18,
        publicIdealTimeSec: 100,
        publicMistakeFreeTimeSec: 97,
        publicCourseSplits: [{ legRank: 2 }],
      });
  });

  it('calculates public split wins, estimated Bom and Bom-free times', () => {
    const makeResult = (
      id: string,
      legTimes: number[],
      runningTimeSec: number
    ) => {
      let cumulativeSec = 0;
      return {
        id,
        bib: id === 'winner' ? 1 : 2,
        fullName: id,
        club: 'Club',
        classId: 'class-1',
        status: 'OK' as const,
        allocatedStartSec: 36000,
        startTimeSec: 36000,
        finishTimeSec: 36000 + runningTimeSec,
        runningTimeSec,
        radioSplits: [],
        courseSplits: legTimes.map((legSec, index) => {
          cumulativeSec += legSec;
          return {
            order: index + 1,
            controlCode: 31 + index,
            status: 'OK' as const,
            legSec,
            cumulativeSec,
          };
        }),
      };
    };
    const analyzed = projectPublicResultAnalysis(
      [
        makeResult('winner', [100, 100], 200),
        makeResult('runner-up', [140, 100], 240),
      ],
      [
        {
          id: 'class-1',
          name: 'D21',
          courseId: 'course-1',
          allowDirectEntry: false,
          freeStart: false,
          autoMatchCourse: false,
        },
      ]
    );

    expect(analyzed[1]).toMatchObject({
      totalTimeLossSec: 20,
      idealTimeSec: 200,
      mistakeFreeTimeSec: 220,
      courseSplits: [
        { legRank: 2, timeLossSec: 20 },
        { legRank: 1, timeLossSec: 0 },
      ],
    });
    expect(
      toPublicResultCompetitor(analyzed[1]).publicCourseSplits?.filter(
        (split) => split.legRank === 1
      )
    ).toHaveLength(1);
  });

  it('parses a safe projection and adapts it without restoring private fields', () => {
    const parsed = parsePublicResultDocument(
      'runner-1',
      createPublicResultDocument('event-1', competitor)
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.allocatedStartSec).toBe(36000);

    const adapted = toPublicResultCompetitor(parsed!);
    expect(adapted.siNumber).toBe(0);
    expect(adapted.validation).toBeNull();
    expect(adapted.rawReadout).toBeNull();
    expect(adapted.cardPunches).toEqual([]);
    expect(adapted.publicCourseSplits).toEqual([]);
  });

  it('projects Rogaining score and penalty into public results', () => {
    const rogainer = {
      ...competitor,
      status: 'OK' as const,
      runningTimeSec: 10860,
      finishTimeSec: 46865,
      validation: {
        ...competitor.validation!,
        rogainingPoints: 99,
        rogainingGrossPoints: 120,
        rogainingOvertimePenalty: 21,
        rogainingOvertimeSec: 1260,
      },
    };
    const parsed = parsePublicResultDocument(
      'runner-1',
      createPublicResultDocument('event-1', rogainer)
    );

    expect(parsed).toMatchObject({
      rogainingPoints: 99,
      rogainingGrossPoints: 120,
      rogainingOvertimePenalty: 21,
      rogainingOvertimeSec: 1260,
    });
    expect(toPublicResultCompetitor(parsed!).validation).toMatchObject({
      rogainingPoints: 99,
      rogainingGrossPoints: 120,
      rogainingOvertimePenalty: 21,
      rogainingOvertimeSec: 1260,
    });
  });

  it('preserves API splits when older Firestore projections omit the split field', () => {
    const loadedResult = toPublicCompetitorResult({
      ...competitor,
      validation: {
        ...competitor.validation!,
        splits: [
          {
            order: 1,
            controlCode: 31,
            label: '(31)',
            status: 'OK',
            punchTimeSec: 36120,
            cumulativeSec: 115,
            legSec: 115,
          },
        ],
      },
    });
    const firestoreResult = parsePublicResultDocument('runner-1', {
      competitorId: 'runner-1',
      status: 'IN_FOREST',
      bib: 12,
      classId: 'class-1',
      startTimeSec: 36005,
      finishTimeSec: null,
      runningTimeSec: null,
    })!;

    expect(preservePublicCourseSplits([firestoreResult], [loadedResult])[0].courseSplits)
      .toEqual(loadedResult.courseSplits);
    expect(
      preservePublicCourseSplits(
        [{ ...firestoreResult, courseSplits: [] }],
        [loadedResult]
      )[0].courseSplits
    ).toEqual([]);
  });

  it('preserves API Bom values when a Firestore snapshot lacks the new projection fields', () => {
    const loadedResult = toPublicCompetitorResult({
    ...competitor,
    status: 'OK',
    runningTimeSec: 115,
    finishTimeSec: 36120,
    validation: {
      ...competitor.validation!,
      totalTimeLossSec: 18,
      splits: [
        {
          order: 1,
          controlCode: 31,
          label: '(31)',
          status: 'OK',
          punchTimeSec: 36120,
          cumulativeSec: 115,
          legSec: 115,
          timeLossSec: 18,
        },
      ],
    },
    });
    const staleFirestoreResult = {
    ...loadedResult,
    courseSplits: loadedResult.courseSplits?.map(
      ({ timeLossSec: _timeLossSec, ...split }) => split
    ),
    totalTimeLossSec: undefined,
    };

    const preserved = preservePublicCourseSplits(
    [staleFirestoreResult],
    [loadedResult]
    )[0];

    expect(preserved.totalTimeLossSec).toBe(18);
    expect(preserved.courseSplits?.[0].timeLossSec).toBe(18);

    const changedClass = preservePublicCourseSplits(
      [
        {
          ...staleFirestoreResult,
          classId: 'class-2',
          courseSplits: undefined,
        },
      ],
      [loadedResult]
    )[0];
    expect(changedClass.totalTimeLossSec).toBeUndefined();
    expect(changedClass.courseSplits).toBeUndefined();
  });

  it('keeps API public result rows free of SI-card and validation data', () => {
    const publicResult = toPublicCompetitorResult(competitor);

    expect(publicResult).toMatchObject({
      id: 'runner-1',
      bib: 12,
      radioSplits: competitor.radioSplits,
    });
    expect(publicResult).not.toHaveProperty('siNumber');
    expect(publicResult).not.toHaveProperty('cardSeries');
    expect(publicResult).not.toHaveProperty('rawReadout');
    expect(publicResult).not.toHaveProperty('validation');
    expect(publicResult).not.toHaveProperty('cardPunches');
  });

  it('keeps the earliest actual split for duplicate control punches', () => {
    const later = competitor.radioSplits[0];
    const earlier = { ...later, punchTimeSec: 36090 };
    expect(addPublicRadioSplit([later], earlier)).toEqual([earlier]);
  });
});
