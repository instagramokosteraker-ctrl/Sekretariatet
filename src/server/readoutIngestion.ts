import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import {
  findExactProcessedReadoutDuplicateId,
  type ReadoutReceiptDuplicateCandidate,
} from '../utils/readoutDuplicate';
import { declareCompetitorMutation } from '../utils/siAssignmentDiagnostics';
import {
  createPublicResultDocumentFromFirestore,
  projectPublicCourseSplits,
} from '../utils/publicResultProjection';
import {
  logicalFingerprint,
  isRawPayloadDigest,
  matchesExactReplayOwner,
  matchesRawPayloadIdentity,
  resolveReceiptOwner,
  UNOWNED_RECEIPT_OWNER,
} from '../utils/readoutIdentity';
import {
  reserveLogicalReadoutKeyInTransaction,
} from './logicalReadoutKeyReservation';
import {
  createLogicalReadoutKeyMonitoringEvent,
  recordLogicalReadoutKeyEvent,
  type LogicalReadoutKeyMonitoringEvent,
} from './logicalReadoutKeyMonitoring';
import type { LogicalReadoutKeyInput } from '../utils/logicalReadoutKey';
import {
  isAtomicLogicalReadoutKeysEnabled,
  isRetryableLogicalReadoutTransactionError,
} from './logicalReadoutKeyFeatureFlag';

export interface ReadoutIngestionActor {
  uid: string;
}

export interface ReadoutIngestionInput {
  competitorId: string;
  siNumber: number;
  cardSeries: string;
  stationCode: number;
  checkTimeSec: number;
  startTimeSec: number;
  finishTimeSec: number;
  punchCodes: number[];
  punchTimes: number[];
  rawHex: string;
  rawPayloadDigest?: string;
  result: {
    status: 'OK' | 'MP';
    checkTimeSec: number;
    startTimeSec: number;
    finishTimeSec: number;
    runningTimeSec: number;
    readoutAtIso: string;
    courseSplits?: unknown;
  };
}

export interface ReadoutIngestionResult {
  status: 'PROCESSED' | 'UNKNOWN' | 'DUPLICATE';
  competitorId: string | null;
  duplicateReceiptId: string | null;
  replayed: boolean;
}

export interface UnknownReadoutIngestionInput {
  siNumber: number;
  cardSeries: string;
  stationCode: number;
  checkTimeSec: number;
  startTimeSec: number;
  finishTimeSec: number;
  punchCodes: number[];
  punchTimes: number[];
  rawHex: string;
  rawPayloadDigest?: string;
}

export interface UnknownReadoutIngestionResult {
  status: 'UNKNOWN';
  competitorId: null;
  replayed: boolean;
}

export class ReadoutIngestionError extends Error {
  constructor(
    readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = 'ReadoutIngestionError';
  }
}

const VALID_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const READOUT_ROLES = new Set(['READOUT', 'FOREST', 'SPEAKER']);

function requireId(value: string, label: string): string {
  if (!VALID_ID.test(value)) {
    throw new ReadoutIngestionError(400, `Invalid ${label}.`);
  }
  return value;
}

function isBoundedInteger(value: unknown, min: number, max: number): value is number {
  return Number.isInteger(value) && Number(value) >= min && Number(value) <= max;
}

function validateInput(value: unknown): ReadoutIngestionInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ReadoutIngestionError(400, 'Readout data is invalid.');
  }
  const input = value as Record<string, unknown>;
  const result = input.result;
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new ReadoutIngestionError(400, 'Readout result is invalid.');
  }
  const candidate = result as Record<string, unknown>;
  if (
    typeof input.competitorId !== 'string' ||
    !VALID_ID.test(input.competitorId) ||
    !isBoundedInteger(input.siNumber, 1, 99999999) ||
    typeof input.cardSeries !== 'string' ||
    input.cardSeries.length < 1 ||
    input.cardSeries.length > 24 ||
    !isBoundedInteger(input.stationCode, 1, 999) ||
    !isBoundedInteger(input.checkTimeSec, -1, 86400) ||
    !isBoundedInteger(input.startTimeSec, -1, 86400) ||
    !isBoundedInteger(input.finishTimeSec, -1, 86400) ||
    !Array.isArray(input.punchCodes) ||
    !Array.isArray(input.punchTimes) ||
    input.punchCodes.length > 192 ||
    input.punchCodes.length !== input.punchTimes.length ||
    input.punchCodes.some((code) => !isBoundedInteger(code, 1, 999)) ||
    input.punchTimes.some((time) => !isBoundedInteger(time, 0, 86400)) ||
    typeof input.rawHex !== 'string' ||
    input.rawHex.length > 2000 ||
    (input.rawPayloadDigest !== undefined &&
      !isRawPayloadDigest(input.rawPayloadDigest)) ||
    (candidate.status !== 'OK' && candidate.status !== 'MP') ||
    !isBoundedInteger(candidate.checkTimeSec, -1, 86400) ||
    !isBoundedInteger(candidate.startTimeSec, -1, 86400) ||
    !isBoundedInteger(candidate.finishTimeSec, -1, 86400) ||
    !isBoundedInteger(candidate.runningTimeSec, -1, 86400) ||
    typeof candidate.readoutAtIso !== 'string' ||
    candidate.readoutAtIso.length < 1 ||
    candidate.readoutAtIso.length > 40
  ) {
    throw new ReadoutIngestionError(400, 'Readout data is invalid.');
  }
  return {
    competitorId: input.competitorId,
    siNumber: input.siNumber,
    cardSeries: input.cardSeries,
    stationCode: input.stationCode,
    checkTimeSec: input.checkTimeSec,
    startTimeSec: input.startTimeSec,
    finishTimeSec: input.finishTimeSec,
    punchCodes: input.punchCodes,
    punchTimes: input.punchTimes,
    rawHex: input.rawHex,
    ...(input.rawPayloadDigest !== undefined
      ? { rawPayloadDigest: input.rawPayloadDigest }
      : {}),
    result: {
      status: candidate.status,
      checkTimeSec: candidate.checkTimeSec,
      startTimeSec: candidate.startTimeSec,
      finishTimeSec: candidate.finishTimeSec,
      runningTimeSec: candidate.runningTimeSec,
      readoutAtIso: candidate.readoutAtIso,
      courseSplits: projectPublicCourseSplits(candidate.courseSplits),
    },
  };
}

function validateUnknownInput(value: unknown): UnknownReadoutIngestionInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ReadoutIngestionError(400, 'Readout data is invalid.');
  }
  const input = value as Record<string, unknown>;
  if (
    !isBoundedInteger(input.siNumber, 1, 99999999) ||
    typeof input.cardSeries !== 'string' ||
    input.cardSeries.length < 1 ||
    input.cardSeries.length > 24 ||
    !isBoundedInteger(input.stationCode, 1, 999) ||
    !isBoundedInteger(input.checkTimeSec, -1, 86400) ||
    !isBoundedInteger(input.startTimeSec, -1, 86400) ||
    !isBoundedInteger(input.finishTimeSec, -1, 86400) ||
    !Array.isArray(input.punchCodes) ||
    !Array.isArray(input.punchTimes) ||
    input.punchCodes.length > 192 ||
    input.punchCodes.length !== input.punchTimes.length ||
    input.punchCodes.some((code) => !isBoundedInteger(code, 1, 999)) ||
    input.punchTimes.some((time) => !isBoundedInteger(time, 0, 86400)) ||
    typeof input.rawHex !== 'string' ||
    input.rawHex.length > 2000 ||
    (input.rawPayloadDigest !== undefined &&
      !isRawPayloadDigest(input.rawPayloadDigest))
  ) {
    throw new ReadoutIngestionError(400, 'Readout data is invalid.');
  }
  return {
    siNumber: input.siNumber,
    cardSeries: input.cardSeries,
    stationCode: input.stationCode,
    checkTimeSec: input.checkTimeSec,
    startTimeSec: input.startTimeSec,
    finishTimeSec: input.finishTimeSec,
    punchCodes: input.punchCodes,
    punchTimes: input.punchTimes,
    rawHex: input.rawHex,
    ...(input.rawPayloadDigest !== undefined
      ? { rawPayloadDigest: input.rawPayloadDigest }
      : {}),
  };
}

function receiptMatchesPayload(
  receipt: Record<string, unknown>,
  input: ReadoutIngestionInput,
): boolean {
  return (
    receipt.siNumber === input.siNumber &&
    receipt.cardSeries === input.cardSeries &&
    receipt.stationCode === input.stationCode &&
    receipt.checkTimeSec === input.checkTimeSec &&
    receipt.startTimeSec === input.startTimeSec &&
    receipt.finishTimeSec === input.finishTimeSec &&
    JSON.stringify(receipt.punchCodes) === JSON.stringify(input.punchCodes) &&
    JSON.stringify(receipt.punchTimes) === JSON.stringify(input.punchTimes) &&
    matchesRawPayloadIdentity(
      receipt,
      input.rawHex,
      input.rawPayloadDigest
    ) &&
    matchesExactReplayOwner(receipt, input.competitorId)
  );
}

function isReadoutFingerprintTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) &&
    value >= -1 && value <= 86400;
}

function isUnknownReceiptLogicalDuplicate(
  receipt: Record<string, unknown>,
  competitionId: string,
  actorUid: string,
  input: UnknownReadoutIngestionInput
): boolean {
  if (
    receipt.competitionId !== competitionId ||
    receipt.status !== 'UNKNOWN' ||
    receipt.ownerUid !== actorUid ||
    receipt.competitorId !== '' ||
    resolveReceiptOwner(receipt) !== UNOWNED_RECEIPT_OWNER ||
    receipt.siNumber !== input.siNumber ||
    receipt.cardSeries !== input.cardSeries ||
    !isReadoutFingerprintTime(receipt.checkTimeSec) ||
    !isReadoutFingerprintTime(receipt.startTimeSec) ||
    !isReadoutFingerprintTime(receipt.finishTimeSec) ||
    !Array.isArray(receipt.punchCodes) ||
    !Array.isArray(receipt.punchTimes)
  ) {
    return false;
  }

  try {
    const fingerprintInput: LogicalReadoutKeyInput = {
      competitionId,
      competitorId: '',
      currentCompetitorId: '',
      siNumber: input.siNumber,
      cardSeries: input.cardSeries,
      checkTimeSec: input.checkTimeSec,
      startTimeSec: input.startTimeSec,
      finishTimeSec: input.finishTimeSec,
      punchCodes: input.punchCodes,
      punchTimes: input.punchTimes,
    };
    return logicalFingerprint({
      ...fingerprintInput,
      siNumber: Number(receipt.siNumber),
      cardSeries: String(receipt.cardSeries),
      checkTimeSec: receipt.checkTimeSec,
      startTimeSec: receipt.startTimeSec,
      finishTimeSec: receipt.finishTimeSec,
      punchCodes: receipt.punchCodes,
      punchTimes: receipt.punchTimes,
      competitorId: String(receipt.competitorId),
      currentCompetitorId:
        typeof receipt.currentCompetitorId === 'string'
          ? receipt.currentCompetitorId
          : '',
    }) === logicalFingerprint(fingerprintInput);
  } catch {
    return false;
  }
}

export async function ingestUnknownReadout(
  firestore: Firestore,
  actor: ReadoutIngestionActor,
  competitionIdInput: string,
  receiptIdInput: string,
  inputInput: unknown
): Promise<UnknownReadoutIngestionResult> {
  const competitionId = requireId(competitionIdInput, 'competition ID');
  const receiptId = requireId(receiptIdInput, 'readout receipt ID');
  const actorUid = requireId(actor.uid, 'user ID');
  const input = validateUnknownInput(inputInput);
  const atomicKeysEnabled = isAtomicLogicalReadoutKeysEnabled();
  const competitionRef = firestore.collection('competitions').doc(competitionId);
  const receiptCollection = competitionRef.collection('readoutReceipts');
  const receiptRef = receiptCollection.doc(receiptId);
  const adminRef = firestore.collection('admins').doc(actorUid);
  const officialRef = firestore.collection('roleAssignments').doc(actorUid);
  const receiptData = {
    receiptId,
    competitionId,
    ownerUid: actorUid,
    clientReadoutId: receiptId,
    siNumber: input.siNumber,
    cardSeries: input.cardSeries,
    stationCode: input.stationCode,
    checkTimeSec: input.checkTimeSec,
    startTimeSec: input.startTimeSec,
    finishTimeSec: input.finishTimeSec,
    punchCodes: input.punchCodes,
    punchTimes: input.punchTimes,
    rawHex: input.rawHex,
    ...(input.rawPayloadDigest !== undefined
      ? { rawPayloadDigest: input.rawPayloadDigest }
      : {}),
    status: 'UNKNOWN',
    competitorId: '',
  };

  const monitoring = {
    event: null as LogicalReadoutKeyMonitoringEvent | null,
  };
  try {
    const result = await firestore.runTransaction<UnknownReadoutIngestionResult>(
      async (transaction) => {
      monitoring.event = null;
      const [competitionSnapshot, adminSnapshot, officialSnapshot, receiptSnapshot] =
        await Promise.all([
          transaction.get(competitionRef),
          transaction.get(adminRef),
          transaction.get(officialRef),
          transaction.get(receiptRef),
        ]);
      if (!competitionSnapshot.exists) {
        throw new ReadoutIngestionError(404, 'Competition was not found.');
      }

      const adminRole = adminSnapshot.data()?.role;
      const officialRole = officialSnapshot.data()?.role;
      if (
        adminRole !== 'SUPER_ADMIN' &&
        adminRole !== 'RACE_ADMIN' &&
        !READOUT_ROLES.has(String(officialRole))
      ) {
        throw new ReadoutIngestionError(
          403,
          'A readout official or club administrator is required.'
        );
      }

      if (receiptSnapshot.exists) {
        const existingReceipt = receiptSnapshot.data() ?? {};
        const sameReceipt =
          existingReceipt.receiptId === receiptId &&
          existingReceipt.clientReadoutId === receiptId &&
          existingReceipt.competitionId === competitionId &&
          existingReceipt.ownerUid === actorUid &&
          isUnknownReceiptLogicalDuplicate(
            existingReceipt,
            competitionId,
            actorUid,
            input
          ) &&
          existingReceipt.stationCode === input.stationCode &&
          matchesRawPayloadIdentity(
            existingReceipt,
            input.rawHex,
            input.rawPayloadDigest
          );
        if (!sameReceipt) {
          throw new ReadoutIngestionError(
            409,
            'Readout ID is already used for another readout.'
          );
        }
        return { status: 'UNKNOWN', competitorId: null, replayed: true };
      }

      if (competitionSnapshot.data()?.status === 'COMPLETED') {
        throw new ReadoutIngestionError(409, 'The competition is completed.');
      }

      if (atomicKeysEnabled) {
        const candidateSnapshot = await transaction.get(
          receiptCollection.where('siNumber', '==', input.siNumber)
        );
        const duplicate = candidateSnapshot.docs.find((snapshot) =>
          isUnknownReceiptLogicalDuplicate(
            snapshot.data() ?? {},
            competitionId,
            actorUid,
            input
          )
        );
        if (duplicate) {
          return { status: 'UNKNOWN', competitorId: null, replayed: true };
        }

        const keyInput: LogicalReadoutKeyInput = {
          competitionId,
          competitorId: '',
          currentCompetitorId: '',
          actorUid,
          siNumber: input.siNumber,
          cardSeries: input.cardSeries,
          checkTimeSec: input.checkTimeSec,
          startTimeSec: input.startTimeSec,
          finishTimeSec: input.finishTimeSec,
          punchCodes: input.punchCodes,
          punchTimes: input.punchTimes,
        };
        const reservation = await reserveLogicalReadoutKeyInTransaction(
          firestore,
          transaction,
          {
            competitionId,
            clientReadoutId: receiptId,
            keyInput,
            receiptData: {
              ...receiptData,
              currentCompetitorId: '',
            },
          }
        );
        monitoring.event = createLogicalReadoutKeyMonitoringEvent(
          competitionId,
          receiptId,
          'ingest_unknown_readout',
          reservation
        );
        if (reservation.status === 'RESERVED') {
          return { status: 'UNKNOWN', competitorId: null, replayed: false };
        }
        if (reservation.status === 'ALREADY_EXISTS') {
          const existingReceipt = reservation.existingReceiptData ?? {};
          if (
            existingReceipt.receiptId !== reservation.existingReceiptId ||
            !isUnknownReceiptLogicalDuplicate(
              existingReceipt,
              competitionId,
              actorUid,
              input
            ) ||
            existingReceipt.stationCode !== input.stationCode
          ) {
            monitoring.event = {
              competitionId,
              clientReadoutId: receiptId,
              operation: 'ingest_unknown_readout',
              outcome: 'CONFLICT',
              reason: 'KEY_RECEIPT_INCONSISTENT',
            };
            throw new ReadoutIngestionError(
              409,
              'The logical key points to an inconsistent receipt.'
            );
          }
          return { status: 'UNKNOWN', competitorId: null, replayed: true };
        }
        if (reservation.status === 'CONFLICT') {
          throw new ReadoutIngestionError(409, reservation.message);
        }
        throw new ReadoutIngestionError(
          503,
          'Logical readout reservation is temporarily unavailable.'
        );
      }

      transaction.create(receiptRef, {
        ...receiptData,
        createdAt: FieldValue.serverTimestamp(),
      });
      return { status: 'UNKNOWN', competitorId: null, replayed: false };
    });
    if (monitoring.event) recordLogicalReadoutKeyEvent(monitoring.event);
    return result;
  } catch (error) {
    const event = monitoring.event;
    if (event) {
      if (isRetryableLogicalReadoutTransactionError(error)) {
        recordLogicalReadoutKeyEvent({
          ...event,
          outcome: 'RETRYABLE_ERROR',
          reason: 'TRANSACTION_RETRYABLE_ERROR',
        });
      } else if (
        event.outcome === 'CONFLICT' ||
        event.outcome === 'RETRYABLE_ERROR'
      ) {
        recordLogicalReadoutKeyEvent(event);
      }
    }
    if (
      atomicKeysEnabled &&
      isRetryableLogicalReadoutTransactionError(error)
    ) {
      throw new ReadoutIngestionError(
        503,
        'Readout transaction is temporarily unavailable.'
      );
    }
    throw error;
  }
}

export async function ingestReadout(
  firestore: Firestore,
  actor: ReadoutIngestionActor,
  competitionIdInput: string,
  receiptIdInput: string,
  inputInput: unknown
): Promise<ReadoutIngestionResult> {
  const competitionId = requireId(competitionIdInput, 'competition ID');
  const receiptId = requireId(receiptIdInput, 'readout receipt ID');
  const actorUid = requireId(actor.uid, 'user ID');
  const input = validateInput(inputInput);

  const competitionRef = firestore.collection('competitions').doc(competitionId);
  const competitorRef = competitionRef.collection('competitors').doc(input.competitorId);
  const receiptRef = competitionRef.collection('readoutReceipts').doc(receiptId);
  const adminRef = firestore.collection('admins').doc(actorUid);
  const officialRef = firestore.collection('roleAssignments').doc(actorUid);
  const receiptCollection = competitionRef.collection('readoutReceipts');
  const publicResultRef = competitionRef
    .collection('publicResults')
    .doc(input.competitorId);
  const atomicKeysEnabled = isAtomicLogicalReadoutKeysEnabled();
  const receiptData = {
    receiptId,
    competitionId,
    ownerUid: actorUid,
    clientReadoutId: receiptId,
    siNumber: input.siNumber,
    cardSeries: input.cardSeries,
    stationCode: input.stationCode,
    checkTimeSec: input.checkTimeSec,
    startTimeSec: input.startTimeSec,
    finishTimeSec: input.finishTimeSec,
    punchCodes: input.punchCodes,
    punchTimes: input.punchTimes,
    rawHex: input.rawHex,
    ...(atomicKeysEnabled && input.rawPayloadDigest !== undefined
      ? { rawPayloadDigest: input.rawPayloadDigest }
      : {}),
    status: 'PROCESSED',
    competitorId: input.competitorId,
    currentCompetitorId: input.competitorId,
  };

  const monitoring = {
    event: null as LogicalReadoutKeyMonitoringEvent | null,
  };
  try {
    const result = await firestore.runTransaction<ReadoutIngestionResult>(
      async (transaction) => {
    monitoring.event = null;
    const [
      competitionSnapshot,
      adminSnapshot,
      officialSnapshot,
      receiptSnapshot,
      competitorSnapshot,
    ] = await Promise.all([
      transaction.get(competitionRef),
      transaction.get(adminRef),
      transaction.get(officialRef),
      transaction.get(receiptRef),
      transaction.get(competitorRef),
    ]);

    if (!competitionSnapshot.exists) {
      throw new ReadoutIngestionError(404, 'Competition was not found.');
    }

    const competition = competitionSnapshot.data() ?? {};
    const adminRole = adminSnapshot.data()?.role;
    const officialRole = officialSnapshot.data()?.role;
    const isSuperAdmin = adminRole === 'SUPER_ADMIN';
    const isRaceAdmin = adminRole === 'RACE_ADMIN';
    if (!isSuperAdmin && !isRaceAdmin && !READOUT_ROLES.has(String(officialRole))) {
      throw new ReadoutIngestionError(403, 'A readout official or club administrator is required.');
    }

    if (receiptSnapshot.exists) {
      const existingReceipt = receiptSnapshot.data() ?? {};
      if (!receiptMatchesPayload(existingReceipt, input)) {
        throw new ReadoutIngestionError(409, 'Readout ID is already used for another readout.');
      }
      if (existingReceipt.status === 'UNKNOWN') {
        return {
          status: 'UNKNOWN',
          competitorId: null,
          duplicateReceiptId: null,
          replayed: true,
        };
      }
      if (
        existingReceipt.status !== 'PROCESSED' ||
        typeof existingReceipt.competitorId !== 'string'
      ) {
        throw new ReadoutIngestionError(409, 'Processed readout receipt is inconsistent.');
      }
      return {
        status: 'PROCESSED',
        competitorId:
          typeof existingReceipt.currentCompetitorId === 'string'
            ? existingReceipt.currentCompetitorId
            : existingReceipt.competitorId,
        duplicateReceiptId: null,
        replayed: true,
      };
    }

    if (competition.status === 'COMPLETED') {
      throw new ReadoutIngestionError(409, 'The competition is completed.');
    }
    if (
      !competitorSnapshot.exists ||
      Number(competitorSnapshot.data()?.siNumber) !== input.siNumber
    ) {
      throw new ReadoutIngestionError(409, 'The selected competitor no longer has this SI number.');
    }

    const [originalOwnerReceiptsSnapshot, currentOwnerReceiptsSnapshot] =
      await Promise.all([
        transaction.get(
          receiptCollection.where('competitorId', '==', input.competitorId)
        ),
        transaction.get(
          receiptCollection.where(
            'currentCompetitorId',
            '==',
            input.competitorId
          )
        ),
      ]);
    const matchingReceipts = new Map(
      [
        ...originalOwnerReceiptsSnapshot.docs,
        ...currentOwnerReceiptsSnapshot.docs,
      ].map((snapshot) => [snapshot.id, snapshot] as const)
    );
    const receiptCandidates: ReadoutReceiptDuplicateCandidate[] =
      [...matchingReceipts.values()].map((snapshot) => {
        const receipt = snapshot.data();
        return {
          id: snapshot.id,
          status: receipt.status,
          competitorId: receipt.competitorId,
          currentCompetitorId: receipt.currentCompetitorId,
          siNumber: receipt.siNumber,
          cardSeries: receipt.cardSeries,
          checkTimeSec: receipt.checkTimeSec,
          startTimeSec: receipt.startTimeSec,
          finishTimeSec: receipt.finishTimeSec,
          punchCodes: receipt.punchCodes,
          punchTimes: receipt.punchTimes,
        };
      });
    const duplicatePayload = {
      competitionId,
      competitorId: input.competitorId,
      siNumber: input.siNumber,
      cardSeries: input.cardSeries,
      checkTimeSec: input.checkTimeSec,
      startTimeSec: input.startTimeSec,
      finishTimeSec: input.finishTimeSec,
      punchCodes: input.punchCodes,
      punchTimes: input.punchTimes,
      ...(input.rawPayloadDigest !== undefined
        ? { rawPayloadDigest: input.rawPayloadDigest }
        : {}),
    };
    const duplicateReceiptId = findExactProcessedReadoutDuplicateId(
      receiptCandidates,
      receiptId,
      duplicatePayload
    );
    if (duplicateReceiptId) {
      const duplicateReceipt = receiptCandidates.find(
        (candidate) => candidate.id === duplicateReceiptId
      );
      return {
        status: 'DUPLICATE',
        competitorId:
          typeof duplicateReceipt?.currentCompetitorId === 'string'
            ? duplicateReceipt.currentCompetitorId
            : input.competitorId,
        duplicateReceiptId,
        replayed: false,
      };
    }

    if (atomicKeysEnabled) {
      const keyInput: LogicalReadoutKeyInput = {
        competitionId,
        competitorId: input.competitorId,
        currentCompetitorId: input.competitorId,
        actorUid,
        siNumber: input.siNumber,
        cardSeries: input.cardSeries,
        checkTimeSec: input.checkTimeSec,
        startTimeSec: input.startTimeSec,
        finishTimeSec: input.finishTimeSec,
        punchCodes: input.punchCodes,
        punchTimes: input.punchTimes,
      };
      const reservation = await reserveLogicalReadoutKeyInTransaction(
        firestore,
        transaction,
        {
          competitionId,
          clientReadoutId: receiptId,
          keyInput,
          receiptData,
        }
      );
      monitoring.event = createLogicalReadoutKeyMonitoringEvent(
        competitionId,
        receiptId,
        'ingest_readout',
        reservation
      );
      switch (reservation.status) {
        case 'RESERVED':
          break;
        case 'ALREADY_EXISTS': {
          const existingReceipt = reservation.existingReceiptData ?? {};
          const existingCandidate: ReadoutReceiptDuplicateCandidate = {
            id: reservation.existingReceiptId,
            status: existingReceipt.status,
            competitorId: existingReceipt.competitorId,
            currentCompetitorId: existingReceipt.currentCompetitorId,
            siNumber: existingReceipt.siNumber,
            cardSeries: existingReceipt.cardSeries,
            checkTimeSec: existingReceipt.checkTimeSec,
            startTimeSec: existingReceipt.startTimeSec,
            finishTimeSec: existingReceipt.finishTimeSec,
            punchCodes: existingReceipt.punchCodes,
            punchTimes: existingReceipt.punchTimes,
          };
          const matchedReceiptId = findExactProcessedReadoutDuplicateId(
            [existingCandidate],
            receiptId,
            duplicatePayload
          );
          const existingOwner = resolveReceiptOwner(existingReceipt);
          if (
            !matchedReceiptId ||
            existingOwner === UNOWNED_RECEIPT_OWNER
          ) {
            monitoring.event = {
              competitionId,
              clientReadoutId: receiptId,
              operation: 'ingest_readout',
              outcome: 'CONFLICT',
              reason: 'KEY_RECEIPT_INCONSISTENT',
            };
            throw new ReadoutIngestionError(
              409,
              'The logical key points to an inconsistent receipt.'
            );
          }
          return {
            status: 'DUPLICATE',
            competitorId: existingOwner,
            duplicateReceiptId: matchedReceiptId,
            replayed: false,
          };
        }
        case 'CONFLICT':
          throw new ReadoutIngestionError(409, reservation.message);
        case 'RETRYABLE_ERROR':
          throw new ReadoutIngestionError(
            503,
            'Logical readout reservation is temporarily unavailable.'
          );
      }
    }

    declareCompetitorMutation({
      source: 'submitReadoutToFirestore',
      operation: 'UPDATE',
      competitionId,
      competitorId: input.competitorId,
      siNumber: input.siNumber,
      assignmentHandling: {
        mode: 'LEGACY',
        reason: 'Readout result update does not validate SI assignment ownership.',
      },
      identityAffecting: false,
    });
    const competitor = competitorSnapshot.data() ?? {};
    const previousStatus = String(competitor.status || 'REGISTERED');
    const wasFinished =
      previousStatus === 'OK' ||
      previousStatus === 'MP' ||
      previousStatus === 'DNF' ||
      previousStatus === 'PRELIMINARY_FIN';
    const finishedCount = Math.max(0, Number(competition.finishedCount) || 0);
    const competitorCount = Math.max(0, Number(competition.competitorCount) || 0);
    const serverTimestamp = FieldValue.serverTimestamp();
    const updatedCompetitor = {
      ...competitor,
      status: input.result.status,
      checkTimeSec: input.result.checkTimeSec,
      startTimeSec: input.result.startTimeSec,
      finishTimeSec: input.result.finishTimeSec,
      runningTimeSec: input.result.runningTimeSec,
      courseSplits: input.result.courseSplits,
    };

    transaction.update(competitorRef, {
      status: input.result.status,
      checkTimeSec: input.result.checkTimeSec,
      startTimeSec: input.result.startTimeSec,
      finishTimeSec: input.result.finishTimeSec,
      runningTimeSec: input.result.runningTimeSec,
      readoutAtIso: input.result.readoutAtIso,
      punchCodes: input.punchCodes,
      punchTimes: input.punchTimes,
      updatedAt: serverTimestamp,
    });
    transaction.set(
      publicResultRef,
      {
        ...createPublicResultDocumentFromFirestore(
          competitionId,
          input.competitorId,
          updatedCompetitor,
          undefined,
          input.result.courseSplits
        ),
        updatedAt: serverTimestamp,
      },
      { merge: true }
    );
    transaction.update(competitionRef, {
      finishedCount: Math.min(
        competitorCount,
        finishedCount + (wasFinished ? 0 : 1)
      ),
      updatedAt: serverTimestamp,
    });
    if (!atomicKeysEnabled) {
      transaction.create(receiptRef, {
        ...receiptData,
        createdAt: serverTimestamp,
      });
    }
    return {
      status: 'PROCESSED',
      competitorId: input.competitorId,
      duplicateReceiptId: null,
      replayed: false,
    };
    });
    if (monitoring.event) recordLogicalReadoutKeyEvent(monitoring.event);
    return result;
  } catch (error) {
    const event = monitoring.event;
    if (event) {
      if (isRetryableLogicalReadoutTransactionError(error)) {
        recordLogicalReadoutKeyEvent({
          ...event,
          outcome: 'RETRYABLE_ERROR',
          reason: 'TRANSACTION_RETRYABLE_ERROR',
        });
      } else if (
        event.outcome === 'CONFLICT' ||
        event.outcome === 'RETRYABLE_ERROR'
      ) {
        recordLogicalReadoutKeyEvent(event);
      }
    }
    if (
      atomicKeysEnabled &&
      isRetryableLogicalReadoutTransactionError(error)
    ) {
      throw new ReadoutIngestionError(
        503,
        'Readout transaction is temporarily unavailable.'
      );
    }
    throw error;
  }
}
