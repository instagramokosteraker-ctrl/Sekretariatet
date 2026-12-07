import { describe, expect, it } from 'vitest';
import type { CompClass, Course, EmergencySettings } from '../types/sportident';
import { validateCompetitorReadout } from './readoutValidation';
import {
  calculateRogainingScore,
  sortRogainingResults,
} from './rogainingScoring';

const compClass: CompClass = {
  id: 'open',
  name: 'Open',
  courseId: null,
  allowDirectEntry: true,
  freeStart: true,
  autoMatchCourse: false,
};

const courses: Course[] = [
  {
    id: 'controls',
    name: 'Controls',
    lengthMeters: 0,
    climbMeters: 0,
    controls: [31, 42],
    controlDefinitions: [
      { code: 31, points: 5 },
      { code: 42, points: 7 },
    ],
  },
];

const emergency: EmergencySettings = {
  brokenControls: [],
  controlTimeOffsets: {},
};

describe('Rogaining scoring', () => {
  it('awards configured points once per unique control regardless of order', () => {
    const result = validateCompetitorReadout(
      compClass,
      courses,
      0,
      181,
      [
        { code: 42, timeSec: 30 },
        { code: 31, timeSec: 60 },
        { code: 42, timeSec: 90 },
      ],
      emergency,
      {
        format: 'ROGAINING',
        rogainingMaxTimeSec: 180,
        rogainingPenaltyPerMin: 1,
      }
    );

    expect(result.rogainingGrossPoints).toBe(12);
    expect(result.rogainingOvertimePenalty).toBe(1);
    expect(result.rogainingPoints).toBe(11);
    expect(result.splits.map((split) => split.controlCode)).toEqual([42, 31, 999]);
    expect(result.extraControls).toEqual([{ code: 42, timeSec: 90 }]);
  });

  it('uses the class time limit, penalty, and assigned control pool', () => {
    const result = validateCompetitorReadout(
      {
        ...compClass,
        classFormat: 'ROGAINING',
        courseId: 'class-a-course',
        rogainingMaxTimeSec: 120,
        rogainingPenaltyPerMin: 2,
      },
      [
        {
          ...courses[0],
          id: 'class-b-course',
          controls: [31, 42],
          controlDefinitions: [
            { code: 31, points: 99 },
            { code: 42, points: 7 },
          ],
        },
        {
          ...courses[0],
          id: 'class-a-course',
          controls: [31],
          controlDefinitions: [{ code: 31, points: 5 }],
        },
      ],
      0,
      241,
      [
        { code: 31, timeSec: 30 },
        { code: 42, timeSec: 60 },
      ],
      emergency,
      {
        format: 'ROGAINING',
        rogainingMaxTimeSec: 180,
        rogainingPenaltyPerMin: 1,
      }
    );

    expect(result.rogainingGrossPoints).toBe(5);
    expect(result.rogainingOvertimePenalty).toBe(6);
    expect(result.rogainingPoints).toBe(-1);
    expect(result.extraControls).toEqual([{ code: 42, timeSec: 60 }]);
  });

  it('ranks by score first and elapsed time second', () => {
    const competitors = [
      { id: 'fast-lower', points: 9, time: 100 },
      { id: 'slow-higher', points: 10, time: 120 },
      { id: 'fast-higher', points: 10, time: 90 },
    ];

    expect(
      sortRogainingResults(
        competitors,
        (competitor) => competitor.points,
        (competitor) => competitor.time
      ).map((competitor) => competitor.id)
    ).toEqual(['fast-higher', 'slow-higher', 'fast-lower']);
  });

  it('deducts a penalty for every started overtime minute', () => {
    expect(calculateRogainingScore(15, 241, 180, 2)).toMatchObject({
      grossPoints: 15,
      penaltyPoints: 4,
      points: 11,
      overtimeSec: 61,
    });
  });
});
