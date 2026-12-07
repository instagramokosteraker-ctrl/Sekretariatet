export interface RogainingScore {
  grossPoints: number;
  penaltyPoints: number;
  points: number;
  overtimeSec: number;
}

export function sortRogainingResults<T>(
  results: T[],
  getPoints: (result: T) => number | null | undefined,
  getElapsedTimeSec: (result: T) => number | null | undefined
): T[] {
  return [...results].sort((a, b) => {
    const pointsDiff = (getPoints(b) ?? 0) - (getPoints(a) ?? 0);
    if (pointsDiff !== 0) return pointsDiff;
    const timeA = getElapsedTimeSec(a);
    const timeB = getElapsedTimeSec(b);
    const normalizedA =
      timeA !== null && timeA !== undefined && Number.isFinite(timeA)
        ? timeA
        : Number.POSITIVE_INFINITY;
    const normalizedB =
      timeB !== null && timeB !== undefined && Number.isFinite(timeB)
        ? timeB
        : Number.POSITIVE_INFINITY;
    if (normalizedA === normalizedB) return 0;
    return normalizedA < normalizedB ? -1 : 1;
  });
}

export function calculateRogainingScore(
  grossPoints: number,
  elapsedTimeSec: number,
  maxTimeSec: number,
  penaltyPerStartedMinute: number
): RogainingScore {
  const overtimeSec = Math.max(0, elapsedTimeSec - maxTimeSec);
  const penaltyPoints =
    overtimeSec > 0
      ? Math.ceil(overtimeSec / 60) * penaltyPerStartedMinute
      : 0;
  return {
    grossPoints,
    penaltyPoints,
    points: grossPoints - penaltyPoints,
    overtimeSec,
  };
}
