import {
  FieldValue,
  type DocumentReference,
  type Firestore,
  type QuerySnapshot,
} from 'firebase-admin/firestore';
import { SI_CARD_ASSIGNMENT_SCHEMA_VERSION } from '../types/sportident';
import { createPublicResultDocumentFromFirestore } from '../utils/publicResultProjection';
import { isLogicalReadoutKeyDocument } from '../utils/logicalReadoutKey';

export interface ReadoutDeletionActor {
  uid: string;
}

export interface ReadoutDeletionResult {
  status: 'DELETED' | 'REPLAYED';
  readoutId: string;
  competitorId: string;
  competitorRemoved: boolean;
}

export interface UnknownReadoutDiscardResult {
  status: 'DISCARDED' | 'REPLAYED';
  readoutId: string;
}

export class ReadoutDeletionError extends Error {
  constructor(
    readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = 'ReadoutDeletionError';
  }
}

const VALID_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const READOUT_ROLES = new Set(['READOUT', 'FOREST', 'SPEAKER']);

function requireId(value: string, label: string): string {
  if (!VALID_ID.test(value)) {
    throw new ReadoutDeletionError(400, `Invalid ${label}.`);
  }
  return value;
}

function isValidOperationId(value: unknown): value is string {
  return typeof value === 'string' && /^readout-delete-[a-zA-Z0-9_-]{1,128}$/.test(value);
}

function sameNumberArray(left: unknown, right: unknown): boolean {
  return (
    Array.isArray(left) &&
    Array.isArray(right) &&
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function getLogicalKeyToRelease(
  keySnapshot: QuerySnapshot,
  readoutId: string
): DocumentReference | null {
  if (keySnapshot.empty) return null;
  if (keySnapshot.size !== 1) {
    throw new ReadoutDeletionError(
      409,
      'The readout has inconsistent logical key aliases.'
    );
  }
  const key = keySnapshot.docs[0];
  const data = key.data();
  if (
    !isLogicalReadoutKeyDocument(data) ||
    data.keyHash !== key.id ||
    data.clientReadoutId !== readoutId
  ) {
    throw new ReadoutDeletionError(
      409,
      'The readout logical key is inconsistent and cannot be safely released.'
    );
  }
  return key.ref;
}

export async function deleteReadoutResult(
  firestore: Firestore,
  actor: ReadoutDeletionActor,
  competitionIdInput: string,
  readoutIdInput: string,
  input: unknown
): Promise<ReadoutDeletionResult> {
  const competitionId = requireId(competitionIdInput, 'competition ID');
  const readoutId = requireId(readoutIdInput, 'readout ID');
  const actorUid = requireId(actor.uid, 'user ID');
  const operationId =
    input && typeof input === 'object' && !Array.isArray(input)
      ? (input as Record<string, unknown>).operationId
      : null;
  if (!isValidOperationId(operationId)) {
    throw new ReadoutDeletionError(400, 'A valid deletion operation ID is required.');
  }

  const competitionRef = firestore.collection('competitions').doc(competitionId);
  const receiptCollection = competitionRef.collection('readoutReceipts');
  const receiptRef = receiptCollection.doc(readoutId);
  const deletionRef = competitionRef.collection('readoutDeletions').doc(readoutId);
  const logicalKeyCollection = competitionRef.collection('logicalReadoutKeys');
  const adminRef = firestore.collection('admins').doc(actorUid);
  const officialRef = firestore.collection('roleAssignments').doc(actorUid);

  return firestore.runTransaction(async (transaction) => {
    const [
      competitionSnapshot,
      adminSnapshot,
      officialSnapshot,
      receiptSnapshot,
      deletionSnapshot,
    ] = await Promise.all([
      transaction.get(competitionRef),
      transaction.get(adminRef),
      transaction.get(officialRef),
      transaction.get(receiptRef),
      transaction.get(deletionRef),
    ]);
    if (!competitionSnapshot.exists) {
      throw new ReadoutDeletionError(404, 'Competition was not found.');
    }

    const competition = competitionSnapshot.data() ?? {};
    const adminRole = adminSnapshot.data()?.role;
    const officialRole = officialSnapshot.data()?.role;
    const isSuperAdmin = adminRole === 'SUPER_ADMIN';
    const isRaceAdmin = adminRole === 'RACE_ADMIN';
    if (!isSuperAdmin && !isRaceAdmin && !READOUT_ROLES.has(String(officialRole))) {
      throw new ReadoutDeletionError(403, 'An authorized readout official is required.');
    }
    if (isRaceAdmin && competition.ownerUid !== actorUid) {
      throw new ReadoutDeletionError(403, 'The caller does not own this competition.');
    }
    if (deletionSnapshot.exists) {
      const deletion = deletionSnapshot.data() ?? {};
      if (
        deletion.operationId !== operationId ||
        deletion.actorUid !== actorUid ||
        deletion.reason !== 'UNINTENDED_MP_READOUT'
      ) {
        throw new ReadoutDeletionError(409, 'This readout has already been removed.');
      }
      if (typeof deletion.competitorId !== 'string') {
        throw new ReadoutDeletionError(409, 'Readout deletion history is inconsistent.');
      }
      return {
        status: 'REPLAYED',
        readoutId,
        competitorId: deletion.competitorId,
        competitorRemoved: deletion.competitorRemoved === true,
      };
    }
    if (competition.status === 'COMPLETED' && !isSuperAdmin) {
      throw new ReadoutDeletionError(
        409,
        'Readout results cannot be removed from a completed competition.'
      );
    }
    if (!receiptSnapshot.exists) {
      throw new ReadoutDeletionError(404, 'Readout receipt was not found.');
    }

    const receipt = receiptSnapshot.data() ?? {};
    const competitorId =
      typeof receipt.currentCompetitorId === 'string'
        ? receipt.currentCompetitorId
        : receipt.competitorId;
    if (
      receipt.receiptId !== readoutId ||
      receipt.clientReadoutId !== readoutId ||
      receipt.competitionId !== competitionId ||
      receipt.status !== 'PROCESSED' ||
      typeof receipt.competitorId !== 'string' ||
      !VALID_ID.test(receipt.competitorId) ||
      competitorId !== receipt.competitorId
    ) {
      throw new ReadoutDeletionError(
        409,
        'Only an uncorrected processed readout can be removed.'
      );
    }

    const competitorRef = competitionRef.collection('competitors').doc(competitorId);
    const publicResultRef = competitionRef.collection('publicResults').doc(competitorId);
    const correctionCollection = competitionRef.collection('readoutCorrections');
    const [
      competitorSnapshot,
      publicResultSnapshot,
      correctionSnapshot,
      originalReceiptsSnapshot,
      currentReceiptsSnapshot,
      logicalKeySnapshot,
    ] = await Promise.all([
      transaction.get(competitorRef),
      transaction.get(publicResultRef),
      transaction.get(correctionCollection.where('readoutId', '==', readoutId)),
      transaction.get(receiptCollection.where('competitorId', '==', competitorId)),
      transaction.get(
        receiptCollection.where('currentCompetitorId', '==', competitorId)
      ),
      transaction.get(
        logicalKeyCollection.where('clientReadoutId', '==', readoutId)
      ),
    ]);
    if (!competitorSnapshot.exists) {
      throw new ReadoutDeletionError(409, 'The readout competitor no longer exists.');
    }
    const competitor = competitorSnapshot.data() ?? {};
    if (
      competitor.competitionId !== competitionId ||
      competitor.competitorId !== competitorId ||
      competitor.status !== 'MP' ||
      (typeof competitor.manualFinishTimeSec === 'number' &&
        competitor.manualFinishTimeSec >= 0) ||
      !sameNumberArray(competitor.punchCodes, receipt.punchCodes) ||
      !sameNumberArray(competitor.punchTimes, receipt.punchTimes)
    ) {
      throw new ReadoutDeletionError(
        409,
        'The competitor no longer has this removable MP readout.'
      );
    }
    if (correctionSnapshot.size > 0) {
      throw new ReadoutDeletionError(
        409,
        'A corrected readout cannot be removed with this action.'
      );
    }

    const relatedReceipts = new Map(
      [
        ...originalReceiptsSnapshot.docs,
        ...currentReceiptsSnapshot.docs,
        receiptSnapshot,
      ].map((snapshot) => [snapshot.id, snapshot] as const)
    );
    const activeReceipts = [...relatedReceipts.values()].filter((snapshot) => {
      const data = snapshot.data() ?? {};
      return (
        data.status === 'PROCESSED' &&
        (typeof data.currentCompetitorId === 'string'
          ? data.currentCompetitorId === competitorId
          : data.competitorId === competitorId)
      );
    });
    if (activeReceipts.length !== 1 || activeReceipts[0]?.id !== readoutId) {
      throw new ReadoutDeletionError(
        409,
        'Multiple readouts are associated with this competitor; no result was changed.'
      );
    }
    const logicalKeyToRelease = getLogicalKeyToRelease(
      logicalKeySnapshot,
      readoutId
    );

    const isReadoutCreatedCompetitor = competitor.readoutReceiptId === readoutId;
    const currentCompetitorCount = Number(competition.competitorCount);
    const currentFinishedCount = Number(competition.finishedCount);
    if (
      !Number.isInteger(currentCompetitorCount) ||
      currentCompetitorCount < Number(isReadoutCreatedCompetitor) ||
      !Number.isInteger(currentFinishedCount) ||
      currentFinishedCount < 1
    ) {
      throw new ReadoutDeletionError(409, 'Competition counters are invalid.');
    }

    const updatedAt = FieldValue.serverTimestamp();
    const priorResult = {
      status: competitor.status,
      finishTimeSec: competitor.finishTimeSec,
      runningTimeSec: competitor.runningTimeSec,
    };

    if (isReadoutCreatedCompetitor) {
      const siNumber = Number(competitor.siNumber);
      if (
        !Number.isInteger(siNumber) ||
        siNumber < 1 ||
        siNumber > 99999999 ||
        typeof competitor.cardSeries !== 'string' ||
        typeof competitor.ownerUid !== 'string'
      ) {
        throw new ReadoutDeletionError(409, 'The readout-created competitor identity is invalid.');
      }
      const assignmentRef = competitionRef
        .collection('siCardAssignments')
        .doc(String(siNumber));
      const assignmentSnapshot = await transaction.get(assignmentRef);
      const assignment = assignmentSnapshot.data() ?? {};
      if (
        !assignmentSnapshot.exists ||
        assignment.competitionId !== competitionId ||
        assignment.siNumber !== siNumber ||
        assignment.cardSeries !== competitor.cardSeries ||
        assignment.competitorId !== competitorId ||
        assignment.competitorDocumentId !== competitorId ||
        assignment.ownerUid !== competitor.ownerUid ||
        assignment.state !== 'ACTIVE' ||
        assignment.source !== 'READOUT' ||
        assignment.schemaVersion !== SI_CARD_ASSIGNMENT_SCHEMA_VERSION ||
        !Number.isInteger(assignment.assignmentVersion) ||
        Number(assignment.assignmentVersion) < 1 ||
        Number(assignment.assignmentVersion) >= 65535
      ) {
        throw new ReadoutDeletionError(
          409,
          'The SI-card assignment no longer matches the readout-created competitor.'
        );
      }
      transaction.update(assignmentRef, {
        state: 'RETIRED',
        assignmentVersion: Number(assignment.assignmentVersion) + 1,
        competitorId: null,
        competitorDocumentId: null,
        previousCompetitorId: competitorId,
        retiredAt: updatedAt,
        retirementReason: 'readout_result_removed',
        updatedAt,
      });
      transaction.delete(competitorRef);
      transaction.delete(publicResultRef);
      transaction.update(competitionRef, {
        competitorCount: currentCompetitorCount - 1,
        finishedCount: currentFinishedCount - 1,
        updatedAt,
      });
    } else {
      const resetCompetitor = {
        ...competitor,
        status: 'REGISTERED',
        checkTimeSec: -1,
        startTimeSec: -1,
        finishTimeSec: -1,
        runningTimeSec: -1,
        readoutAtIso: '',
        punchCodes: [],
        punchTimes: [],
      };
      transaction.update(competitorRef, {
        status: resetCompetitor.status,
        checkTimeSec: resetCompetitor.checkTimeSec,
        startTimeSec: resetCompetitor.startTimeSec,
        finishTimeSec: resetCompetitor.finishTimeSec,
        runningTimeSec: resetCompetitor.runningTimeSec,
        readoutAtIso: resetCompetitor.readoutAtIso,
        punchCodes: resetCompetitor.punchCodes,
        punchTimes: resetCompetitor.punchTimes,
        resultVerification: FieldValue.delete(),
        updatedAt,
      });
      transaction.set(
        publicResultRef,
        {
          ...createPublicResultDocumentFromFirestore(
            competitionId,
            competitorId,
            resetCompetitor,
            publicResultSnapshot.data()?.radioSplits,
            []
          ),
          updatedAt,
        },
        { merge: true }
      );
      transaction.update(competitionRef, {
        finishedCount: currentFinishedCount - 1,
        updatedAt,
      });
    }

    transaction.create(deletionRef, {
      operationId,
      readoutId,
      competitionId,
      competitorId,
      competitorRemoved: isReadoutCreatedCompetitor,
      reason: 'UNINTENDED_MP_READOUT',
      receiptStatus: 'DISCARDED',
      actorUid,
      actorRole: isSuperAdmin
        ? 'SUPER_ADMIN'
        : isRaceAdmin
          ? 'RACE_ADMIN'
          : String(officialRole),
      priorResult,
      createdAt: updatedAt,
    });
    transaction.update(receiptRef, {
      status: 'DISCARDED',
      discardedAt: updatedAt,
      discardedBy: actorUid,
      discardReason: 'UNINTENDED_MP_READOUT',
      updatedAt,
    });
    if (logicalKeyToRelease) transaction.delete(logicalKeyToRelease);
    return {
      status: 'DELETED',
      readoutId,
      competitorId,
      competitorRemoved: isReadoutCreatedCompetitor,
    };
  });
}

export async function discardUnknownReadout(
  firestore: Firestore,
  actor: ReadoutDeletionActor,
  competitionIdInput: string,
  readoutIdInput: string,
  input: unknown
): Promise<UnknownReadoutDiscardResult> {
  const competitionId = requireId(competitionIdInput, 'competition ID');
  const readoutId = requireId(readoutIdInput, 'readout ID');
  const actorUid = requireId(actor.uid, 'user ID');
  const operationId =
    input && typeof input === 'object' && !Array.isArray(input)
      ? (input as Record<string, unknown>).operationId
      : null;
  if (!isValidOperationId(operationId)) {
    throw new ReadoutDeletionError(400, 'A valid deletion operation ID is required.');
  }

  const competitionRef = firestore.collection('competitions').doc(competitionId);
  const receiptRef = competitionRef.collection('readoutReceipts').doc(readoutId);
  const deletionRef = competitionRef.collection('readoutDeletions').doc(readoutId);
  const logicalKeyCollection = competitionRef.collection('logicalReadoutKeys');
  const adminRef = firestore.collection('admins').doc(actorUid);
  const officialRef = firestore.collection('roleAssignments').doc(actorUid);

  return firestore.runTransaction(async (transaction) => {
    const [
      competitionSnapshot,
      adminSnapshot,
      officialSnapshot,
      receiptSnapshot,
      deletionSnapshot,
      logicalKeySnapshot,
    ] = await Promise.all([
      transaction.get(competitionRef),
      transaction.get(adminRef),
      transaction.get(officialRef),
      transaction.get(receiptRef),
      transaction.get(deletionRef),
      transaction.get(
        logicalKeyCollection.where('clientReadoutId', '==', readoutId)
      ),
    ]);
    if (!competitionSnapshot.exists) {
      throw new ReadoutDeletionError(404, 'Competition was not found.');
    }

    const competition = competitionSnapshot.data() ?? {};
    const adminRole = adminSnapshot.data()?.role;
    const officialRole = officialSnapshot.data()?.role;
    const isSuperAdmin = adminRole === 'SUPER_ADMIN';
    const isRaceAdmin = adminRole === 'RACE_ADMIN';
    if (!isSuperAdmin && !isRaceAdmin && !READOUT_ROLES.has(String(officialRole))) {
      throw new ReadoutDeletionError(403, 'An authorized readout official is required.');
    }
    if (isRaceAdmin && competition.ownerUid !== actorUid) {
      throw new ReadoutDeletionError(403, 'The caller does not own this competition.');
    }
    if (deletionSnapshot.exists) {
      const deletion = deletionSnapshot.data() ?? {};
      if (
        deletion.operationId !== operationId ||
        deletion.actorUid !== actorUid ||
        deletion.reason !== 'UNINTENDED_UNKNOWN_READOUT'
      ) {
        throw new ReadoutDeletionError(409, 'This readout has already been removed.');
      }
      return { status: 'REPLAYED', readoutId };
    }
    if (competition.status === 'COMPLETED' && !isSuperAdmin) {
      throw new ReadoutDeletionError(
        409,
        'Readout results cannot be removed from a completed competition.'
      );
    }
    if (!receiptSnapshot.exists) {
      throw new ReadoutDeletionError(404, 'Readout receipt was not found.');
    }
    const receipt = receiptSnapshot.data() ?? {};
    if (
      receipt.receiptId !== readoutId ||
      receipt.clientReadoutId !== readoutId ||
      receipt.competitionId !== competitionId ||
      receipt.status !== 'UNKNOWN' ||
      receipt.competitorId !== ''
    ) {
      throw new ReadoutDeletionError(
        409,
        'Only an unlinked unknown readout can be discarded.'
      );
    }
    const logicalKeyToRelease = getLogicalKeyToRelease(
      logicalKeySnapshot,
      readoutId
    );
    const updatedAt = FieldValue.serverTimestamp();
    transaction.update(receiptRef, {
      status: 'DISCARDED',
      discardedAt: updatedAt,
      discardedBy: actorUid,
      discardReason: 'UNINTENDED_UNKNOWN_READOUT',
      updatedAt,
    });
    if (logicalKeyToRelease) transaction.delete(logicalKeyToRelease);
    transaction.create(deletionRef, {
      operationId,
      readoutId,
      competitionId,
      competitorId: '',
      competitorRemoved: false,
      reason: 'UNINTENDED_UNKNOWN_READOUT',
      receiptStatus: 'DISCARDED',
      actorUid,
      actorRole: isSuperAdmin
        ? 'SUPER_ADMIN'
        : isRaceAdmin
          ? 'RACE_ADMIN'
          : String(officialRole),
      createdAt: updatedAt,
    });
    return { status: 'DISCARDED', readoutId };
  });
}
