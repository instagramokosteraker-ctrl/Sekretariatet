import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CompClass, Course } from '../types/sportident';
import type { CompetitorWithOptionalEffectiveStatus } from '../utils/effectiveRunnerStatus';
import { RunnerSplitCardModal } from './RunnerSplitCardModal';

const compClass: CompClass = {
  id: 'class-1',
  name: 'D21',
  courseId: 'course-1',
  allowDirectEntry: false,
  freeStart: false,
  autoMatchCourse: false,
};

const course: Course = {
  id: 'course-1',
  name: 'Bana 1',
  lengthMeters: 3000,
  climbMeters: 50,
  controls: [31, 32],
};

const runner: CompetitorWithOptionalEffectiveStatus = {
  id: 'runner-1',
  bib: 1,
  fullName: 'Runner One',
  club: 'Club',
  classId: 'class-1',
  siNumber: 0,
  cardSeries: 'SI-Card 10',
  isRentalCard: false,
  rentalReturned: false,
  status: 'OK',
  effectiveStatus: 'OK',
  allocatedStartSec: 36000,
  checkTimeSec: null,
  startTimeSec: 36000,
  finishTimeSec: 36240,
  runningTimeSec: 240,
  lastSeenControl: null,
  lastSeenTimeSec: null,
  readoutAt: null,
  radioSplits: [],
  cardPunches: [],
  validation: null,
  publicTotalTimeLossSec: 20,
  publicIdealTimeSec: 200,
  publicMistakeFreeTimeSec: 220,
  publicCourseSplits: [
    {
      order: 1,
      controlCode: 31,
      status: 'OK',
      legSec: 140,
      cumulativeSec: 140,
      legRank: 2,
      legBehindSec: 40,
      bestLegSec: 100,
      timeLossSec: 20,
    },
    {
      order: 2,
      controlCode: 32,
      status: 'OK',
      legSec: 100,
      cumulativeSec: 240,
      legRank: 1,
      legBehindSec: 0,
      bestLegSec: 100,
      timeLossSec: 0,
    },
  ],
};

describe('RunnerSplitCardModal', () => {
  it('shows projected Bom, mistake-free time, ideal time and split wins', () => {
    const markup = renderToStaticMarkup(
      <RunnerSplitCardModal
        runner={runner}
        compClass={compClass}
        course={course}
        classCompetitors={[runner]}
        showSiNumber={false}
        onClose={() => {}}
      />
    );

    expect(markup).toContain('max-w-[calc(100vw_-_3.25rem)]');
    expect(markup).toContain('+00:20');
    expect(markup).toContain('03:40');
    expect(markup).toContain('Idealtid 03:20');
    expect(markup).toContain('1 st');
  });

  it('shows the same analysis from readout validation in the secretariat view', () => {
    const secretariatRunner: CompetitorWithOptionalEffectiveStatus = {
      ...runner,
      publicTotalTimeLossSec: undefined,
      publicIdealTimeSec: undefined,
      publicMistakeFreeTimeSec: undefined,
      publicCourseSplits: undefined,
      validation: {
        ok: true,
        matchedCourseId: 'course-1',
        matchedCourseName: 'Bana 1',
        missingControls: [],
        extraControls: [],
        totalTimeLossSec: 40,
        idealTimeSec: 180,
        mistakeFreeTimeSec: 200,
        splits: [
          {
            order: 1,
            controlCode: 31,
            label: '(31)',
            status: 'OK',
            punchTimeSec: 36140,
            cumulativeSec: 140,
            legSec: 140,
            legRank: 2,
            timeLossSec: 40,
          },
          {
            order: 2,
            controlCode: 32,
            label: '(32)',
            status: 'OK',
            punchTimeSec: 36240,
            cumulativeSec: 240,
            legSec: 100,
            legRank: 1,
          },
        ],
      },
    };
    const markup = renderToStaticMarkup(
      <RunnerSplitCardModal
        runner={secretariatRunner}
        compClass={compClass}
        course={course}
        classCompetitors={[secretariatRunner]}
        onClose={() => {}}
      />
    );

    expect(markup).toContain('+00:40');
    expect(markup).toContain('03:20');
    expect(markup).toContain('Idealtid 03:00');
    expect(markup).toContain('1 st');
  });
});
