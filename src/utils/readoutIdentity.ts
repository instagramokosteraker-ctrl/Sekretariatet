export const UNOWNED_RECEIPT_OWNER = '<UNOWNED>';

const VALID_OWNER_ID = /^[a-zA-Z0-9_-]{1,128}$/;

export interface ReceiptOwnerFields {
  currentCompetitorId?: unknown;
  competitorId?: unknown;
}

export interface PunchPair {
  code: number;
  timeSec: number;
}

export interface LogicalReadoutFingerprintInput {
  competitionId: string;
  currentCompetitorId?: unknown;
  competitorId?: unknown;
  siNumber: number;
  cardSeries: string;
  checkTimeSec: number | null;
  startTimeSec: number | null;
  finishTimeSec: number | null;
  punchCodes: readonly number[];
  punchTimes: readonly number[];
}

function isValidOwnerId(value: unknown): value is string {
  return typeof value === 'string' && VALID_OWNER_ID.test(value);
}

export function resolveReceiptOwner(
  receipt: ReceiptOwnerFields
): string {
  if (isValidOwnerId(receipt.currentCompetitorId)) {
    return receipt.currentCompetitorId;
  }
  if (isValidOwnerId(receipt.competitorId)) {
    return receipt.competitorId;
  }
  return UNOWNED_RECEIPT_OWNER;
}

export function normalizeReadoutTime(
  value: number | null | undefined
): number | null {
  if (value === null || value === undefined || value === -1) {
    return null;
  }
  if (!Number.isFinite(value)) {
    throw new Error('Readout time is not finite.');
  }
  return value;
}

export function normalizeOrderedPunchPairs(
  punchCodes: readonly number[],
  punchTimes: readonly number[]
): PunchPair[] {
  if (punchCodes.length !== punchTimes.length) {
    throw new Error('Punch codes and times have different lengths.');
  }

  const pairs = punchCodes.map((code, index) => {
    const timeSec = punchTimes[index];
    if (
      !Number.isInteger(code) ||
      code < 1 ||
      code > 999 ||
      !Number.isInteger(timeSec) ||
      timeSec < 0 ||
      timeSec > 86400
    ) {
      throw new Error('Punch pair is invalid.');
    }
    return { code, timeSec };
  });

  return pairs.sort(
    (left, right) =>
      left.timeSec - right.timeSec || left.code - right.code
  );
}

export function logicalFingerprint(
  input: LogicalReadoutFingerprintInput
): string {
  return JSON.stringify({
    competitionId: input.competitionId,
    owner: resolveReceiptOwner(input),
    siNumber: input.siNumber,
    cardSeries: input.cardSeries,
    checkTimeSec: normalizeReadoutTime(input.checkTimeSec),
    startTimeSec: normalizeReadoutTime(input.startTimeSec),
    finishTimeSec: normalizeReadoutTime(input.finishTimeSec),
    punches: normalizeOrderedPunchPairs(input.punchCodes, input.punchTimes),
  });
}
