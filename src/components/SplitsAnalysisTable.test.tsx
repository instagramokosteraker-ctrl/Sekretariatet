import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CompClass, Course } from '../types/sportident';
import type { CompetitorWithEffectiveStatus } from '../utils/effectiveRunnerStatus';
import { SplitsAnalysisTable } from './SplitsAnalysisTable';

const courses: Course[] = [
  { id: 'orange-1', name: 'Orange 1', lengthMeters: 4000, climbMeters: 0, controls: [31, 35] },
  { id: 'orange-2', name: 'Orange 2', lengthMeters: 4200, climbMeters: 0, controls: [31, 36] },
];

const forkedClass: CompClass = {
  id: 'orange',
  name: 'Orange',
  courseId: 'orange-1',
  classFormat: 'FORKED',
  forkCourseIds: ['orange-1', 'orange-2'],
  allowDirectEntry: true,
  freeStart: false,
  autoMatchCourse: true,
};

const runner: CompetitorWithEffectiveStatus = {
  id: 'runner-1',
  bib: 1,
  fullName: 'Test Runner',
  club: 'Test Club',
  classId: 'orange',
  siNumber: 123456,
  cardSeries: 'SI-Card 9',
  isRentalCard: false,
  rentalReturned: false,
  status: 'OK',
  effectiveStatus: 'OK',
  allocatedStartSec: 36000,
  checkTimeSec: null,
  startTimeSec: 36000,
  finishTimeSec: 39600,
  runningTimeSec: 3600,
  lastSeenControl: null,
  lastSeenTimeSec: null,
  readoutAt: '2026-12-03T10:00:00.000Z',
  radioSplits: [],
  cardPunches: [],
  validation: {
    ok: true,
    matchedCourseId: 'orange-1',
    matchedCourseName: 'Orange 1',
    missingControls: [],
    extraControls: [],
    splits: [
      {
        order: 1,
        controlCode: 31,
        label: '(31)',
        status: 'OK',
        punchTimeSec: 36300,
        cumulativeSec: 300,
        legSec: 300,
      },
      {
        order: 2,
        controlCode: 35,
        label: '(35)',
        status: 'OK',
        punchTimeSec: 36600,
        cumulativeSec: 600,
        legSec: 300,
      },
    ],
  },
};

describe('SplitsAnalysisTable', () => {
  it('shows fork controls and each runner’s elapsed passage times in detailed view', () => {
    const markup = renderToStaticMarkup(
      <SplitsAnalysisTable
        classes={[forkedClass]}
        courses={courses}
        competitors={[runner]}
        selectedClassId="ALL"
        onSelectClassId={() => {}}
        detailedView
      />
    );

    expect(markup).toContain('(31)');
    expect(markup).toContain('(35)');
    expect(markup).toContain('(36)');
    expect(markup).toContain('5:00');
    expect(markup).toContain('10:00');
    expect(markup).toContain('Orange 1');
  });

  it('leaves controls from other variants blank instead of marking them missing', () => {
    const otherVariantRunner: CompetitorWithEffectiveStatus = {
      ...runner,
      validation: {
        ok: true,
        matchedCourseId: 'orange-2',
        matchedCourseName: 'Orange 2',
        missingControls: [],
        extraControls: [],
        splits: [
          {
            order: 1,
            controlCode: 31,
            label: '(31)',
            status: 'OK',
            punchTimeSec: 36300,
            cumulativeSec: 300,
            legSec: 300,
          },
          {
            order: 2,
            controlCode: 36,
            label: '(36)',
            status: 'OK',
            punchTimeSec: 36600,
            cumulativeSec: 600,
            legSec: 300,
          },
        ],
      },
    };
    const markup = renderToStaticMarkup(
      <SplitsAnalysisTable
        classes={[forkedClass]}
        courses={courses}
        competitors={[otherVariantRunner]}
        selectedClassId="ALL"
        onSelectClassId={() => {}}
        detailedView
      />
    );

    expect(markup).toContain('(35)');
    expect(markup).toContain('Orange 2');
    expect(markup).not.toContain('Saknas');
  });
});
