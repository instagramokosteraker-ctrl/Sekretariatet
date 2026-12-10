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
  it('uses the same result-view controls in both secretariat and public layouts', () => {
    const standardClass: CompClass = {
      ...forkedClass,
      classFormat: undefined,
      forkCourseIds: undefined,
      courseId: 'orange-1',
    };
    const markup = renderToStaticMarkup(
      <SplitsAnalysisTable
        classes={[standardClass]}
        courses={courses}
        competitors={[runner]}
        selectedClassId="ALL"
        onSelectClassId={() => {}}
        showViewModeControls
      />
    );

    expect(markup).toContain('Förenklad vy');
    expect(markup).toContain('Sträcka &amp; bom');
  });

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
    expect(markup).toContain('Spurt');
    expect(markup).toContain(
      'Sortera Orange efter spurt från sista kontrollen till mål'
    );
    expect(markup).toContain('5:00');
    expect(markup).toContain('10:00');
    expect(markup).toContain('Orange 1');
  });

  it('sizes each stacked class table to its own control count', () => {
    const classes: CompClass[] = [
      {
        ...forkedClass,
        id: 'long',
        name: 'Long',
        classFormat: undefined,
        forkCourseIds: undefined,
        courseId: 'long-course',
      },
      {
        ...forkedClass,
        id: 'short',
        name: 'Short',
        classFormat: undefined,
        forkCourseIds: undefined,
        courseId: 'short-course',
      },
    ];
    const classCourses: Course[] = [
      { id: 'long-course', name: 'Long', lengthMeters: 5000, climbMeters: 0, controls: [31, 32, 33, 34] },
      { id: 'short-course', name: 'Short', lengthMeters: 2000, climbMeters: 0, controls: [31] },
    ];
    const markup = renderToStaticMarkup(
      <SplitsAnalysisTable
        classes={classes}
        courses={classCourses}
        competitors={[
          { ...runner, id: 'long-runner', classId: 'long' },
          { ...runner, id: 'short-runner', classId: 'short' },
        ]}
        selectedClassId="ALL"
        onSelectClassId={() => {}}
        detailedView
      />
    );
    const shortHeader = markup.indexOf('>Short</h3>');
    const shortTableStart = markup.indexOf('<table', shortHeader);
    const shortTableEnd = markup.indexOf('</table>', shortTableStart);
    const shortTable = markup.slice(shortTableStart, shortTableEnd);

    expect(shortTable.match(/<col(?:\s|>)/g)).toHaveLength(8);
    expect(shortTable).toContain('w-max table-fixed');
    expect(shortTable).toContain('w-20 sm:w-24');
    expect(shortTable).not.toContain('min-w-full');
  });

  it('fills available width in simplified view while keeping time last', () => {
    const standardClass: CompClass = {
      ...forkedClass,
      classFormat: undefined,
      forkCourseIds: undefined,
      courseId: 'orange-1',
    };
    const markup = renderToStaticMarkup(
      <SplitsAnalysisTable
        classes={[standardClass]}
        courses={courses}
        competitors={[runner]}
        selectedClassId="ALL"
        onSelectClassId={() => {}}
      />
    );
    const tableStart = markup.indexOf('<table');
    const tableEnd = markup.indexOf('</table>', tableStart);
    const table = markup.slice(tableStart, tableEnd);
    const header = table.slice(table.indexOf('<thead>'), table.indexOf('</thead>'));

    expect(table).toContain('min-w-full');
    expect(header).not.toContain('Spurt');
    expect(header.indexOf('>Tid<')).toBeGreaterThan(header.indexOf('>Start</th>'));
    expect(header.indexOf('>Tid<')).toBe(header.lastIndexOf('>Tid<'));
  });

  it('shows projected public course-leg times without a private validation object', () => {
    const standardClass: CompClass = {
      ...forkedClass,
      classFormat: undefined,
      forkCourseIds: undefined,
      courseId: 'orange-1',
    };
    const publicRunner: CompetitorWithEffectiveStatus = {
      ...runner,
      validation: null,
      publicTotalTimeLossSec: 43,
      publicCourseSplits: [
        {
          order: 1,
          controlCode: 31,
          status: 'OK',
          legSec: 300,
          cumulativeSec: 300,
          timeLossSec: 18,
        },
        { order: 2, controlCode: 35, status: 'OK', legSec: 420, cumulativeSec: 720 },
        { order: 3, controlCode: 999, status: 'OK', legSec: 2880, cumulativeSec: 3600 },
      ],
    };
    const markup = renderToStaticMarkup(
      <SplitsAnalysisTable
        classes={[standardClass]}
        courses={courses}
        competitors={[publicRunner]}
        selectedClassId="ALL"
        onSelectClassId={() => {}}
        detailedView
      />
    );

    expect(markup).toContain('05:00');
    expect(markup).toContain('07:00');
    expect(markup).toContain('12:00');
    expect(markup).toContain('Spurt');
    expect(markup).toContain('48:00');
    expect(markup.replace(/<[^>]*>/g, '')).toContain(
      '48:00 (1)1:00:00 (1)'
    );
    expect(markup).toContain('+00:43');
    expect(markup).toContain('+00:18 bom');
    expect(markup).toContain(
      '<span class="text-amber-700 dark:text-amber-400">+00:43</span>'
    );
    expect(markup).toContain(
      '<span class="ml-1 text-[10px] text-amber-700 dark:text-amber-400">+00:18 bom</span>'
    );
    expect(markup).toContain(
      'leading-4 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap align-top'
    );
    expect(markup.replace(/<[^>]*>/g, '')).toContain(
      '05:00 (1)+00:18 bom05:00 (1)'
    );
    expect(markup).not.toContain('bg-emerald-50/50');
  });

  it('keeps the top three leg-time colors without bolding the times', () => {
    const rankedRunners: CompetitorWithEffectiveStatus[] = [300, 330, 360].map(
      (legSec, index) => ({
        ...runner,
        id: `ranked-runner-${index + 1}`,
        fullName: `Ranked Runner ${index + 1}`,
        validation: null,
        publicCourseSplits: [
          {
            order: 1,
            controlCode: 31,
            status: 'OK',
            legSec,
            cumulativeSec: legSec,
          },
          {
            order: 2,
            controlCode: 35,
            status: 'OK',
            legSec: 300,
            cumulativeSec: legSec + 300,
          },
        ],
      })
    );
    const markup = renderToStaticMarkup(
      <SplitsAnalysisTable
        classes={[
          {
            ...forkedClass,
            classFormat: undefined,
            forkCourseIds: undefined,
            courseId: 'orange-1',
          },
        ]}
        courses={courses}
        competitors={rankedRunners}
        selectedClassId="ALL"
        onSelectClassId={() => {}}
        detailedView
      />
    );

    expect(markup).toContain(
      '<span class="text-red-600 dark:text-red-400">05:00</span>'
    );
    expect(markup).toContain(
      '<span class="text-blue-600 dark:text-blue-400">05:30</span>'
    );
    expect(markup).toContain(
      '<span class="text-green-600 dark:text-green-400">06:00</span>'
    );
    expect(markup).toContain(
      '<span class="text-red-600 dark:text-red-400">(1)</span>'
    );
    expect(markup).toContain(
      '<span class="text-blue-600 dark:text-blue-400">(2)</span>'
    );
    expect(markup).toContain(
      '<span class="text-green-600 dark:text-green-400">(3)</span>'
    );
    expect(markup).toContain(
      'w-8 text-center font-mono tabular-nums text-slate-800 dark:text-slate-200'
    );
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

  it('orders fork control columns to preserve the variants’ sequence order', () => {
    const makeCourse = (id: string, controls: number[]): Course => ({
      id,
      name: id,
      lengthMeters: 5000,
      climbMeters: 0,
      controls,
    });
    const blackCourses = [
      makeCourse('svart-ace', [131, 133, 134, 132, 136, 137, 139, 138, 142, 141]),
      makeCourse('svart-bce', [131, 135, 134, 132, 136, 137, 139, 138, 142, 141]),
      makeCourse('svart-bde', [131, 135, 134, 132, 136, 137, 140, 138, 142, 141]),
    ];
    const blackClass: CompClass = {
      ...forkedClass,
      id: 'svart',
      name: 'Svart',
      courseId: 'svart-ace',
      forkCourseIds: blackCourses.map((course) => course.id),
    };
    const blackRunner: CompetitorWithEffectiveStatus = {
      ...runner,
      classId: 'svart',
      validation: {
        ok: true,
        matchedCourseId: 'svart-bce',
        matchedCourseName: 'Svart BCE',
        missingControls: [],
        extraControls: [],
        splits: blackCourses[1].controls.map((controlCode, index) => ({
          order: index + 1,
          controlCode,
          label: `(${controlCode})`,
          status: 'OK',
          punchTimeSec: 36300 + index * 300,
          cumulativeSec: 300 + index * 300,
          legSec: 300,
        })),
      },
    };
    const markup = renderToStaticMarkup(
      <SplitsAnalysisTable
        classes={[blackClass]}
        courses={blackCourses}
        competitors={[blackRunner]}
        selectedClassId="ALL"
        onSelectClassId={() => {}}
        detailedView
      />
    );
    const controlOrder = [131, 135, 133, 134, 132, 136, 137, 140, 139, 138, 142, 141];
    const headerPositions = controlOrder.map((code) =>
      markup.indexOf(`>(${code})</span>`)
    );

    expect(headerPositions.every((position) => position >= 0)).toBe(true);
    expect(headerPositions).toEqual([...headerPositions].sort((a, b) => a - b));
  });
});
