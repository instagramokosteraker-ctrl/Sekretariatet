export function calculateSkinkloppetDiff(
  guessedTimeSec: number | null | undefined,
  actualTimeSec: number | null | undefined
): number | null {
  if (
    guessedTimeSec === null ||
    guessedTimeSec === undefined ||
    actualTimeSec === null ||
    actualTimeSec === undefined ||
    !Number.isFinite(guessedTimeSec) ||
    !Number.isFinite(actualTimeSec)
  ) {
    return null;
  }
  return Math.abs(actualTimeSec - guessedTimeSec);
}

export function sortSkinkloppetResults<T>(
  results: T[],
  getGuessedTimeSec: (result: T) => number | null | undefined,
  getActualTimeSec: (result: T) => number | null | undefined
): T[] {
  return [...results].sort((a, b) => {
    const diffA = calculateSkinkloppetDiff(
      getGuessedTimeSec(a),
      getActualTimeSec(a)
    );
    const diffB = calculateSkinkloppetDiff(
      getGuessedTimeSec(b),
      getActualTimeSec(b)
    );
    const normalizedA =
      diffA === null ? Number.POSITIVE_INFINITY : diffA;
    const normalizedB =
      diffB === null ? Number.POSITIVE_INFINITY : diffB;
    if (normalizedA === normalizedB) return 0;
    return normalizedA < normalizedB ? -1 : 1;
  });
}
