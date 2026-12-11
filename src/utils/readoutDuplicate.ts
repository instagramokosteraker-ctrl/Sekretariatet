import {
  logicalFingerprint,
  normalizeReadoutTime,
  type LogicalReadoutFingerprintInput,
} from './readoutIdentity';

export interface ReadoutDuplicatePayload {
  competitionId: string;
  competitorId: string;
  siNumber: number;
  cardSeries: string;
  checkTimeSec: number | null;
  startTimeSec: number | null;
  finishTimeSec: number | null;
  punchCodes: readonly number[];
  punchTimes: readonly number[];
}

export interface ReadoutReceiptDuplicateCandidate {
  id: string;
  status: unknown;
  competitorId: unknown;
  currentCompetitorId?: unknown;
  siNumber: unknown;
  cardSeries: unknown;
  checkTimeSec: unknown;
  startTimeSec: unknown;
  finishTimeSec: unknown;
  punchCodes: unknown;
  punchTimes: unknown;
  rawHex?: unknown;
}

function isNullableReadoutTime(
  value: unknown
): value is number | null {
  return (
    value === null ||
    value === -1 ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

function toFingerprintInput(
  payload: ReadoutDuplicatePayload
): LogicalReadoutFingerprintInput {
  return {
    competitionId: payload.competitionId,
    competitorId: payload.competitorId,
    siNumber: payload.siNumber,
    cardSeries: payload.cardSeries,
    checkTimeSec: normalizeReadoutTime(payload.checkTimeSec),
    startTimeSec: normalizeReadoutTime(payload.startTimeSec),
    finishTimeSec: normalizeReadoutTime(payload.finishTimeSec),
    punchCodes: payload.punchCodes,
    punchTimes: payload.punchTimes,
  };
}

function toReceiptFingerprint(
  receipt: ReadoutReceiptDuplicateCandidate,
  competitionId: string
): string | null {
  if (
    typeof receipt.siNumber !== 'number' ||
    typeof receipt.cardSeries !== 'string' ||
    !isNullableReadoutTime(receipt.checkTimeSec) ||
    !isNullableReadoutTime(receipt.startTimeSec) ||
    !isNullableReadoutTime(receipt.finishTimeSec) ||
    !Array.isArray(receipt.punchCodes) ||
    !Array.isArray(receipt.punchTimes)
  ) {
    return null;
  }

  try {
    return logicalFingerprint({
      competitionId,
      currentCompetitorId: receipt.currentCompetitorId,
      competitorId: receipt.competitorId,
      siNumber: receipt.siNumber,
      cardSeries: receipt.cardSeries,
      checkTimeSec: normalizeReadoutTime(receipt.checkTimeSec),
      startTimeSec: normalizeReadoutTime(receipt.startTimeSec),
      finishTimeSec: normalizeReadoutTime(receipt.finishTimeSec),
      punchCodes: receipt.punchCodes,
      punchTimes: receipt.punchTimes,
    });
  } catch {
    return null;
  }
}

export function findExactProcessedReadoutDuplicateId(
  receipts: readonly ReadoutReceiptDuplicateCandidate[],
  currentReadoutId: string,
  payload: ReadoutDuplicatePayload
): string | null {
  const payloadFingerprint = logicalFingerprint(toFingerprintInput(payload));
  const duplicate = receipts.find(
    (receipt) =>
      receipt.id !== currentReadoutId &&
      receipt.status === 'PROCESSED' &&
      toReceiptFingerprint(receipt, payload.competitionId) === payloadFingerprint
  );

  return duplicate?.id ?? null;
}
