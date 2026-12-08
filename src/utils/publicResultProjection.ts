import type {
  CompClass,
  Competitor,
  PublicCompetitorResult,
  PublicCourseSplit,
  RadioSplit,
  RunnerStatus,
  SplitLegResult,
} from '../types/sportident';
import { recomputeSplitRanks } from './splitAnalysis';

const RUNNER_STATUSES = new Set<RunnerStatus>([
  'REGISTERED',
  'CHECKED',
  'IN_FOREST',
  'PRELIMINARY_FIN',
  'OK',
  'MP',
  'DNF',
  'DNS',
]);

export interface PublicResultDocument extends Record<string, unknown> {
  competitionId: string;
  competitorId: string;
  bib: number;
  fullName: string;
  club: string;
  classId: string;
  status: RunnerStatus;
  allocatedStartSec: number;
  startTimeSec: number;
  finishTimeSec: number;
  runningTimeSec: number;
  guessedTimeSec?: number;
  radioSplits?: RadioSplit[];
  courseSplits?: PublicCourseSplit[];
  totalTimeLossSec?: number | null;
  idealTimeSec?: number | null;
  mistakeFreeTimeSec?: number | null;
  rogainingPoints?: number | null;
  rogainingGrossPoints?: number | null;
  rogainingOvertimePenalty?: number | null;
  rogainingOvertimeSec?: number | null;
}

export function preservePublicCourseSplits(
  results: PublicCompetitorResult[],
  previouslyLoadedResults: PublicCompetitorResult[]
): PublicCompetitorResult[] {
  const previousById = new Map(
    previouslyLoadedResults.map((result) => [result.id, result])
  );
  return results.map((result) => {
    const previous = previousById.get(result.id);
    if (!previous) return result;
    const sameCourseSplits =
      result.courseSplits === undefined ||
      previous.courseSplits === undefined ||
      (result.courseSplits.length === previous.courseSplits.length &&
        result.courseSplits.every((split) => {
          const previousSplit = previous.courseSplits?.find(
            (candidate) =>
              candidate.order === split.order &&
              candidate.controlCode === split.controlCode
          );
          return (
            previousSplit?.status === split.status &&
            previousSplit.legSec === split.legSec &&
            previousSplit.cumulativeSec === split.cumulativeSec
          );
        }));
    const sameBomBasis =
      previous.classId === result.classId &&
      previous.status === result.status &&
      previous.startTimeSec === result.startTimeSec &&
      previous.finishTimeSec === result.finishTimeSec &&
      previous.runningTimeSec === result.runningTimeSec &&
      sameCourseSplits;
    const courseSplits =
      result.courseSplits === undefined
        ? sameBomBasis
          ? previous.courseSplits
          : undefined
        : sameBomBasis && previous.courseSplits
          ? result.courseSplits.map((split) => {
              const previousSplit = previous.courseSplits?.find(
                (candidate) =>
                  candidate.order === split.order &&
                  candidate.controlCode === split.controlCode
              );
              if (
                !previousSplit ||
                previousSplit.status !== split.status ||
                previousSplit.legSec !== split.legSec ||
                previousSplit.cumulativeSec !== split.cumulativeSec
              ) {
                return split;
              }
              return preserveMissingSplitAnalysis(split, previousSplit);
            })
          : result.courseSplits;
    const totalTimeLossSec =
      result.totalTimeLossSec === undefined && sameBomBasis
        ? previous.totalTimeLossSec
        : result.totalTimeLossSec;
    const idealTimeSec =
      result.idealTimeSec === undefined && sameBomBasis
        ? previous.idealTimeSec
        : result.idealTimeSec;
    const mistakeFreeTimeSec =
      result.mistakeFreeTimeSec === undefined && sameBomBasis
        ? previous.mistakeFreeTimeSec
        : result.mistakeFreeTimeSec;
    const rogainingPoints =
      result.rogainingPoints === undefined && sameBomBasis
        ? previous.rogainingPoints
        : result.rogainingPoints;
    const rogainingGrossPoints =
      result.rogainingGrossPoints === undefined && sameBomBasis
        ? previous.rogainingGrossPoints
        : result.rogainingGrossPoints;
    const rogainingOvertimePenalty =
      result.rogainingOvertimePenalty === undefined && sameBomBasis
        ? previous.rogainingOvertimePenalty
        : result.rogainingOvertimePenalty;
    const rogainingOvertimeSec =
      result.rogainingOvertimeSec === undefined && sameBomBasis
        ? previous.rogainingOvertimeSec
        : result.rogainingOvertimeSec;
    if (
      courseSplits === undefined &&
      totalTimeLossSec === undefined &&
      idealTimeSec === undefined &&
      mistakeFreeTimeSec === undefined &&
      rogainingPoints === undefined &&
      rogainingGrossPoints === undefined &&
      rogainingOvertimePenalty === undefined &&
      rogainingOvertimeSec === undefined
    ) {
      return result;
    }
    return {
      ...result,
      ...(courseSplits !== undefined &&
      (result.courseSplits === undefined || courseSplits !== result.courseSplits)
        ? { courseSplits }
        : {}),
      ...(result.totalTimeLossSec === undefined &&
      totalTimeLossSec !== undefined
        ? { totalTimeLossSec }
        : {}),
      ...(result.idealTimeSec === undefined && idealTimeSec !== undefined
        ? { idealTimeSec }
        : {}),
      ...(result.mistakeFreeTimeSec === undefined &&
      mistakeFreeTimeSec !== undefined
        ? { mistakeFreeTimeSec }
        : {}),
      ...(result.rogainingPoints === undefined && rogainingPoints !== undefined
        ? { rogainingPoints }
        : {}),
      ...(result.rogainingGrossPoints === undefined &&
      rogainingGrossPoints !== undefined
        ? { rogainingGrossPoints }
        : {}),
      ...(result.rogainingOvertimePenalty === undefined &&
      rogainingOvertimePenalty !== undefined
        ? { rogainingOvertimePenalty }
        : {}),
      ...(result.rogainingOvertimeSec === undefined &&
      rogainingOvertimeSec !== undefined
        ? { rogainingOvertimeSec }
        : {}),
    };
  });
}

function preserveMissingSplitAnalysis(
  split: PublicCourseSplit,
  previousSplit: PublicCourseSplit
): PublicCourseSplit {
  return {
    ...split,
    ...(split.legRank === undefined && previousSplit.legRank !== undefined
      ? { legRank: previousSplit.legRank }
      : {}),
    ...(split.legBehindSec === undefined &&
    previousSplit.legBehindSec !== undefined
      ? { legBehindSec: previousSplit.legBehindSec }
      : {}),
    ...(split.bestLegSec === undefined && previousSplit.bestLegSec !== undefined
      ? { bestLegSec: previousSplit.bestLegSec }
      : {}),
    ...(split.cumulativeRank === undefined &&
    previousSplit.cumulativeRank !== undefined
      ? { cumulativeRank: previousSplit.cumulativeRank }
      : {}),
    ...(split.cumulativeBehindSec === undefined &&
    previousSplit.cumulativeBehindSec !== undefined
      ? { cumulativeBehindSec: previousSplit.cumulativeBehindSec }
      : {}),
    ...(split.timeLossSec === undefined &&
    previousSplit.timeLossSec !== undefined
      ? { timeLossSec: previousSplit.timeLossSec }
      : {}),
  };
}

export function projectPublicCourseSplits(value: unknown): PublicCourseSplit[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap<PublicCourseSplit>((candidate) => {
    if (!candidate || typeof candidate !== 'object') return [];
    const split = candidate as Record<string, unknown>;
    const order = boundedInteger(split.order, 1, 129, 0);
    const controlCode = boundedInteger(split.controlCode, 1, 999, 0);
    const legSec =
      split.legSec === null
        ? null
        : boundedInteger(split.legSec, 0, 86400, -1);
    const cumulativeSec =
      split.cumulativeSec === null
        ? null
        : boundedInteger(split.cumulativeSec, 0, 86400, -1);
    const legRank = projectPublicRank(split.legRank);
    const legBehindSec = projectPublicTimeLossSec(split.legBehindSec);
    const bestLegSec = projectPublicTimeLossSec(split.bestLegSec);
    const cumulativeRank = projectPublicRank(split.cumulativeRank);
    const cumulativeBehindSec = projectPublicTimeLossSec(
      split.cumulativeBehindSec
    );
    const timeLossSec = projectPublicTimeLossSec(split.timeLossSec);
    const status = split.status;
    if (
      order === 0 ||
      controlCode === 0 ||
      !isPublicCourseSplitStatus(status) ||
      (legSec !== null && legSec < 0) ||
      (cumulativeSec !== null && cumulativeSec < 0)
    ) {
      return [];
    }
    return [{
      order,
      controlCode,
      status,
      legSec,
      cumulativeSec,
      ...(legRank === undefined ? {} : { legRank }),
      ...(legBehindSec === undefined ? {} : { legBehindSec }),
      ...(bestLegSec === undefined ? {} : { bestLegSec }),
      ...(cumulativeRank === undefined ? {} : { cumulativeRank }),
      ...(cumulativeBehindSec === undefined ? {} : { cumulativeBehindSec }),
      ...(timeLossSec === undefined ? {} : { timeLossSec }),
    }];
  }).slice(0, 129);
}

function isPublicCourseSplitStatus(
  value: unknown
): value is PublicCourseSplit['status'] {
  return value === 'OK' || value === 'MISSING' || value === 'BROKEN_CTRL';
}

function projectPublicTimeLossSec(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const seconds = boundedInteger(value, 0, 86400, -1);
  return seconds < 0 ? undefined : seconds;
}

function projectPublicRank(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const rank = boundedInteger(value, 1, 50000, -1);
  return rank < 0 ? undefined : rank;
}

function projectRogainingScore(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const score = boundedInteger(value, -100000, 100000, -100001);
  return score < -100000 ? undefined : score;
}

export function createPublicResultDocument(
  competitionId: string,
  competitor: Competitor
): PublicResultDocument {
  const validation = competitor.validation;
  const totalTimeLossSec = projectPublicTimeLossSec(validation?.totalTimeLossSec);
  const idealTimeSec = projectPublicTimeLossSec(validation?.idealTimeSec);
  const mistakeFreeTimeSec = projectPublicTimeLossSec(
    validation?.mistakeFreeTimeSec
  );
  const rogainingPoints = projectRogainingScore(validation?.rogainingPoints);
  const rogainingGrossPoints = projectRogainingScore(
    validation?.rogainingGrossPoints
  );
  const rogainingOvertimePenalty = projectRogainingScore(
    validation?.rogainingOvertimePenalty
  );
  const rogainingOvertimeSec = projectPublicTimeLossSec(
    validation?.rogainingOvertimeSec
  );
  return {
    competitionId,
    competitorId: competitor.id,
    bib: competitor.bib,
    fullName: competitor.fullName,
    club: competitor.club,
    classId: competitor.classId,
    status: competitor.status,
    allocatedStartSec: encodeSec(competitor.allocatedStartSec),
    startTimeSec: encodeSec(competitor.startTimeSec),
    finishTimeSec: encodeSec(competitor.finishTimeSec),
    runningTimeSec: encodeSec(competitor.runningTimeSec),
    guessedTimeSec: encodeSec(competitor.guessedTimeSec ?? null),
    radioSplits: sanitizeRadioSplits(competitor.radioSplits),
    courseSplits: projectPublicCourseSplits(validation?.splits),
    ...(totalTimeLossSec === undefined ? {} : { totalTimeLossSec }),
    ...(idealTimeSec === undefined ? {} : { idealTimeSec }),
    ...(mistakeFreeTimeSec === undefined ? {} : { mistakeFreeTimeSec }),
    ...(rogainingPoints === undefined ? {} : { rogainingPoints }),
    ...(rogainingGrossPoints === undefined ? {} : { rogainingGrossPoints }),
    ...(rogainingOvertimePenalty === undefined ? {} : { rogainingOvertimePenalty }),
    ...(rogainingOvertimeSec === undefined ? {} : { rogainingOvertimeSec }),
  };
}

export function toPublicCompetitorResult(
  competitor: Competitor
): PublicCompetitorResult {
  const validation = competitor.validation;
  const totalTimeLossSec = projectPublicTimeLossSec(validation?.totalTimeLossSec);
  const idealTimeSec = projectPublicTimeLossSec(validation?.idealTimeSec);
  const mistakeFreeTimeSec = projectPublicTimeLossSec(
    validation?.mistakeFreeTimeSec
  );
  const rogainingPoints = projectRogainingScore(validation?.rogainingPoints);
  const rogainingGrossPoints = projectRogainingScore(
    validation?.rogainingGrossPoints
  );
  const rogainingOvertimePenalty = projectRogainingScore(
    validation?.rogainingOvertimePenalty
  );
  const rogainingOvertimeSec = projectPublicTimeLossSec(
    validation?.rogainingOvertimeSec
  );
  return {
    id: competitor.id,
    bib: competitor.bib,
    fullName: competitor.fullName,
    club: competitor.club,
    classId: competitor.classId,
    status: competitor.status,
    allocatedStartSec: competitor.allocatedStartSec,
    startTimeSec: competitor.startTimeSec,
    finishTimeSec: competitor.finishTimeSec,
    runningTimeSec: competitor.runningTimeSec,
    guessedTimeSec: competitor.guessedTimeSec,
    radioSplits: sanitizeRadioSplits(competitor.radioSplits),
    courseSplits: projectPublicCourseSplits(validation?.splits),
    ...(totalTimeLossSec === undefined ? {} : { totalTimeLossSec }),
    ...(idealTimeSec === undefined ? {} : { idealTimeSec }),
    ...(mistakeFreeTimeSec === undefined ? {} : { mistakeFreeTimeSec }),
    ...(rogainingPoints === undefined ? {} : { rogainingPoints }),
    ...(rogainingGrossPoints === undefined ? {} : { rogainingGrossPoints }),
    ...(rogainingOvertimePenalty === undefined ? {} : { rogainingOvertimePenalty }),
    ...(rogainingOvertimeSec === undefined ? {} : { rogainingOvertimeSec }),
  };
}

export function createPublicResultDocumentFromFirestore(
  competitionId: string,
  competitorId: string,
  data: Record<string, unknown>,
  radioSplits?: unknown,
  courseSplits?: unknown,
  totalTimeLossSec?: unknown
): PublicResultDocument {
  const projectedTimeLossSec = projectPublicTimeLossSec(
    totalTimeLossSec === undefined ? data.totalTimeLossSec : totalTimeLossSec
  );
  const idealTimeSec = projectPublicTimeLossSec(data.idealTimeSec);
  const mistakeFreeTimeSec = projectPublicTimeLossSec(data.mistakeFreeTimeSec);
  const validation =
    data.validation && typeof data.validation === 'object'
      ? (data.validation as Record<string, unknown>)
      : data;
  const rogainingPoints = projectRogainingScore(validation.rogainingPoints);
  const rogainingGrossPoints = projectRogainingScore(validation.rogainingGrossPoints);
  const rogainingOvertimePenalty = projectRogainingScore(
    validation.rogainingOvertimePenalty
  );
  const rogainingOvertimeSec = projectPublicTimeLossSec(
    validation.rogainingOvertimeSec
  );
  return {
    competitionId,
    competitorId,
    bib: boundedInteger(data.bib, 1, 99999, 1),
    fullName: boundedString(data.fullName, 120, 'Deltagare'),
    club: boundedString(data.club, 100, 'Klubblös'),
    classId: boundedString(data.classId, 64, 'cls_open'),
    status: isRunnerStatus(data.status) ? data.status : 'REGISTERED',
    allocatedStartSec: encodeFirestoreSec(data.allocatedStartSec),
    startTimeSec: encodeFirestoreSec(data.startTimeSec),
    finishTimeSec: encodeFirestoreSec(data.finishTimeSec),
    runningTimeSec: encodeFirestoreSec(data.runningTimeSec),
    ...(encodeFirestoreSec(data.guessedTimeSec) === -1
      ? {}
      : { guessedTimeSec: encodeFirestoreSec(data.guessedTimeSec) }),
    ...(radioSplits === undefined
      ? {}
      : { radioSplits: sanitizeRadioSplits(radioSplits) }),
    ...(courseSplits === undefined
      ? {}
      : { courseSplits: projectPublicCourseSplits(courseSplits) }),
    ...(projectedTimeLossSec === undefined
      ? {}
      : { totalTimeLossSec: projectedTimeLossSec }),
    ...(idealTimeSec === undefined ? {} : { idealTimeSec }),
    ...(mistakeFreeTimeSec === undefined ? {} : { mistakeFreeTimeSec }),
    ...(rogainingPoints === undefined ? {} : { rogainingPoints }),
    ...(rogainingGrossPoints === undefined ? {} : { rogainingGrossPoints }),
    ...(rogainingOvertimePenalty === undefined ? {} : { rogainingOvertimePenalty }),
    ...(rogainingOvertimeSec === undefined ? {} : { rogainingOvertimeSec }),
  };
}

export function parsePublicResultDocument(
  documentId: string,
  data: Record<string, unknown>
): PublicCompetitorResult | null {
  const id =
    typeof data.competitorId === 'string' && data.competitorId
      ? data.competitorId
      : documentId;
  if (!id || !isRunnerStatus(data.status)) return null;
  const rogainingPoints = projectRogainingScore(data.rogainingPoints);
  const rogainingGrossPoints = projectRogainingScore(data.rogainingGrossPoints);
  const rogainingOvertimePenalty = projectRogainingScore(data.rogainingOvertimePenalty);
  const rogainingOvertimeSec = projectPublicTimeLossSec(data.rogainingOvertimeSec);

  return {
    id,
    bib: boundedInteger(data.bib, 1, 99999, 1),
    fullName: boundedString(data.fullName, 120, 'Deltagare'),
    club: boundedString(data.club, 100, 'Klubblös'),
    classId: boundedString(data.classId, 64, 'cls_open'),
    status: data.status,
    allocatedStartSec: decodeFirestoreSec(data.allocatedStartSec),
    startTimeSec: decodeFirestoreSec(data.startTimeSec),
    finishTimeSec: decodeFirestoreSec(data.finishTimeSec),
    runningTimeSec: decodeFirestoreSec(data.runningTimeSec),
    guessedTimeSec: decodeFirestoreSec(data.guessedTimeSec),
    radioSplits: sanitizeRadioSplits(data.radioSplits),
    ...(Object.prototype.hasOwnProperty.call(data, 'courseSplits')
      ? { courseSplits: projectPublicCourseSplits(data.courseSplits) }
      : {}),
    ...(Object.prototype.hasOwnProperty.call(data, 'totalTimeLossSec')
      ? {
          totalTimeLossSec: projectPublicTimeLossSec(data.totalTimeLossSec) ?? null,
        }
      : {}),
    ...(Object.prototype.hasOwnProperty.call(data, 'idealTimeSec')
      ? { idealTimeSec: projectPublicTimeLossSec(data.idealTimeSec) ?? null }
      : {}),
    ...(Object.prototype.hasOwnProperty.call(data, 'mistakeFreeTimeSec')
      ? {
          mistakeFreeTimeSec:
            projectPublicTimeLossSec(data.mistakeFreeTimeSec) ?? null,
        }
      : {}),
    ...(rogainingPoints === undefined ? {} : { rogainingPoints }),
    ...(rogainingGrossPoints === undefined ? {} : { rogainingGrossPoints }),
    ...(rogainingOvertimePenalty === undefined
      ? {}
      : { rogainingOvertimePenalty }),
    ...(rogainingOvertimeSec === undefined ? {} : { rogainingOvertimeSec }),
  };
}

export function toPublicResultCompetitor(
  result: PublicCompetitorResult
): Competitor {
  const {
    courseSplits,
    totalTimeLossSec,
    idealTimeSec,
    mistakeFreeTimeSec,
    ...publicResult
  } = result;
  const publicCourseSplits = projectPublicCourseSplits(courseSplits);
  const hasRogainingScore =
    result.rogainingPoints !== undefined ||
    result.rogainingGrossPoints !== undefined ||
    result.rogainingOvertimePenalty !== undefined ||
    result.rogainingOvertimeSec !== undefined;
  return {
    ...publicResult,
    siNumber: 0,
    cardSeries: 'SI-Card 10',
    isRentalCard: false,
    rentalReturned: false,
    checkTimeSec: null,
    manualFinishTimeSec: null,
    lastSeenControl: null,
    lastSeenTimeSec: result.finishTimeSec,
    readoutAt: null,
    cardPunches: [],
    rawReadout: null,
    validation: hasRogainingScore
      ? {
          ok: result.status === 'OK',
          matchedCourseId: null,
          matchedCourseName: null,
          missingControls: [],
          extraControls: [],
          splits: publicCourseSplits.map((split) => ({
            ...split,
            label: split.controlCode === 999 ? 'Mål' : `(${split.controlCode})`,
            punchTimeSec: null,
          })),
          rogainingPoints: result.rogainingPoints,
          rogainingGrossPoints: result.rogainingGrossPoints,
          rogainingOvertimePenalty: result.rogainingOvertimePenalty,
          rogainingOvertimeSec: result.rogainingOvertimeSec,
        }
      : null,
    publicCourseSplits,
    ...(totalTimeLossSec === undefined
      ? {}
      : { publicTotalTimeLossSec: totalTimeLossSec }),
    ...(idealTimeSec === undefined ? {} : { publicIdealTimeSec: idealTimeSec }),
    ...(mistakeFreeTimeSec === undefined
      ? {}
      : { publicMistakeFreeTimeSec: mistakeFreeTimeSec }),
  };
}

export function projectPublicResultAnalysis(
  results: PublicCompetitorResult[],
  classes: CompClass[]
): PublicCompetitorResult[] {
  const analysisCompetitors = results.map((result) => {
    const competitor = toPublicResultCompetitor(result);
    const splits: SplitLegResult[] = (competitor.publicCourseSplits ?? []).map(
      (split) => ({
        ...split,
        label: split.controlCode === 999 ? 'Mål' : `(${split.controlCode})`,
        punchTimeSec: null,
      })
    );
    if (splits.length > 0) {
      competitor.validation = {
        ...(competitor.validation ?? {
          rogainingPoints: undefined,
          rogainingGrossPoints: undefined,
          rogainingOvertimePenalty: undefined,
          rogainingOvertimeSec: undefined,
        }),
        ok: competitor.status === 'OK',
        matchedCourseId: splits
          .map((split) => `${split.order}:${split.controlCode}`)
          .join('|'),
        matchedCourseName: null,
        missingControls: [],
        extraControls: [],
        splits,
      };
    }
    return competitor;
  });
  recomputeSplitRanks(analysisCompetitors, classes);

  return results.map((result, index) => {
    const computed = toPublicCompetitorResult(analysisCompetitors[index]);
    const computedSplits = computed.courseSplits ?? [];
    const courseSplits =
      result.courseSplits === undefined
        ? computed.courseSplits
        : result.courseSplits.map((split) => {
            const computedSplit = computedSplits.find(
              (candidate) =>
                candidate.order === split.order &&
                candidate.controlCode === split.controlCode
            );
            return computedSplit
              ? preserveMissingSplitAnalysis(split, computedSplit)
              : split;
          });
    return {
      ...result,
      ...(courseSplits === undefined ? {} : { courseSplits }),
      ...(result.totalTimeLossSec === undefined &&
      computed.totalTimeLossSec !== undefined
        ? { totalTimeLossSec: computed.totalTimeLossSec }
        : {}),
      ...(result.idealTimeSec === undefined && computed.idealTimeSec !== undefined
        ? { idealTimeSec: computed.idealTimeSec }
        : {}),
      ...(result.mistakeFreeTimeSec === undefined &&
      computed.mistakeFreeTimeSec !== undefined
        ? { mistakeFreeTimeSec: computed.mistakeFreeTimeSec }
        : {}),
    };
  });
}

export function addPublicRadioSplit(
  current: unknown,
  split: RadioSplit
): RadioSplit[] {
  return sanitizeRadioSplits([...(Array.isArray(current) ? current : []), split]);
}

function sanitizeRadioSplits(value: unknown): RadioSplit[] {
  if (!Array.isArray(value)) return [];
  const byControl = new Map<number, RadioSplit>();
  for (const candidate of value) {
    if (!candidate || typeof candidate !== 'object') continue;
    const split = candidate as Record<string, unknown>;
    const controlCode = boundedInteger(split.controlCode, 1, 999, 0);
    const punchTimeSec = boundedInteger(split.punchTimeSec, 0, 86400, -1);
    if (!controlCode || punchTimeSec < 0) continue;
    const radioSplit: RadioSplit = {
      controlCode,
      stationName: boundedString(split.stationName, 120, `(${controlCode})`),
      punchTimeSec,
      runningTimeSec: decodeFirestoreSec(split.runningTimeSec),
      isPrewarning: split.isPrewarning === true,
    };
    const existing = byControl.get(controlCode);
    if (!existing || radioSplit.punchTimeSec < existing.punchTimeSec) {
      byControl.set(controlCode, radioSplit);
    }
  }
  return Array.from(byControl.values()).sort(
    (left, right) =>
      left.punchTimeSec - right.punchTimeSec ||
      left.controlCode - right.controlCode
  );
}

function isRunnerStatus(value: unknown): value is RunnerStatus {
  return typeof value === 'string' && RUNNER_STATUSES.has(value as RunnerStatus);
}

function boundedInteger(
  value: unknown,
  minimum: number,
  maximum: number,
  fallback: number
): number {
  const number = Number(value);
  return Number.isInteger(number) && number >= minimum && number <= maximum
    ? number
    : fallback;
}

function boundedString(value: unknown, maximum: number, fallback: string): string {
  return typeof value === 'string' && value.length <= maximum
    ? value
    : fallback;
}

function encodeSec(value: number | null): number {
  return value !== null && Number.isInteger(value) && value >= 0 && value <= 86400
    ? value
    : -1;
}

function encodeFirestoreSec(value: unknown): number {
  if (typeof value !== 'number') return -1;
  const number = value;
  return Number.isInteger(number) && number >= 0 && number <= 86400 ? number : -1;
}

function decodeFirestoreSec(value: unknown): number | null {
  if (typeof value !== 'number') return null;
  const number = value;
  return Number.isInteger(number) && number >= 0 && number <= 86400 ? number : null;
}
