import type { Firestore } from 'firebase-admin/firestore';
import {
  createLogicalReadoutKeyHash,
  isLogicalReadoutKeyDocument,
  type LogicalReadoutKeyInput,
} from '../utils/logicalReadoutKey';
import {
  logicalFingerprint,
  resolveReceiptOwner,
  UNOWNED_RECEIPT_OWNER,
} from '../utils/readoutIdentity';

const VALID_ID = /^[a-zA-Z0-9_-]{1,128}$/;

type Data = Record<string, unknown>;

export interface ReadoutInventoryDocument {
  id: string;
  data: Data;
}

export interface ReadoutConsistencyCompetitionInput {
  competitionId: string;
  receipts: ReadoutInventoryDocument[];
  keys: ReadoutInventoryDocument[];
  competitors: ReadoutInventoryDocument[];
  corrections: ReadoutInventoryDocument[];
  deletions?: ReadoutInventoryDocument[];
}

export type ReadoutInventorySeverity = 'INFO' | 'WARNING' | 'BLOCKER';

export interface ReadoutInventoryFinding {
  severity: ReadoutInventorySeverity;
  code: string;
  message: string;
  receiptId?: string;
  keyId?: string;
  correctionId?: string;
  deletionId?: string;
  relatedIds?: string[];
}

export interface ReadoutCompetitionInventoryReport {
  competitionId: string;
  receiptCount: number;
  keyCount: number;
  duplicateCount: number;
  orphanCount: number;
  ownershipInconsistencies: number;
  blockerCount: number;
  blockers: ReadoutInventoryFinding[];
  findings: ReadoutInventoryFinding[];
}

export interface ReadoutConsistencyInventoryReport {
  generatedAtIso: string;
  scope: 'competition' | 'all';
  consistency: 'BEST_EFFORT_NON_TRANSACTIONAL_READ';
  competitionCount: number;
  totals: Omit<
    ReadoutCompetitionInventoryReport,
    'competitionId' | 'blockers' | 'findings'
  >;
  competitions: ReadoutCompetitionInventoryReport[];
}

export class ReadoutConsistencyInventoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReadoutConsistencyInventoryError';
  }
}

function isValidId(value: unknown): value is string {
  return typeof value === 'string' && VALID_ID.test(value);
}

function asRecord(value: unknown): Data {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Data)
    : {};
}

function isReadoutTime(value: unknown): value is number | null {
  return (
    value === null ||
    (Number.isInteger(value) && Number(value) >= -1 && Number(value) <= 86400)
  );
}

function isValidReadoutFingerprintInput(
  competitionId: string,
  receipt: Data
): boolean {
  return (
    receipt.competitionId === competitionId &&
    Number.isInteger(receipt.siNumber) &&
    Number(receipt.siNumber) >= 1 &&
    Number(receipt.siNumber) <= 99999999 &&
    typeof receipt.cardSeries === 'string' &&
    receipt.cardSeries.length >= 1 &&
    receipt.cardSeries.length <= 24 &&
    isReadoutTime(receipt.checkTimeSec) &&
    isReadoutTime(receipt.startTimeSec) &&
    isReadoutTime(receipt.finishTimeSec) &&
    Array.isArray(receipt.punchCodes) &&
    Array.isArray(receipt.punchTimes) &&
    receipt.punchCodes.length === receipt.punchTimes.length
  );
}

function timestampOrder(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (
    value &&
    typeof value === 'object' &&
    'toDate' in value &&
    typeof value.toDate === 'function'
  ) {
    const date = value.toDate();
    return date instanceof Date ? date.getTime() : 0;
  }
  if (typeof value === 'string') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? 0 : date.getTime();
  }
  return 0;
}

function correctionSequence(data: Data): number {
  return Number.isInteger(data.sequence) && Number(data.sequence) > 0
    ? Number(data.sequence)
    : 0;
}

function correctionReadoutId(data: Data): string | null {
  return typeof data.readoutId === 'string' ? data.readoutId : null;
}

function correctionIsApplied(data: Data): boolean {
  return asRecord(data.result).status === 'APPLIED';
}

function correctionOriginalCompetitorId(data: Data): string | null {
  if (typeof data.originalCompetitorId === 'string') {
    return data.originalCompetitorId;
  }
  const original = asRecord(data.originalCompetitor);
  return typeof original.id === 'string' ? original.id : null;
}

function correctionCurrentCompetitorId(data: Data): string | null {
  if (typeof data.correctedCompetitorId === 'string') {
    return data.correctedCompetitorId;
  }
  const corrected = asRecord(data.correctedCompetitor);
  return typeof corrected.id === 'string' ? corrected.id : null;
}

function isValidDiscardAudit(
  deletion: Data,
  receipt: Data,
  competitionId: string,
  receiptId: string
): boolean {
  if (
    deletion.readoutId !== receiptId ||
    deletion.competitionId !== competitionId ||
    !isValidId(deletion.actorUid) ||
    typeof deletion.operationId !== 'string' ||
    !/^readout-delete-[a-zA-Z0-9_-]{1,128}$/.test(deletion.operationId)
  ) {
    return false;
  }
  if (deletion.reason === 'UNINTENDED_MP_READOUT') {
    return (
      typeof deletion.competitorId === 'string' &&
      deletion.competitorId === receipt.competitorId
    );
  }
  return (
    deletion.reason === 'UNINTENDED_UNKNOWN_READOUT' &&
    deletion.competitorId === ''
  );
}

function sortCorrections(
  left: ReadoutInventoryDocument,
  right: ReadoutInventoryDocument
): number {
  return (
    correctionSequence(left.data) - correctionSequence(right.data) ||
    timestampOrder(left.data.timestamp) - timestampOrder(right.data.timestamp) ||
    left.id.localeCompare(right.id)
  );
}

function buildKeyInput(
  competitionId: string,
  receipt: Data,
  currentOwner: string
): LogicalReadoutKeyInput {
  const originalCompetitorId =
    typeof receipt.competitorId === 'string' ? receipt.competitorId : '';
  return {
    competitionId,
    competitorId: originalCompetitorId,
    currentCompetitorId:
      currentOwner === UNOWNED_RECEIPT_OWNER ? '' : currentOwner,
    actorUid:
      currentOwner === UNOWNED_RECEIPT_OWNER ? receipt.ownerUid : undefined,
    siNumber: Number(receipt.siNumber),
    cardSeries: String(receipt.cardSeries),
    checkTimeSec: receipt.checkTimeSec as number | null,
    startTimeSec: receipt.startTimeSec as number | null,
    finishTimeSec: receipt.finishTimeSec as number | null,
    punchCodes: receipt.punchCodes as number[],
    punchTimes: receipt.punchTimes as number[],
  };
}

function isOwnedKeyMetadataConsistent(
  key: Data,
  receipt: Data,
  owner: string
): boolean {
  const expectedCompetitorId =
    typeof receipt.competitorId === 'string' ? receipt.competitorId : '';
  if (owner === UNOWNED_RECEIPT_OWNER) {
    return (
      expectedCompetitorId === '' &&
      key.competitorId === '' &&
      key.currentCompetitorId === '' &&
      key.actorUid === receipt.ownerUid
    );
  }
  return (
    key.competitorId === expectedCompetitorId &&
    key.currentCompetitorId === owner &&
    key.actorUid === undefined
  );
}

function addFinding(
  findings: ReadoutInventoryFinding[],
  severity: ReadoutInventorySeverity,
  code: string,
  message: string,
  fields: Partial<
    Pick<
      ReadoutInventoryFinding,
      'receiptId' | 'keyId' | 'correctionId' | 'deletionId' | 'relatedIds'
    >
  > = {}
): void {
  findings.push({ severity, code, message, ...fields });
}

const OWNERSHIP_FINDINGS = new Set([
  'INVALID_CURRENT_COMPETITOR_ID',
  'STALE_CURRENT_COMPETITOR_ID',
  'REASSIGNMENT_HISTORY_MISMATCH',
  'REASSIGNMENT_ORIGINAL_OWNER_MISMATCH',
  'INVALID_REASSIGNMENT_HISTORY',
  'REASSIGNED_RECEIPT_MISSING_ALIAS',
  'UNOWNED_RECEIPT_INVALID_ACTOR_UID',
  'KEY_OWNER_MISMATCH',
  'UNKNOWN_RECEIPT_HAS_COMPETITOR_OWNER',
]);

export async function analyzeReadoutCompetition(
  input: ReadoutConsistencyCompetitionInput
): Promise<ReadoutCompetitionInventoryReport> {
  const findings: ReadoutInventoryFinding[] = [];
  const orphanIds = new Set<string>();
  const receiptsById = new Map(input.receipts.map((doc) => [doc.id, doc]));
  const competitorsById = new Map(input.competitors.map((doc) => [doc.id, doc]));
  const correctionsByReadoutId = new Map<string, ReadoutInventoryDocument[]>();
  const deletionsByReadoutId = new Map<string, ReadoutInventoryDocument>();
  const keysByReceiptId = new Map<string, ReadoutInventoryDocument[]>();
  const keysById = new Map(input.keys.map((doc) => [doc.id, doc]));

  for (const correction of input.corrections) {
    const readoutId = correctionReadoutId(correction.data);
    if (!readoutId || !receiptsById.has(readoutId)) {
      addFinding(
        findings,
        'BLOCKER',
        'ORPHAN_REASSIGNMENT_HISTORY',
        'Reassignment history does not reference an existing receipt.',
        { correctionId: correction.id, ...(readoutId ? { receiptId: readoutId } : {}) }
      );
      orphanIds.add(`correction:${correction.id}`);
      continue;
    }
    const current = correctionsByReadoutId.get(readoutId) ?? [];
    current.push(correction);
    correctionsByReadoutId.set(readoutId, current);
  }

  for (const deletion of input.deletions ?? []) {
    const readoutId = correctionReadoutId(deletion.data);
    if (!readoutId || !receiptsById.has(readoutId)) {
      addFinding(
        findings,
        'BLOCKER',
        'ORPHAN_READOUT_DELETION_HISTORY',
        'Readout deletion history does not reference an existing receipt.',
        { deletionId: deletion.id, ...(readoutId ? { receiptId: readoutId } : {}) }
      );
      orphanIds.add(`deletion:${deletion.id}`);
      continue;
    }
    const existingDeletion = deletionsByReadoutId.get(readoutId);
    if (existingDeletion) {
      addFinding(
        findings,
        'BLOCKER',
        'MULTIPLE_READOUT_DELETION_AUDITS',
        'More than one deletion audit references the same receipt.',
        {
          receiptId: readoutId,
          relatedIds: [existingDeletion.id, deletion.id],
        }
      );
      continue;
    }
    deletionsByReadoutId.set(readoutId, deletion);
  }

  for (const key of input.keys) {
    const keyData = key.data;
    const receiptId =
      typeof keyData.clientReadoutId === 'string'
        ? keyData.clientReadoutId
        : null;
    if (keyData.keyHash !== key.id) {
      addFinding(
        findings,
        'BLOCKER',
        'KEY_HASH_PATH_MISMATCH',
        'Logical key hash does not match the key document path.',
        { keyId: key.id, ...(receiptId ? { receiptId } : {}) }
      );
      orphanIds.add(`key:${key.id}`);
    }
    if (!isLogicalReadoutKeyDocument(keyData)) {
      addFinding(
        findings,
        'BLOCKER',
        'INVALID_LOGICAL_KEY_DOCUMENT',
        'Logical key document does not match the supported schema.',
        { keyId: key.id, ...(receiptId ? { receiptId } : {}) }
      );
      orphanIds.add(`key:${key.id}`);
    }
    if (!receiptId || !receiptsById.has(receiptId)) {
      addFinding(
        findings,
        'BLOCKER',
        'KEY_REFERENCES_MISSING_RECEIPT',
        'Logical key references a receipt that does not exist.',
        { keyId: key.id, ...(receiptId ? { receiptId } : {}) }
      );
      orphanIds.add(`key:${key.id}`);
      continue;
    }
    const current = keysByReceiptId.get(receiptId) ?? [];
    current.push(key);
    keysByReceiptId.set(receiptId, current);
  }

  const logicalGroups = new Map<string, string[]>();

  for (const receiptDoc of input.receipts) {
    const receipt = receiptDoc.data;
    const receiptId = receiptDoc.id;
    if (
      receipt.receiptId !== receiptId ||
      receipt.clientReadoutId !== receiptId ||
      receipt.competitionId !== input.competitionId
    ) {
      addFinding(
        findings,
        'BLOCKER',
        'RECEIPT_IDENTITY_MISMATCH',
        'Receipt document identity fields do not match its path.',
        { receiptId }
      );
    }

    const deletionAudit = deletionsByReadoutId.get(receiptId);
    const hasValidDiscardAudit =
      deletionAudit !== undefined &&
      isValidDiscardAudit(
        deletionAudit.data,
        receipt,
        input.competitionId,
        receiptId
      );
    const isLegacyDiscard =
      receipt.status !== 'DISCARDED' && hasValidDiscardAudit;
    const hasValidReceiptDiscardMetadata =
      typeof receipt.discardReason === 'string' &&
      receipt.discardReason.length > 0 &&
      isValidId(receipt.discardedBy) &&
      receipt.discardedAt !== undefined;
    const hasIntentionalDiscardEvidence =
      isLegacyDiscard ||
      (receipt.status === 'DISCARDED' &&
        hasValidReceiptDiscardMetadata &&
        hasValidDiscardAudit);
    if (deletionAudit && !hasValidDiscardAudit) {
      addFinding(
        findings,
        'BLOCKER',
        'INVALID_READOUT_DELETION_AUDIT',
        'Readout deletion audit does not match the receipt identity or discard metadata.',
        { receiptId, deletionId: deletionAudit.id }
      );
    }
    if (receipt.status === 'DISCARDED' || isLegacyDiscard) {
      const discardedKeys = keysByReceiptId.get(receiptId) ?? [];
      if (discardedKeys.length > 0) {
        addFinding(
          findings,
          'BLOCKER',
          'DISCARDED_RECEIPT_HAS_LOGICAL_KEY',
          'Discarded receipt still holds a logical key and may block a later readout.',
          { receiptId, relatedIds: discardedKeys.map((key) => key.id) }
        );
        for (const key of discardedKeys) orphanIds.add(`key:${key.id}`);
      } else if (hasIntentionalDiscardEvidence) {
        addFinding(
          findings,
          'INFO',
          'INTENTIONALLY_DISCARDED_RECEIPT',
          'Receipt is retained as an audit record and does not reserve logical uniqueness.',
          { receiptId }
        );
      }
      if (
        receipt.status === 'DISCARDED' && !hasIntentionalDiscardEvidence
      ) {
        addFinding(
          findings,
          'BLOCKER',
          'INVALID_DISCARD_METADATA',
          'Discarded receipt is missing valid receipt or deletion audit metadata.',
          { receiptId }
        );
      }
      if (
        (correctionsByReadoutId.get(receiptId) ?? []).some((correction) =>
          correctionIsApplied(correction.data)
        )
      ) {
        addFinding(
          findings,
          'BLOCKER',
          'DISCARDED_RECEIPT_HAS_REASSIGNMENT_HISTORY',
          'A receipt with applied reassignment history is marked discarded.',
          { receiptId }
        );
      }
      continue;
    }

    const originalOwner =
      typeof receipt.competitorId === 'string' ? receipt.competitorId : '';
    const hasCurrentOwnerField = Object.prototype.hasOwnProperty.call(
      receipt,
      'currentCompetitorId'
    );
    const storedCurrentOwner = receipt.currentCompetitorId;
    if (
      hasCurrentOwnerField &&
      storedCurrentOwner !== '' &&
      !isValidId(storedCurrentOwner)
    ) {
      addFinding(
        findings,
        'BLOCKER',
        'INVALID_CURRENT_COMPETITOR_ID',
        'Receipt has a malformed currentCompetitorId.',
        { receiptId }
      );
    }

    const appliedCorrections = (correctionsByReadoutId.get(receiptId) ?? [])
      .filter((correction) => correctionIsApplied(correction.data))
      .sort(sortCorrections);
    const seenSequences = new Set<number>();
    for (const correction of appliedCorrections) {
      const sequence = correctionSequence(correction.data);
      const correctionOriginal = correctionOriginalCompetitorId(
        correction.data
      );
      const correctionCurrent = correctionCurrentCompetitorId(
        correction.data
      );
      if (!isValidId(correctionOriginal) || !isValidId(correctionCurrent)) {
        addFinding(
          findings,
          'BLOCKER',
          'INVALID_REASSIGNMENT_HISTORY',
          'Applied reassignment history has invalid original or corrected competitor IDs.',
          { receiptId, correctionId: correction.id }
        );
      }
      if (sequence > 0 && seenSequences.has(sequence)) {
        addFinding(
          findings,
          'BLOCKER',
          'INVALID_REASSIGNMENT_HISTORY',
          'Multiple applied reassignment records use the same sequence.',
          { receiptId, correctionId: correction.id }
        );
      }
      if (sequence > 0) seenSequences.add(sequence);
      if (
        isValidId(correctionOriginal) &&
        correctionOriginal !== originalOwner
      ) {
        addFinding(
          findings,
          'BLOCKER',
          'REASSIGNMENT_ORIGINAL_OWNER_MISMATCH',
          'Reassignment history original owner conflicts with the receipt.',
          { receiptId, correctionId: correction.id }
        );
      }
    }
    const latestCorrection = appliedCorrections[appliedCorrections.length - 1];
    const historyOwner = latestCorrection
      ? correctionCurrentCompetitorId(latestCorrection.data)
      : null;
    const effectiveOwner =
      typeof storedCurrentOwner === 'string' &&
      isValidId(storedCurrentOwner)
        ? storedCurrentOwner
        : isValidId(historyOwner)
          ? historyOwner
          : resolveReceiptOwner(receipt);
    const reassigned =
      appliedCorrections.length > 0 ||
      (isValidId(originalOwner) &&
        effectiveOwner !== UNOWNED_RECEIPT_OWNER &&
        effectiveOwner !== originalOwner);

    if (
      latestCorrection &&
      isValidId(historyOwner) &&
      hasCurrentOwnerField &&
      storedCurrentOwner !== historyOwner
    ) {
      addFinding(
        findings,
        'BLOCKER',
        'REASSIGNMENT_HISTORY_MISMATCH',
        'Stored current owner conflicts with the latest applied reassignment.',
        {
          receiptId,
          correctionId: latestCorrection.id,
          relatedIds: [String(storedCurrentOwner), historyOwner],
        }
      );
    }
    if (
      appliedCorrections.length > 0 &&
      !hasCurrentOwnerField &&
      isValidId(historyOwner)
    ) {
      addFinding(
        findings,
        'INFO',
        'CURRENT_OWNER_RESOLVED_FROM_HISTORY',
        'Receipt has no currentCompetitorId; the latest applied correction supplies the current owner.',
        { receiptId, correctionId: latestCorrection?.id }
      );
    }

    if (receipt.status === 'UNKNOWN' && effectiveOwner !== UNOWNED_RECEIPT_OWNER) {
      addFinding(
        findings,
        'BLOCKER',
        'UNKNOWN_RECEIPT_HAS_COMPETITOR_OWNER',
        'UNKNOWN receipt has a resolved competitor owner.',
        { receiptId }
      );
    }
    if (
      effectiveOwner === UNOWNED_RECEIPT_OWNER &&
      !isValidId(receipt.ownerUid)
    ) {
      addFinding(
        findings,
        'BLOCKER',
        'UNOWNED_RECEIPT_INVALID_ACTOR_UID',
        'Unowned receipt has no valid ownerUid for actor-scoped identity.',
        { receiptId }
      );
    }

    if (
      effectiveOwner !== UNOWNED_RECEIPT_OWNER &&
      isValidId(effectiveOwner)
    ) {
      const ownerDoc = competitorsById.get(effectiveOwner);
      if (!ownerDoc) {
        addFinding(
          findings,
          'BLOCKER',
          'STALE_CURRENT_COMPETITOR_ID',
          'Resolved current owner does not exist in this competition.',
          { receiptId, relatedIds: [effectiveOwner] }
        );
      } else if (
        ownerDoc.data.competitorId !== undefined &&
        ownerDoc.data.competitorId !== effectiveOwner
      ) {
        addFinding(
          findings,
          'BLOCKER',
          'STALE_CURRENT_COMPETITOR_ID',
          'Resolved current owner does not match the competitor document identity.',
          { receiptId, relatedIds: [effectiveOwner] }
        );
      }
    }

    let expectedKeyHash: string | null = null;
    if (!isValidReadoutFingerprintInput(input.competitionId, receipt)) {
      addFinding(
        findings,
        'BLOCKER',
        'UNVERIFIABLE_RECEIPT_FINGERPRINT',
        'Receipt fields are incomplete or invalid for logical fingerprint verification.',
        { receiptId }
      );
    } else {
      try {
        const keyInput = buildKeyInput(
          input.competitionId,
          receipt,
          effectiveOwner
        );
        const fingerprint = logicalFingerprint(keyInput);
        const actorScope =
          effectiveOwner === UNOWNED_RECEIPT_OWNER
            ? String(receipt.ownerUid)
            : '';
        const groupKey = `${fingerprint}|actor:${actorScope}`;
        const group = logicalGroups.get(groupKey) ?? [];
        group.push(receiptId);
        logicalGroups.set(groupKey, group);
        expectedKeyHash = await createLogicalReadoutKeyHash(keyInput);
      } catch {
        addFinding(
          findings,
          'BLOCKER',
          'UNVERIFIABLE_RECEIPT_FINGERPRINT',
          'Receipt could not be canonicalized for logical fingerprint verification.',
          { receiptId }
        );
      }
    }

    const receiptKeys = keysByReceiptId.get(receiptId) ?? [];
    if (receiptKeys.length === 0) {
      addFinding(
        findings,
        reassigned ? 'BLOCKER' : 'WARNING',
        reassigned
          ? 'REASSIGNED_RECEIPT_MISSING_ALIAS'
          : 'RECEIPT_WITHOUT_LOGICAL_KEY',
        reassigned
          ? 'Reassigned receipt has no logical key alias for its current owner.'
          : 'Receipt has no logical key; this may be a pre-activation receipt.',
        { receiptId }
      );
    } else if (receiptKeys.length > 1) {
      const ids = receiptKeys.map((key) => key.id);
      addFinding(
        findings,
        'BLOCKER',
        'MULTIPLE_KEYS_FOR_RECEIPT',
        'More than one logical key points to the same receipt.',
        { receiptId, relatedIds: ids }
      );
      for (const key of receiptKeys) orphanIds.add(`key:${key.id}`);
    }

    if (expectedKeyHash) {
      const expectedKey = keysById.get(expectedKeyHash);
      if (expectedKey && expectedKey.data.clientReadoutId !== receiptId) {
        addFinding(
          findings,
          'BLOCKER',
          'EXPECTED_KEY_POINTS_TO_DIFFERENT_RECEIPT',
          'The deterministic logical key is occupied by a different receipt.',
          {
            receiptId,
            keyId: expectedKeyHash,
            relatedIds: [String(expectedKey.data.clientReadoutId)],
          }
        );
        orphanIds.add(`key:${expectedKeyHash}`);
      }
      if (receiptKeys.length > 0) {
        for (const key of receiptKeys) {
          if (
            key.id !== expectedKeyHash ||
            key.data.keyHash !== expectedKeyHash
          ) {
            addFinding(
              findings,
              'BLOCKER',
              'KEY_FINGERPRINT_MISMATCH',
              'Logical key path or stored hash does not match the receipt fingerprint.',
              { receiptId, keyId: key.id }
            );
            orphanIds.add(`key:${key.id}`);
          }
          if (
            !isOwnedKeyMetadataConsistent(
              key.data,
              receipt,
              effectiveOwner
            ) ||
            key.data.siNumber !== receipt.siNumber
          ) {
            addFinding(
              findings,
              'BLOCKER',
              'KEY_OWNER_MISMATCH',
              'Logical key ownership or SI number conflicts with the receipt.',
              { receiptId, keyId: key.id }
            );
            orphanIds.add(`key:${key.id}`);
          }
        }
      }
    }
  }

  for (const receiptIds of logicalGroups.values()) {
    if (receiptIds.length < 2) continue;
    addFinding(
      findings,
      'BLOCKER',
      'DUPLICATE_LOGICAL_READOUT',
      'Multiple receipts have the same canonical logical readout identity.',
      { relatedIds: receiptIds }
    );
  }

  return {
    competitionId: input.competitionId,
    receiptCount: input.receipts.length,
    keyCount: input.keys.length,
    duplicateCount: findings.filter(
      (finding) => finding.code === 'DUPLICATE_LOGICAL_READOUT'
    ).length,
    orphanCount: orphanIds.size,
    ownershipInconsistencies: findings.filter((finding) =>
      OWNERSHIP_FINDINGS.has(finding.code)
    ).length,
    blockerCount: findings.filter(
      (finding) => finding.severity === 'BLOCKER'
    ).length,
    blockers: findings.filter((finding) => finding.severity === 'BLOCKER'),
    findings,
  };
}

function summarizeReport(
  reports: ReadoutCompetitionInventoryReport[],
  scope: 'competition' | 'all'
): ReadoutConsistencyInventoryReport {
  const totals = reports.reduce(
    (summary, report) => ({
      receiptCount: summary.receiptCount + report.receiptCount,
      keyCount: summary.keyCount + report.keyCount,
      duplicateCount: summary.duplicateCount + report.duplicateCount,
      orphanCount: summary.orphanCount + report.orphanCount,
      ownershipInconsistencies:
        summary.ownershipInconsistencies + report.ownershipInconsistencies,
      blockerCount: summary.blockerCount + report.blockerCount,
    }),
    {
      receiptCount: 0,
      keyCount: 0,
      duplicateCount: 0,
      orphanCount: 0,
      ownershipInconsistencies: 0,
      blockerCount: 0,
    }
  );
  return {
    generatedAtIso: new Date().toISOString(),
    scope,
    consistency: 'BEST_EFFORT_NON_TRANSACTIONAL_READ',
    competitionCount: reports.length,
    totals,
    competitions: reports,
  };
}

export async function inventoryReadoutConsistency(
  firestore: Firestore,
  competitionId?: string
): Promise<ReadoutConsistencyInventoryReport> {
  if (competitionId !== undefined && !isValidId(competitionId)) {
    throw new ReadoutConsistencyInventoryError('Invalid competition ID.');
  }

  const competitionsRef = firestore.collection('competitions');
  let competitionIds: string[];
  if (competitionId) {
    const competitionSnapshot = await competitionsRef.doc(competitionId).get();
    if (!competitionSnapshot.exists) {
      throw new ReadoutConsistencyInventoryError(
        `Competition ${competitionId} was not found.`
      );
    }
    competitionIds = [competitionId];
  } else {
    const competitionSnapshot = await competitionsRef.get();
    competitionIds = competitionSnapshot.docs.map((snapshot) => snapshot.id);
  }

  const reports: ReadoutCompetitionInventoryReport[] = [];
  for (const id of competitionIds) {
    const competitionRef = competitionsRef.doc(id);
    const [
      receiptSnapshot,
      keySnapshot,
      competitorSnapshot,
      correctionSnapshot,
      deletionSnapshot,
    ] = await Promise.all([
        competitionRef.collection('readoutReceipts').get(),
        competitionRef.collection('logicalReadoutKeys').get(),
        competitionRef.collection('competitors').get(),
        competitionRef.collection('readoutCorrections').get(),
        competitionRef.collection('readoutDeletions').get(),
      ]);
    reports.push(
      await analyzeReadoutCompetition({
        competitionId: id,
        receipts: receiptSnapshot.docs.map((snapshot) => ({
          id: snapshot.id,
          data: snapshot.data(),
        })),
        keys: keySnapshot.docs.map((snapshot) => ({
          id: snapshot.id,
          data: snapshot.data(),
        })),
        competitors: competitorSnapshot.docs.map((snapshot) => ({
          id: snapshot.id,
          data: snapshot.data(),
        })),
        corrections: correctionSnapshot.docs.map((snapshot) => ({
          id: snapshot.id,
          data: snapshot.data(),
        })),
        deletions: deletionSnapshot.docs.map((snapshot) => ({
          id: snapshot.id,
          data: snapshot.data(),
        })),
      })
    );
  }

  return summarizeReport(
    reports,
    competitionId === undefined ? 'all' : 'competition'
  );
}
