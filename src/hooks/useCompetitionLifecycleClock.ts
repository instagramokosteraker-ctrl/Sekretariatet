import { useEffect, useState } from 'react';
import {
  getCompetitionStartTimestamp,
  type CompetitionLifecycleInput,
} from '../utils/competitionLifecycle';

const MAX_TIMEOUT_MS = 2_147_000_000;

export function useCompetitionLifecycleClock(
  competitions: readonly CompetitionLifecycleInput[]
): number {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const now = Date.now();
    const nextStart = competitions.reduce<number | null>(
      (nearest, competition) => {
        if (
          competition.statusOverride ||
          competition.status === 'LIVE' ||
          competition.status === 'COMPLETED'
        ) {
          return nearest;
        }
        const start = getCompetitionStartTimestamp(competition);
        if (start === null || start <= now) return nearest;
        return nearest === null || start < nearest ? start : nearest;
      },
      null
    );

    const refresh = () => setNowMs(Date.now());
    const timer =
      nextStart === null
        ? null
        : window.setTimeout(
            refresh,
            Math.min(nextStart - now, MAX_TIMEOUT_MS)
          );
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);

    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [competitions, nowMs]);

  return nowMs;
}
