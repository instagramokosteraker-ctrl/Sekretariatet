import type { EventLifecycleStatus } from '../types/sportident';
import { getScheduledStartTimestamp } from './effectiveRunnerStatus';

export interface CompetitionLifecycleInput {
  status?: EventLifecycleStatus;
  statusOverride?: boolean;
  date: string;
  zeroTimeStr?: string;
  zeroTimeSec?: number;
}

function getZeroTimeSeconds(
  competition: CompetitionLifecycleInput
): number | null {
  if (
    Number.isInteger(competition.zeroTimeSec) &&
    competition.zeroTimeSec !== undefined &&
    competition.zeroTimeSec >= 0 &&
    competition.zeroTimeSec < 86400
  ) {
    return competition.zeroTimeSec;
  }

  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(
    competition.zeroTimeStr ?? ''
  );
  if (!match) return null;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] ?? 0);
}

export function getCompetitionStartTimestamp(
  competition: CompetitionLifecycleInput
): number | null {
  const zeroTimeSec = getZeroTimeSeconds(competition);
  return zeroTimeSec === null
    ? null
    : getScheduledStartTimestamp(competition.date, zeroTimeSec);
}

export function getEffectiveCompetitionStatus(
  competition: CompetitionLifecycleInput,
  nowMs = Date.now()
): EventLifecycleStatus {
  const storedStatus = competition.status ?? 'UPCOMING';
  if (
    competition.statusOverride ||
    storedStatus === 'LIVE' ||
    storedStatus === 'COMPLETED'
  ) {
    return storedStatus;
  }

  const startTimestamp = getCompetitionStartTimestamp(competition);
  if (startTimestamp === null) return storedStatus;
  return nowMs >= startTimestamp ? 'LIVE' : 'UPCOMING';
}

