import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownUp, ChevronDown, ChevronUp, Zap } from 'lucide-react';
import type {
  CompClass,
  CompetitionFormat,
  Course,
  SIStation,
  SplitLegResult,
} from '../types/sportident';
import type { CompetitorWithEffectiveStatus } from '../utils/effectiveRunnerStatus';
import {
  formatDurationMmSs,
  formatSecondsAsClock,
} from '../services/sportidentProtocol';
import {
  getResultListPlacementLabel,
  getResultListTimeLabel,
  sortCompetitorsByResult,
  type ResultSortMode,
} from '../utils/resultSorting';
import { getLivePassageProgress } from '../utils/livePassage';
import { updatePublicResultEventSnapshots } from '../utils/publicResultEventUpdates';
import { sortRogainingResults } from '../utils/rogainingScoring';
import {
  calculateSkinkloppetDiff,
  sortSkinkloppetResults,
} from '../utils/skinkloppetScoring';
import { RunnerStatusIndicator } from './StatusLabels';
import { RunnerSplitCardModal } from './RunnerSplitCardModal';

function getPlacementClass(rank: number | null | undefined): string {
  if (rank === 1) return 'text-red-600 dark:text-red-400';
  if (rank === 2) return 'text-blue-600 dark:text-blue-400';
  if (rank === 3) return 'text-green-600 dark:text-green-400';
  return 'text-slate-500 dark:text-slate-400';
}

function getPlacementColorClass(rank: number | null | undefined): string {
  if (rank === 1) return 'text-red-600 dark:text-red-400';
  if (rank === 2) return 'text-blue-600 dark:text-blue-400';
  if (rank === 3) return 'text-green-600 dark:text-green-400';
  return '';
}

function getPlacementTimeClass(rank: number | null | undefined): string {
  return getPlacementColorClass(rank);
}

function formatSignedDuration(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '—';
  return `${sec >= 0 ? '+' : '−'}${formatDurationMmSs(Math.abs(sec))}`;
}

function getCourseSplit(
  runner: CompetitorWithEffectiveStatus,
  controlCode: number,
  order: number
): Partial<SplitLegResult> | undefined {
  const publicSplit = runner.publicCourseSplits?.find(
    (split) => split.controlCode === controlCode
  );
  if (publicSplit) {
    return {
      ...publicSplit,
      label: `(${controlCode})`,
      punchTimeSec: null,
    };
  }
  return runner.validation?.splits.find(
    (split) => split.order === order || split.controlCode === controlCode
  );
}

function rankTimes<T>(
  results: T[],
  getRunnerId: (result: T) => string,
  getTime: (result: T) => number | null
): Map<string, number> {
  const timedResults = results.flatMap((result) => {
    const time = getTime(result);
    return time === null || Number.isNaN(time)
      ? []
      : [{ runnerId: getRunnerId(result), time }];
  });
  timedResults.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));

  const ranks = new Map<string, number>();
  let rank = 0;
  for (let index = 0; index < timedResults.length; index += 1) {
    const current = timedResults[index];
    if (index === 0 || current.time !== timedResults[index - 1].time) {
      rank = index + 1;
    }
    ranks.set(current.runnerId, rank);
  }

  for (const result of results) {
    if (Number.isNaN(getTime(result))) {
      ranks.set(getRunnerId(result), 1);
    }
  }

  return ranks;
}

function getForkedControlOrder(courses: Course[]): number[] {
  const primaryOrder = new Map(
    (courses[0]?.controls ?? []).map((code, index) => [code, index])
  );
  const firstSeenOrder = new Map<number, number>();
  const earliestPosition = new Map<number, number>();
  const successors = new Map<number, Set<number>>();
  const indegree = new Map<number, number>();

  courses.forEach((course) => {
    course.controls.forEach((code, index) => {
      if (!firstSeenOrder.has(code)) firstSeenOrder.set(code, firstSeenOrder.size);
      const currentPosition = earliestPosition.get(code);
      if (currentPosition === undefined || index < currentPosition) {
        earliestPosition.set(code, index);
      }
      if (!successors.has(code)) successors.set(code, new Set());
      if (!indegree.has(code)) indegree.set(code, 0);

      const previousCode = course.controls[index - 1];
      if (previousCode === undefined || previousCode === code) return;
      const previousSuccessors = successors.get(previousCode) ?? new Set<number>();
      if (!successors.has(previousCode)) successors.set(previousCode, previousSuccessors);
      if (!indegree.has(previousCode)) indegree.set(previousCode, 0);
      if (!previousSuccessors.has(code)) {
        previousSuccessors.add(code);
        indegree.set(code, (indegree.get(code) ?? 0) + 1);
      }
    });
  });

  const compareControls = (a: number, b: number) => {
    const positionA = primaryOrder.get(a) ?? earliestPosition.get(a) ?? 0;
    const positionB = primaryOrder.get(b) ?? earliestPosition.get(b) ?? 0;
    if (positionA !== positionB) return positionA - positionB;
    const alternateOrder = Number(primaryOrder.has(a)) - Number(primaryOrder.has(b));
    if (alternateOrder !== 0) return alternateOrder;
    return (firstSeenOrder.get(a) ?? 0) - (firstSeenOrder.get(b) ?? 0);
  };

  const remaining = new Set(successors.keys());
  const ordered: number[] = [];
  while (remaining.size > 0) {
    const next = [...remaining]
      .filter((code) => indegree.get(code) === 0)
      .sort(compareControls)[0];
    if (next === undefined) {
      ordered.push(...[...remaining].sort(compareControls));
      break;
    }

    ordered.push(next);
    remaining.delete(next);
    for (const successor of successors.get(next) ?? []) {
      indegree.set(successor, (indegree.get(successor) ?? 0) - 1);
    }
  }

  return ordered;
}

interface SplitsAnalysisTableProps {
  classes: CompClass[];
  classFilterOptions?: CompClass[];
  courses: Course[];
  competitionDate?: string;
  competitionFormat?: CompetitionFormat;
  rogainingMaxTimeSec?: number;
  competitors: CompetitorWithEffectiveStatus[];
  selectedClassId: string;
  onSelectClassId: (id: string) => void;
  classFilterExtra?: React.ReactNode;
  onSelectClub?: (clubName: string) => void;
  onInspectRunner?: (runner: CompetitorWithEffectiveStatus) => void;
  detailedView?: boolean;
  onDetailedViewChange?: (value: boolean) => void;
  showViewModeControls?: boolean;
  liveUpdates?: boolean;
  liveUpdateScope?: string;
  radioControls?: Pick<
    SIStation,
    'stationCode' | 'name' | 'stationFunction' | 'active'
  >[];
}

export function SplitsAnalysisTable({
  classes,
  classFilterOptions = classes,
  courses,
  competitionDate,
  competitionFormat,
  rogainingMaxTimeSec,
  competitors,
  selectedClassId,
  onSelectClassId,
  classFilterExtra,
  onSelectClub,
  onInspectRunner,
  detailedView: controlledDetailedView,
  onDetailedViewChange,
  showViewModeControls = true,
  liveUpdates = false,
  liveUpdateScope,
  radioControls = [],
}: SplitsAnalysisTableProps) {
  const [localDetailedView, setLocalDetailedView] = useState(false);
  const detailedView = controlledDetailedView ?? localDetailedView;
  const [sortByClass, setSortByClass] = useState<Record<string, ResultSortMode>>({});
  const previousDetailedViewRef = useRef(detailedView);
  const [expandedRunnerId, setExpandedRunnerId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const previousCompetitorsRef = useRef<Map<string, string> | null>(null);
  const updatedCompetitorsRef = useRef<Map<string, number>>(new Map());
  const liveScopeRef = useRef(liveUpdateScope);

  useEffect(() => {
    if (
      controlledDetailedView !== undefined &&
      previousDetailedViewRef.current &&
      !detailedView
    ) {
      setSortByClass({});
    }
    previousDetailedViewRef.current = detailedView;
  }, [controlledDetailedView, detailedView]);

  useEffect(() => {
    if (!liveUpdates) return;

    if (liveScopeRef.current !== liveUpdateScope) {
      liveScopeRef.current = liveUpdateScope;
      previousCompetitorsRef.current = null;
      updatedCompetitorsRef.current.clear();
    }

    const { snapshots, updatedIds } = updatePublicResultEventSnapshots(
      previousCompetitorsRef.current,
      competitors
    );
    const updatedAt = Date.now();
    updatedIds.forEach((competitorId) => {
      updatedCompetitorsRef.current.set(competitorId, updatedAt);
    });
    previousCompetitorsRef.current = snapshots;
  }, [competitors, liveUpdateScope, liveUpdates]);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      const currentTime = Date.now();
      updatedCompetitorsRef.current.forEach((updatedAt, competitorId) => {
        if (currentTime - updatedAt >= 20000) {
          updatedCompetitorsRef.current.delete(competitorId);
        }
      });
      setNowMs(currentTime);
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, []);

  const visibleClasses = useMemo(
    () =>
      selectedClassId === 'ALL'
        ? classes
        : classes.filter((c) => c.id === selectedClassId),
    [classes, selectedClassId]
  );

  const toggleClassSort = (classId: string, nextMode: ResultSortMode) => {
    setSortByClass((prev) => {
      const currentMode = prev[classId] ?? { kind: 'default' };
      const isSameMode =
        currentMode.kind === nextMode.kind &&
        (currentMode.kind === 'radio'
          ? nextMode.kind === 'radio' &&
            currentMode.controlCode === nextMode.controlCode
          : currentMode.kind === 'ordinary'
            ? nextMode.kind === 'ordinary' && currentMode.order === nextMode.order
            : true);
      return {
        ...prev,
        [classId]: isSameMode ? { kind: 'default' } : nextMode,
      };
    });
  };

  const viewTabClass = (selected: boolean) =>
    `px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
      selected
        ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
    }`;
  const changeDetailedView = (value: boolean) => {
    if (controlledDetailedView === undefined) setLocalDetailedView(value);
    onDetailedViewChange?.(value);
    if (!value) setSortByClass({});
  };
  const hasCustomSort = Object.values(sortByClass).some(
    (mode) => mode.kind !== 'default'
  );
  const hasOrienteeringClassInView =
    competitionFormat !== 'ROGAINING' &&
    (selectedClassId === 'ALL'
      ? classes.some((compClass) => compClass.classFormat !== 'ROGAINING')
      : classes.some(
          (compClass) =>
            compClass.id === selectedClassId &&
            compClass.classFormat !== 'ROGAINING'
        ));

  return (
    <div className="space-y-3">
      {/* Filter & Analysis Mode Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg w-fit">
            <button
              type="button"
              onClick={() => onSelectClassId('ALL')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                selectedClassId === 'ALL'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Alla klasser
            </button>
            {classFilterOptions.map((cls) => (
              <button
                key={cls.id}
                type="button"
                onClick={() => onSelectClassId(cls.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  selectedClassId === cls.id
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {cls.name}
              </button>
            ))}
          </div>
          {classFilterExtra}
        </div>
        <div className="flex items-center gap-2">
          {showViewModeControls && hasOrienteeringClassInView && (
            <div
              className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg w-fit"
              role="tablist"
              aria-label="Resultatvy"
            >
              <button
                type="button"
                role="tab"
                aria-selected={!detailedView}
                onClick={() => changeDetailedView(false)}
                className={viewTabClass(!detailedView)}
              >
                Förenklad vy
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={detailedView}
                onClick={() => changeDetailedView(true)}
                className={viewTabClass(detailedView)}
              >
                Sträcka & bom
              </button>
            </div>
          )}
          {hasCustomSort && (
            <button
              type="button"
              onClick={() => setSortByClass({})}
              className="text-xs font-medium text-red-600 hover:underline dark:text-red-400"
            >
              Återställ ordning
            </button>
          )}
        </div>
      </div>

      {/* Per-Class Split Tables */}
      <div className="space-y-3">
        {visibleClasses.length === 0 ? (
          <div className="p-4 text-center text-xs text-slate-500">
            Inga löpare matchar valt klass- och klubbfilter.
          </div>
        ) : visibleClasses.map((cls) => {
          const isRogaining =
            competitionFormat === 'ROGAINING' || cls.classFormat === 'ROGAINING';
          const isSkinkloppet = competitionFormat === 'SKINKLOPPET';
          const isForked =
            cls.classFormat === 'FORKED' && !isSkinkloppet;
          const course = courses.find((c) => c.id === cls.courseId) ?? null;
          const listedForkCourses = courses.filter((item) =>
            (cls.forkCourseIds ?? []).includes(item.id)
          );
          const forkCourses =
            listedForkCourses.length > 0 ? listedForkCourses : courses;
          const classControlCodes = isForked
            ? getForkedControlOrder(forkCourses)
            : course?.controls ?? [];
          const controlOrder = new Map(
            classControlCodes.map((code, index) => [code, index])
          );
          const inClass = competitors.filter((c) => c.classId === cls.id);
          const configuredRadioControls = radioControls
            .filter(
              (station) =>
                station.active &&
                (station.stationFunction === 'RADIO' ||
                  station.stationFunction === 'PREWARNING') &&
                classControlCodes.includes(station.stationCode)
            )
            .sort(
              (a, b) =>
                (controlOrder.get(a.stationCode) ?? 0) -
                (controlOrder.get(b.stationCode) ?? 0)
            );
          const radioControlCodes = new Set([
            ...configuredRadioControls.map((station) => station.stationCode),
            ...inClass.flatMap((competitor) =>
              competitor.radioSplits.map((split) => split.controlCode)
            ),
          ].sort((a, b) => {
            const orderA = controlOrder.get(a) ?? -1;
            const orderB = controlOrder.get(b) ?? -1;
            return (orderA < 0 ? Number.MAX_SAFE_INTEGER : orderA) -
              (orderB < 0 ? Number.MAX_SAFE_INTEGER : orderB);
          }));

          const officialFinishers = inClass.filter(
            (competitor) => competitor.effectiveStatus === 'OK'
          );
          const officialTimed = isRogaining
            ? sortRogainingResults(
                officialFinishers,
                (competitor) => competitor.validation?.rogainingPoints,
                (competitor) => competitor.runningTimeSec
              )
            : competitionFormat === 'SKINKLOPPET'
              ? sortSkinkloppetResults(
                  officialFinishers,
                  (competitor) => competitor.guessedTimeSec,
                  (competitor) => competitor.runningTimeSec
                )
            : officialFinishers.sort(
                (a, b) => (a.runningTimeSec ?? 999999) - (b.runningTimeSec ?? 999999)
              );

          const leaderSec =
            officialTimed.find((runner) => runner.runningTimeSec !== null)
              ?.runningTimeSec ?? null;
          const idealSec =
            !isRogaining && !isForked
              ? officialTimed.find((r) => r.validation?.idealTimeSec)?.validation
                  ?.idealTimeSec ?? null
              : null;
          const winnerVsIdeal =
            leaderSec !== null && idealSec !== null ? leaderSec - idealSec : null;

          const sortMode = sortByClass[cls.id] ?? { kind: 'default' as const };

          const legColumns: { order: number; code: number; label: string; bestLegSec: number | null }[] =
            !isRogaining && !isSkinkloppet && (course || isForked)
              ? [
                  ...classControlCodes.map((ctrl, idx) => {
                    const order = idx + 1;
                    const best =
                      !isForked
                        ? officialTimed
                            .map((r) =>
                              getCourseSplit(r, ctrl, order)?.bestLegSec
                            )
                            .find((v) => v !== null && v !== undefined) ?? null
                        : null;
                    return {
                      order,
                      code: ctrl,
                      label: `(${ctrl})`,
                      bestLegSec: best,
                    };
                  }),
                  {
                    order: classControlCodes.length + 1,
                    code: 999,
                    label: 'Spurt',
                    bestLegSec:
                      officialTimed
                        .map((r) =>
                          getCourseSplit(
                            r,
                            999,
                            classControlCodes.length + 1
                          )?.bestLegSec
                        )
                        .find((value) => value !== null && value !== undefined) ??
                      null,
                  },
                ]
              : [];
          const visibleLegColumns = detailedView
            ? legColumns
            : legColumns.filter((col) => radioControlCodes.has(col.code));

          let displayRows = sortCompetitorsByResult(
            inClass,
            officialTimed.map((runner) => runner.id),
            sortMode,
            {
              radioControlCodes: [...radioControlCodes],
              nowMs,
              competitionDate,
            }
          );
          if (isSkinkloppet) {
            displayRows = sortSkinkloppetResults(
              inClass,
              (runner) => runner.guessedTimeSec,
              (runner) => runner.runningTimeSec
            );
          }

          const controlResults = new Map<
            number,
            Map<
              string,
              {
                legSec: number | null;
                cumulativeSec: number | null;
                cumulativeDiffSec: number | null;
                bestCumulativeSec: number | null;
                legRank: number | null;
                cumulativeRank: number | null;
              }
            >
          >();
          for (const col of isForked ? [] : legColumns) {
            const results = inClass.map((runner) => {
              const split = getCourseSplit(runner, col.code, col.order);
              const radioSplit = runner.radioSplits.find(
                (item) => item.controlCode === col.code
              );
              const cumulativeSec =
                radioSplit?.runningTimeSec ?? split?.cumulativeSec ?? null;
              const previousCode = course?.controls[col.order - 2];
              const previousSplit = previousCode
                ? getCourseSplit(
                    runner,
                    previousCode,
                    course?.controls.indexOf(previousCode) ?? -1
                  )
                : undefined;
              const previousRadioSplit = previousCode
                ? runner.radioSplits.find(
                    (item) => item.controlCode === previousCode
                  )
                : undefined;
              const previousCumulativeSec =
                previousRadioSplit?.runningTimeSec ??
                previousSplit?.cumulativeSec ??
                0;
              const legSec =
                split?.legSec ??
                (radioSplit && cumulativeSec !== null
                  ? cumulativeSec - previousCumulativeSec
                  : null);
              return { runner, legSec, cumulativeSec };
            });
            const legRanks = rankTimes(
              results,
              (result) => result.runner.id,
              (result) => result.legSec
            );
            const cumulativeRanks = rankTimes(
              results,
              (result) => result.runner.id,
              (result) => result.cumulativeSec
            );
            const bestCumulativeSec = results.reduce<number | null>(
              (best, result) =>
                result.cumulativeSec !== null &&
                (best === null || result.cumulativeSec < best)
                  ? result.cumulativeSec
                  : best,
              null
            );
            controlResults.set(
              col.code,
              new Map(
                results.map(({ runner, legSec, cumulativeSec }) => [
                  runner.id,
                  {
                    legSec,
                    cumulativeSec,
                    cumulativeDiffSec:
                      cumulativeSec === null || bestCumulativeSec === null
                        ? null
                        : cumulativeSec - bestCumulativeSec,
                    bestCumulativeSec,
                    legRank: legSec === null ? null : legRanks.get(runner.id) ?? null,
                    cumulativeRank:
                      cumulativeSec === null
                        ? null
                        : cumulativeRanks.get(runner.id) ?? null,
                  },
                ])
              )
            );
          }

          return (
            <section
              key={cls.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden"
            >
              {/* Compact Class Header with Idealtid */}
              <div className="px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/50 dark:bg-slate-950/40">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {cls.name}
                  </h3>
                  {isRogaining ? (
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      Rogaining · Max {Math.round((cls.rogainingMaxTimeSec ?? rogainingMaxTimeSec ?? (competitionFormat === 'ROGAINING' ? 10800 : 2700)) / 60)} min
                    </span>
                  ) : isSkinkloppet ? (
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      Skinkloppet · Minsta tidsskillnad vinner
                    </span>
                  ) : isForked ? (
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      Gafflad ({(cls.forkCourseIds ?? []).length} var.)
                    </span>
                  ) : (
                    course && (
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {(course.lengthMeters / 1000).toFixed(1)} km · {course.controls.length} k
                      </span>
                    )
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs font-mono tabular-nums">
                  {idealSec !== null && (
                    <span className="text-slate-700 dark:text-slate-300">
                      Idealtid <strong>{formatDurationMmSs(idealSec)}</strong>
                      {winnerVsIdeal !== null && winnerVsIdeal >= 0 && (
                        <span className="hidden sm:inline text-slate-500 dark:text-slate-400">
                          {' '}
                          (+{formatDurationMmSs(winnerVsIdeal)})
                        </span>
                      )}
                    </span>
                  )}
                  <span className="text-slate-500 dark:text-slate-400">
                    {inClass.length} anm.
                  </span>
                </div>
              </div>

              {displayRows.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  Inga deltagare i {cls.name}.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table
                    className={`w-max table-fixed text-left border-collapse text-xs ${
                      detailedView ? '' : 'min-w-full'
                    }`}
                  >
                    <colgroup>
                      <col
                        className={detailedView ? 'w-10' : 'w-8 sm:w-10'}
                      />
                      <col
                        className={
                          detailedView ? 'w-36 sm:w-56' : 'w-[9rem] sm:w-56'
                        }
                      />
                      <col
                        className={
                          detailedView
                            ? 'w-20 sm:w-[6.5rem]'
                            : 'w-[5.25rem] sm:w-[6.5rem]'
                        }
                      />
                      {visibleLegColumns.map((col) => (
                        <col
                          key={`leg-${col.order}`}
                          className={col.code === 999 ? 'w-16 sm:w-20' : 'w-20 sm:w-24'}
                        />
                      ))}
                      <col
                        className={
                          detailedView
                            ? 'w-20 sm:w-[6.5rem]'
                            : 'w-[5.25rem] sm:w-[6.5rem]'
                        }
                      />
                      {detailedView && !isRogaining && !isSkinkloppet && <col className="w-0 sm:w-24" />}
                      {isRogaining ? (
                        <>
                          <col className="w-0 sm:w-20" />
                          <col className="w-0 md:w-24" />
                          <col className="w-0 sm:w-20" />
                          <col className="w-20" />
                        </>
                      ) : isSkinkloppet ? (
                        <>
                          <col className="w-20 sm:w-24" />
                          <col className="w-20 sm:w-24" />
                        </>
                      ) : detailedView ? (
                        <col className="w-24" />
                      ) : null}
                    </colgroup>
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        <th className="py-1.5 px-1 w-8 text-center">
                          {isRogaining || isSkinkloppet ? 'Rank' : 'Plac'}
                        </th>
                        <th className="py-1.5 px-2">
                          Namn / Klubb
                        </th>
                        <th className="py-1.5 px-2 text-right whitespace-nowrap">Start</th>
                        {visibleLegColumns.map((col) => {
                          const isRadioControl = radioControlCodes.has(col.code);
                          const isFinish = col.code === 999;
                          if (isForked && !isFinish) {
                            return (
                              <th
                                key={col.order}
                                className={`py-1.5 px-2 text-right font-mono whitespace-nowrap ${
                                  isRadioControl ? 'text-orange-600 dark:text-orange-400' : ''
                                }`}
                                title="Ackumulerad tid vid kontrollen; varianterna kan ha olika sträckordning"
                              >
                                <span className="inline-flex items-center">
                                  <span>{col.label}</span>
                                  {isRadioControl && (
                                    <Zap
                                      className="w-2.5 h-2.5 fill-current"
                                      aria-label="Radiokontroll"
                                    />
                                  )}
                                </span>
                              </th>
                            );
                          }
                          const isSorted =
                            (isRadioControl &&
                              sortMode.kind === 'radio' &&
                              sortMode.controlCode === col.code) ||
                            (!isRadioControl &&
                              !isFinish &&
                              sortMode.kind === 'ordinary' &&
                              sortMode.order === col.order) ||
                            (isFinish && sortMode.kind === 'sprint');
                          const columnSortMode: ResultSortMode = isRadioControl
                            ? { kind: 'radio', controlCode: col.code }
                            : isFinish
                              ? { kind: 'sprint' }
                              : { kind: 'ordinary', order: col.order };
                          return (
                            <th
                              key={col.order}
                              className={`py-1.5 px-2 text-right font-mono whitespace-nowrap ${
                                isRadioControl ? 'text-orange-600 dark:text-orange-400' : ''
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => toggleClassSort(cls.id, columnSortMode)}
                                className={`inline-flex flex-col items-end hover:text-slate-900 dark:hover:text-slate-100 transition-colors ${
                                  isSorted
                                    ? isRadioControl
                                      ? 'text-orange-600 dark:text-orange-400 font-semibold'
                                      : 'text-red-600 dark:text-red-400 font-semibold'
                                    : ''
                                }`}
                                title={
                                  isRadioControl
                                    ? `Radiokontroll ${col.label} · sortera ${cls.name} efter sträcktid`
                                    : isFinish
                                      ? `Sortera ${cls.name} efter spurt från sista kontrollen till mål`
                                    : `Sortera ${cls.name} efter sträcktid till ${col.label}`
                                }
                              >
                                <span
                                  className={`inline-flex items-center ${
                                    isRadioControl ? 'gap-0' : 'gap-1'
                                  }`}
                                >
                                  <span>{col.label}</span>
                                  {isRadioControl && (
                                    <Zap
                                      className="w-2.5 h-2.5 fill-current"
                                      aria-label="Radiokontroll"
                                    />
                                  )}
                                  <ArrowDownUp className="w-2.5 h-2.5 opacity-60" />
                                </span>
                                {col.bestLegSec !== null && (
                                  <span className="text-[10px] font-normal text-emerald-700 dark:text-emerald-400">
                                    ★ {formatDurationMmSs(col.bestLegSec)}
                                  </span>
                                )}
                              </button>
                            </th>
                          );
                        })}
                        <th className="py-1.5 px-2 text-right">
                          <button
                            type="button"
                            onClick={() => toggleClassSort(cls.id, { kind: 'finish' })}
                            className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 ${
                              sortMode.kind === 'finish'
                                ? 'text-red-600 dark:text-red-400 font-semibold'
                                : ''
                            }`}
                          >
                            Tid
                            <ArrowDownUp className="w-2.5 h-2.5 opacity-60" />
                          </button>
                        </th>
                        {detailedView && !isRogaining && !isSkinkloppet && (
                          <th className="hidden sm:table-cell py-1.5 px-2 text-right">
                            Diff
                          </th>
                        )}
                        {isRogaining ? (
                          <>
                            <th className="hidden sm:table-cell py-1.5 px-2 text-right whitespace-nowrap">
                              Kontr.
                            </th>
                            <th className="hidden md:table-cell py-1.5 px-2 text-right whitespace-nowrap">Brutto</th>
                            <th className="hidden sm:table-cell py-1.5 px-2 text-right whitespace-nowrap">Avdrag</th>
                            <th className="py-1.5 px-2 text-right whitespace-nowrap">Poäng</th>
                          </>
                        ) : isSkinkloppet ? (
                          <>
                            <th className="py-1.5 px-2 text-right whitespace-nowrap">Gissad tid</th>
                            <th className="py-1.5 px-2 text-right whitespace-nowrap">Diff</th>
                          </>
                        ) : detailedView ? (
                          <th
                            className="py-1.5 px-2 text-right whitespace-nowrap"
                          >
                            <button
                              type="button"
                              onClick={() => toggleClassSort(cls.id, { kind: 'bom' })}
                              className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 ${
                                sortMode.kind === 'bom'
                                  ? 'text-red-600 dark:text-red-400 font-semibold'
                                  : ''
                              }`}
                            >
                              <span>{isForked ? 'Gaffel' : 'Bom'}</span>
                              {!isForked && <ArrowDownUp className="w-2.5 h-2.5 opacity-60" />}
                            </button>
                          </th>
                        ) : null}
                      </tr>
                    </thead>

                    <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                      {displayRows.map((r) => {
                        const timedIdx = officialTimed.findIndex((t) => t.id === r.id);
                        const isRunning = r.effectiveStatus === 'IN_FOREST';
                        const passage = getLivePassageProgress(
                          r,
                          [...radioControlCodes],
                          nowMs,
                          competitionDate
                        );
                        const displayedTimeSec = isRunning
                          ? passage.nextRadioControlCode === null
                            ? passage.projectedPassageTimeSec
                            : null
                          : r.runningTimeSec;
                        const passedRadioSplits = [...r.radioSplits].sort(
                          (a, b) => a.punchTimeSec - b.punchTimeSec
                        );
                        const diff =
                          (timedIdx !== -1 ||
                            r.effectiveStatus === 'PRELIMINARY_FIN' ||
                            isRunning) &&
                          leaderSec !== null &&
                          displayedTimeSec !== null
                            ? displayedTimeSec - leaderSec
                            : null;
                        const totalTimeLossSec =
                          r.validation?.totalTimeLossSec ??
                          r.publicTotalTimeLossSec;

                        const isExpanded = expandedRunnerId === r.id;
                        const rogainingControlCount =
                          r.validation?.splits.filter(
                            (split) => split.controlCode !== 999
                          ).length ??
                          r.publicCourseSplits?.filter(
                            (split) => split.controlCode !== 999
                          ).length;
                        const totalCols =
                          4 +
                          visibleLegColumns.length +
                          (isRogaining ? 4 : isSkinkloppet ? 2 : detailedView ? 2 : 0);

                        return (
                          <React.Fragment key={r.id}>
                          <tr
                            onClick={() => {
                              setExpandedRunnerId((prev) => (prev === r.id ? null : r.id));
                              if (onInspectRunner) onInspectRunner(r);
                            }}
                            className={`cursor-pointer transition-colors ${
                              liveUpdates &&
                              nowMs - (updatedCompetitorsRef.current.get(r.id) ?? 0) < 20000
                                ? 'bg-orange-200/80 hover:bg-orange-200 dark:bg-orange-950/60 dark:hover:bg-orange-950/75'
                                : isExpanded
                                ? 'bg-slate-100/80 dark:bg-slate-800/70'
                                : 'odd:bg-white even:bg-slate-100 hover:bg-slate-200/80 dark:odd:bg-slate-900 dark:even:bg-slate-800 dark:hover:bg-slate-700/70'
                            }`}
                          >
                            <td className="py-1.5 px-1 w-8 text-center font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                              {getResultListPlacementLabel(
                                r.effectiveStatus,
                                r.effectiveStatus === 'OK' && timedIdx !== -1
                                  ? timedIdx + 1
                                  : null
                              ) !== null ? (
                                `${getResultListPlacementLabel(
                                  r.effectiveStatus,
                                  timedIdx !== -1 ? timedIdx + 1 : null
                                )}.`
                              ) : (
                                <RunnerStatusIndicator
                                  status={r.effectiveStatus}
                                  compact
                                  minimal={!detailedView}
                                />
                              )}
                            </td>

                            <td className="py-1.5 px-2 whitespace-nowrap">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1 min-w-0">
                                  <span className="text-slate-900 dark:text-slate-100 truncate">
                                    {r.fullName}
                                  </span>
                                  {isExpanded ? (
                                    <ChevronUp className="w-3 h-3 text-slate-400 shrink-0" />
                                  ) : (
                                    <ChevronDown className="w-3 h-3 text-slate-400 shrink-0 opacity-60" />
                                  )}
                                </div>
                                {r.club.trim() ? (
                                  <button
                                    type="button"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      onSelectClub?.(r.club.trim());
                                    }}
                                    className="block max-w-full truncate text-[11px] text-blue-700 underline decoration-dotted underline-offset-2 hover:text-blue-900 dark:text-blue-300 dark:hover:text-blue-100"
                                    title={r.club}
                                  >
                                    {r.club}
                                  </button>
                                ) : (
                                  <span className="block truncate text-[11px] text-slate-400">
                                    Klubblös
                                  </span>
                                )}
                              </div>
                            </td>

                            <td className="py-1.5 px-2 text-right font-mono tabular-nums leading-4 text-slate-600 dark:text-slate-400 whitespace-nowrap align-top">
                              <div className="leading-4">
                                {formatSecondsAsClock(r.startTimeSec ?? r.allocatedStartSec)}
                              </div>
                            </td>

                            {visibleLegColumns.map((col) => {
                              const isRadioControl = radioControlCodes.has(col.code);
                              const isFinish = col.code === 999;
                              const radioSplit = isRadioControl
                                ? passedRadioSplits.find(
                                    (split) => split.controlCode === col.code
                                  )
                                : undefined;
                              if (isForked) {
                                const split = getCourseSplit(r, col.code, col.order);
                                if (isFinish) {
                                  return (
                                    <td
                                      key={col.order}
                                      className="py-1.5 px-2 text-right font-mono tabular-nums leading-4 whitespace-nowrap align-top"
                                    >
                                      <div>
                                        {formatDurationMmSs(split?.legSec)}
                                      </div>
                                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                        {formatDurationMmSs(split?.cumulativeSec)}
                                      </div>
                                    </td>
                                  );
                                }
                                const passageTime =
                                  radioSplit?.runningTimeSec ??
                                  split?.cumulativeSec ??
                                  null;
                                return (
                                  <td
                                    key={col.order}
                                    className="py-1.5 px-2 text-right font-mono tabular-nums leading-4 whitespace-nowrap align-top"
                                  >
                                    {passageTime !== null ? (
                                      formatDurationMmSs(passageTime)
                                    ) : split?.status === 'MISSING' ? (
                                      <span className="text-red-600 dark:text-red-400">
                                        Saknas
                                      </span>
                                    ) : split?.status === 'BROKEN_CTRL' ? (
                                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                        Ur funk.
                                      </span>
                                    ) : (
                                      <span className="text-slate-300 dark:text-slate-700">
                                        —
                                      </span>
                                    )}
                                  </td>
                                );
                              }
                              const sp = getCourseSplit(r, col.code, col.order);
                              const controlResult = controlResults
                                .get(col.code)
                                ?.get(r.id);
                              if (isRadioControl) {
                                const actualPassageTime =
                                  radioSplit?.runningTimeSec ?? sp?.cumulativeSec ?? null;
                                const projectedPassageTime =
                                  isRunning &&
                                  passage.nextRadioControlCode === col.code
                                    ? passage.projectedPassageTimeSec
                                    : null;
                                return (
                                  <td
                                    key={col.order}
                                    className="py-1.5 px-2 text-right font-mono tabular-nums leading-4 whitespace-nowrap align-top"
                                  >
                                    {actualPassageTime !== null
                                      ? formatDurationMmSs(actualPassageTime)
                                      : projectedPassageTime !== null
                                        ? (
                                          <span className="italic font-normal text-red-600 dark:text-red-400">
                                            {formatDurationMmSs(projectedPassageTime)}
                                          </span>
                                        )
                                        : null}
                                  </td>
                                );
                              }
                              if (!sp) {
                                return (
                                  <td
                                    key={col.order}
                                    className="py-2.5 px-2 text-right font-mono text-slate-300 dark:text-slate-700"
                                  >
                                    —
                                  </td>
                                );
                              }

                              if (sp.status === 'MISSING') {
                                return (
                                  <td
                                    key={col.order}
                                    className="py-2.5 px-2 text-right text-red-600 dark:text-red-400 whitespace-nowrap"
                                  >
                                    Saknas
                                  </td>
                                );
                              }

                              if (sp.status === 'BROKEN_CTRL') {
                                return (
                                  <td
                                    key={col.order}
                                    className="py-2.5 px-2 text-right text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap"
                                  >
                                    Ur funk.
                                  </td>
                                );
                              }

                              const hasBom = (sp.timeLossSec ?? 0) >= 12;
                              const isWin = sp.legRank === 1;

                              return (
                                <td
                                  key={col.order}
                                  className={`py-1.5 px-2 text-right font-mono tabular-nums leading-4 whitespace-nowrap align-top ${
                                    hasBom
                                      ? 'bg-amber-50/70 dark:bg-amber-950/25'
                                      : ''
                                  }`}
                                >
                                  <div
                                    className={
                                      `leading-4 ${
                                        isWin && !controlResult
                                          ? 'text-emerald-700 dark:text-emerald-400'
                                          : 'text-slate-800 dark:text-slate-200'
                                      }`
                                    }
                                  >
                                    <span
                                      className={getPlacementTimeClass(
                                        controlResult?.legRank ?? sp.legRank
                                      )}
                                    >
                                      {formatDurationMmSs(
                                        controlResult?.legSec ?? sp.legSec
                                      )}
                                    </span>{' '}
                                    {(controlResult?.legRank ?? sp.legRank) && (
                                      <span
                                        className={getPlacementClass(
                                          controlResult?.legRank ?? sp.legRank
                                        )}
                                      >
                                        ({controlResult?.legRank ?? sp.legRank})
                                      </span>
                                    )}
                                    {hasBom && (
                                      <span className="ml-1 text-[10px] text-amber-700 dark:text-amber-400">
                                        +{formatDurationMmSs(sp.timeLossSec ?? 0)} bom
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                    <span
                                      className={getPlacementTimeClass(
                                        controlResult?.cumulativeRank ?? sp.cumulativeRank
                                      )}
                                    >
                                      {formatDurationMmSs(
                                        controlResult?.cumulativeSec ?? sp.cumulativeSec
                                      )}
                                    </span>{' '}
                                    {(controlResult?.cumulativeRank ?? sp.cumulativeRank) && (
                                      <span
                                        className={getPlacementClass(
                                          controlResult?.cumulativeRank ??
                                            sp.cumulativeRank
                                        )}
                                      >
                                        ({controlResult?.cumulativeRank ?? sp.cumulativeRank})
                                      </span>
                                    )}
                                  </div>
                                  {!detailedView && !isRogaining && !isSkinkloppet && !isForked && (
                                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                      {formatSignedDuration(
                                        controlResult?.cumulativeDiffSec
                                      )}
                                    </div>
                                  )}
                                </td>
                              );
                            })}

                            <td className="py-1.5 px-2 text-right font-mono tabular-nums leading-4 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap align-top">
                              <div
                                className={`leading-4 ${
                                  isRunning && displayedTimeSec !== null
                                    ? 'italic font-normal text-red-600 dark:text-red-400'
                                    : ''
                                }`}
                              >
                                {(() => {
                                  const timeLabel = getResultListTimeLabel(
                                    r.effectiveStatus,
                                    r.runningTimeSec,
                                    isRunning
                                      ? passage.projectedPassageTimeSec
                                      : null
                                  );
                                  if (timeLabel === null) return null;
                                  return typeof timeLabel === 'number'
                                    ? formatDurationMmSs(timeLabel)
                                    : timeLabel;
                                })()}
                              </div>
                            </td>

                            {detailedView && !isRogaining && !isSkinkloppet && (
                              <td className="hidden sm:table-cell py-1.5 px-2 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                {diff !== null
                                  ? diff === 0
                                    ? '0:00'
                                    : `${diff > 0 ? '+' : '−'}${formatDurationMmSs(Math.abs(diff))}`
                                  : '—'}
                              </td>
                            )}

                            {isRogaining ? (
                              <>
                                <td className="hidden sm:table-cell py-1.5 px-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                  {rogainingControlCount !== undefined
                                    ? `${rogainingControlCount} st`
                                    : '—'}
                                </td>
                                <td className="hidden md:table-cell py-1.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                                  {r.validation?.rogainingGrossPoints !== undefined &&
                                  r.validation?.rogainingGrossPoints !== null ? (
                                    <span>{r.validation.rogainingGrossPoints} p</span>
                                  ) : (
                                    <span className="text-slate-300 dark:text-slate-700">—</span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono tabular-nums text-red-600 dark:text-red-400 whitespace-nowrap">
                                  {r.validation?.rogainingOvertimePenalty === undefined ||
                                  r.validation.rogainingOvertimePenalty === null
                                    ? '—'
                                    : r.validation.rogainingOvertimePenalty > 0
                                      ? `-${r.validation.rogainingOvertimePenalty} p`
                                      : '0 p'}
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                                  {r.validation?.rogainingPoints !== undefined &&
                                  r.validation?.rogainingPoints !== null
                                    ? `${r.validation.rogainingPoints} p`
                                    : '—'}
                                </td>
                              </>
                            ) : isSkinkloppet ? (
                              <>
                                <td className="py-1.5 px-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                  {r.guessedTimeSec != null
                                    ? formatDurationMmSs(r.guessedTimeSec)
                                    : '—'}
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                  {(() => {
                                    const diff = calculateSkinkloppetDiff(
                                      r.guessedTimeSec,
                                      r.runningTimeSec
                                    );
                                    return diff === null
                                      ? '—'
                                      : formatDurationMmSs(diff);
                                  })()}
                                </td>
                              </>
                            ) : detailedView && isForked ? (
                              <td
                                className="py-1.5 px-2 text-right text-slate-600 dark:text-slate-400 whitespace-nowrap"
                              >
                                {r.validation?.matchedCourseName ?? '—'}
                              </td>
                            ) : detailedView ? (
                              <td
                                className="py-1.5 px-2 text-right font-mono tabular-nums whitespace-nowrap"
                              >
                                {totalTimeLossSec !== undefined &&
                                totalTimeLossSec !== null ? (
                                  totalTimeLossSec > 0 ? (
                                    <span className="text-amber-700 dark:text-amber-400">
                                      +{formatDurationMmSs(totalTimeLossSec)}
                                    </span>
                                  ) : (
                                    <span className="text-emerald-700 dark:text-emerald-400">
                                      0:00
                                    </span>
                                  )
                                ) : (
                                  <span className="text-slate-300 dark:text-slate-700">—</span>
                                )}
                              </td>
                            ) : null}

                          </tr>
                          {isExpanded && (
                            <tr className="bg-slate-50/70 dark:bg-slate-950/60">
                              <td colSpan={totalCols} className="p-2.5 sm:p-3">
                                <RunnerSplitCardModal
                                  runner={r}
                                  compClass={cls}
                                  course={
                                    courses.find(
                                      (crs) => crs.id === (r.validation?.matchedCourseId ?? cls.courseId)
                                    ) ?? course
                                  }
                                  classCompetitors={inClass}
                                  competitionFormat={competitionFormat}
                                  rogainingMaxTimeSec={rogainingMaxTimeSec}
                                  onClose={() => setExpandedRunnerId(null)}
                                />
                              </td>
                            </tr>
                          )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
