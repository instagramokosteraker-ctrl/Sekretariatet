import {
  FieldValue,
  type Firestore,
  type DocumentReference,
} from 'firebase-admin/firestore';
import {
  createLogicalReadoutKeyHash,
  isLogicalReadoutKeyDocument,
  isLogicalReadoutKeyHash,
  LOGICAL_READOUT_KEY_SCHEMA_VERSION,
  resolveLogicalReadoutOwnerScope,
  type LogicalReadoutKeyInput,
} from '../utils/logicalReadoutKey';
import {
  resolveReceiptOwner,
  UNOWNED_RECEIPT_OWNER,
} from '../utils/readoutIdentity';

export type LogicalReadoutReservationOutcome =
  | {
      status: 'RESERVED';
      keyHash: string;
      receiptId: string;
      existingReceiptId: null;
    }
  | {
      status: 'ALREADY_EXISTS';
      keyHash: string;
      receiptId: string;
      existingReceiptId: string;
    }
  | {
      status: 'CONFLICT';
      keyHash: string;
      receiptId: string;
      existingReceiptId: string | null;
      message: string;
    }
  | {
      status: 'RETRYABLE_ERROR';
      keyHash: string;
      receiptId: string;
      message: string;
    };

export interface LogicalReadoutReservationInput {
  competitionId: string;
  clientReadoutId: string;
  keyInput: LogicalReadoutKeyInput;
  receiptData: Record<string, unknown>;
}

export interface LogicalReadoutReassignmentInput {
  competitionId: string;
  clientReadoutId: string;
  oldKeyInput: LogicalReadoutKeyInput;
  newKeyInput: LogicalReadoutKeyInput;
  oldCurrentCompetitorId: string;
  newCurrentCompetitorId: string;
  actorUid?: string;
}

function requireValidId(value: unknown, label: string): string {
  if (
    typeof value !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(value)
  ) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

function validateReservationInput(
  input: LogicalReadoutReservationInput
): void {
  requireValidId(input.competitionId, 'competition ID');
  requireValidId(input.clientReadoutId, 'client readout ID');
  if (
    input.receiptData.receiptId !== input.clientReadoutId ||
    input.receiptData.clientReadoutId !== input.clientReadoutId ||
    input.receiptData.competitionId !== input.competitionId ||
    input.receiptData.siNumber !== input.keyInput.siNumber
  ) {
    throw new Error('Receipt data does not match the logical readout key.');
  }
  const originalId = input.keyInput.competitorId;
  const currentId = input.keyInput.currentCompetitorId;
  if (
    (originalId !== '' && !/^[a-zA-Z0-9_-]{1,128}$/.test(String(originalId))) ||
    (currentId !== undefined &&
      currentId !== '' &&
      !/^[a-zA-Z0-9_-]{1,128}$/.test(String(currentId)))
  ) {
    throw new Error('Logical readout owner fields are invalid.');
  }
  const ownerScope = resolveLogicalReadoutOwnerScope(input.keyInput);
  if (
    ownerScope.actorUid !== null &&
    input.receiptData.ownerUid !== ownerScope.actorUid
  ) {
    throw new Error('Receipt ownerUid does not match the unowned key scope.');
  }
  if (
    input.keyInput.competitionId !== input.competitionId ||
    input.receiptData.competitorId !== input.keyInput.competitorId ||
    input.receiptData.currentCompetitorId !==
      (resolveReceiptOwner(input.keyInput) === UNOWNED_RECEIPT_OWNER
        ? ''
        : resolveReceiptOwner(input.keyInput))
  ) {
    throw new Error('Receipt owner data does not match the logical readout key.');
  }
  if (
    input.receiptData.status !== 'PROCESSED' &&
    input.receiptData.status !== 'UNKNOWN'
  ) {
    throw new Error('Receipt status is invalid for logical key reservation.');
  }
  if (
    typeof input.receiptData.ownerUid !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(input.receiptData.ownerUid)
  ) {
    throw new Error('Receipt ownerUid is invalid.');
  }
}

function getReceiptRef(
  firestore: Firestore,
  competitionId: string,
  receiptId: string
): DocumentReference {
  return firestore
    .collection('competitions')
    .doc(competitionId)
    .collection('readoutReceipts')
    .doc(receiptId);
}

function getKeyRef(
  firestore: Firestore,
  competitionId: string,
  keyHash: string
): DocumentReference {
  return firestore
    .collection('competitions')
    .doc(competitionId)
    .collection('logicalReadoutKeys')
    .doc(keyHash);
}

function keyDocument(
  input: LogicalReadoutReservationInput,
  keyHash: string
) {
  const ownerScope = resolveLogicalReadoutOwnerScope(input.keyInput);
  const originalOwner =
    typeof input.keyInput.competitorId === 'string' &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(input.keyInput.competitorId)
      ? input.keyInput.competitorId
      : UNOWNED_RECEIPT_OWNER;
  const currentOwner = resolveReceiptOwner(input.keyInput);
  return {
    keyHash,
    clientReadoutId: input.clientReadoutId,
    competitorId:
      originalOwner === UNOWNED_RECEIPT_OWNER ? '' : originalOwner,
    currentCompetitorId:
      currentOwner === UNOWNED_RECEIPT_OWNER ? '' : currentOwner,
    siNumber: input.keyInput.siNumber,
    ...(ownerScope.actorUid ? { actorUid: ownerScope.actorUid } : {}),
    createdAt: FieldValue.serverTimestamp(),
    schemaVersion: LOGICAL_READOUT_KEY_SCHEMA_VERSION,
  };
}

export async function reserveLogicalReadoutKeyAndReceipt(
  firestore: Firestore,
  input: LogicalReadoutReservationInput
): Promise<LogicalReadoutReservationOutcome> {
  let keyHash = '';
  try {
    validateReservationInput(input);
    keyHash = await createLogicalReadoutKeyHash(input.keyInput);
  } catch (error) {
    return {
      status: 'CONFLICT',
      keyHash,
      receiptId: input.clientReadoutId,
      existingReceiptId: null,
      message: error instanceof Error ? error.message : String(error),
    };
  }
  const keyRef = getKeyRef(firestore, input.competitionId, keyHash);
  const receiptRef = getReceiptRef(
    firestore,
    input.competitionId,
    input.clientReadoutId
  );

  try {
    return await firestore.runTransaction(async (transaction) => {
      const [keySnapshot, receiptSnapshot] = await Promise.all([
        transaction.get(keyRef),
        transaction.get(receiptRef),
      ]);

      if (keySnapshot.exists) {
        const keyData = keySnapshot.data();
        const ownerScope = resolveLogicalReadoutOwnerScope(input.keyInput);
        const expectedCurrentOwner = resolveReceiptOwner(input.keyInput);
        const expectedOriginalOwner =
          ownerScope.owner === UNOWNED_RECEIPT_OWNER
            ? ''
            : input.keyInput.competitorId;
        if (
          !isLogicalReadoutKeyDocument(keyData) ||
          keyData.keyHash !== keyHash ||
          keyData.siNumber !== input.keyInput.siNumber ||
          keyData.competitorId !== expectedOriginalOwner ||
          keyData.currentCompetitorId !==
            (expectedCurrentOwner === UNOWNED_RECEIPT_OWNER
              ? ''
              : expectedCurrentOwner) ||
          (ownerScope.actorUid !== null &&
            keyData.actorUid !== ownerScope.actorUid)
        ) {
          return {
            status: 'CONFLICT',
            keyHash,
            receiptId: input.clientReadoutId,
            existingReceiptId: null,
            message: 'The logical key document is inconsistent.',
          };
        }
        const existingReceiptRef = getReceiptRef(
          firestore,
          input.competitionId,
          keyData.clientReadoutId
        );
        const existingReceiptSnapshot = await transaction.get(existingReceiptRef);
        if (!existingReceiptSnapshot.exists) {
          return {
            status: 'CONFLICT',
            keyHash,
            receiptId: input.clientReadoutId,
            existingReceiptId: keyData.clientReadoutId,
            message: 'The key exists but its receipt is missing.',
          };
        }
        return {
          status: 'ALREADY_EXISTS',
          keyHash,
          receiptId: input.clientReadoutId,
          existingReceiptId: keyData.clientReadoutId,
        };
      }

      if (receiptSnapshot.exists) {
        return {
          status: 'CONFLICT',
          keyHash,
          receiptId: input.clientReadoutId,
          existingReceiptId: input.clientReadoutId,
          message: 'The receipt exists but its logical key is missing.',
        };
      }

      transaction.create(keyRef, keyDocument(input, keyHash));
      transaction.create(receiptRef, {
        ...input.receiptData,
        createdAt: FieldValue.serverTimestamp(),
      });

      return {
        status: 'RESERVED',
        keyHash,
        receiptId: input.clientReadoutId,
        existingReceiptId: null,
      };
    });
  } catch (error) {
    return {
      status: 'RETRYABLE_ERROR',
      keyHash,
      receiptId: input.clientReadoutId,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function reassignLogicalReadoutKeyAlias(
  firestore: Firestore,
  input: LogicalReadoutReassignmentInput
): Promise<LogicalReadoutReservationOutcome> {
  const oldKeyHash = await createLogicalReadoutKeyHash(
    input.oldKeyInput
  );
  const newKeyHash = await createLogicalReadoutKeyHash(
    input.newKeyInput
  );
  const oldKeyRef = getKeyRef(
    firestore,
    input.competitionId,
    oldKeyHash
  );
  const newKeyRef = getKeyRef(
    firestore,
    input.competitionId,
    newKeyHash
  );
  const receiptRef = getReceiptRef(
    firestore,
    input.competitionId,
    input.clientReadoutId
  );

  try {
    return await firestore.runTransaction(async (transaction) => {
      const [oldKeySnapshot, newKeySnapshot, receiptSnapshot] =
        await Promise.all([
          transaction.get(oldKeyRef),
          transaction.get(newKeyRef),
          transaction.get(receiptRef),
        ]);

      if (!oldKeySnapshot.exists || !receiptSnapshot.exists) {
        return {
          status: 'CONFLICT',
          keyHash: oldKeyHash,
          receiptId: input.clientReadoutId,
          existingReceiptId: null,
          message: 'The old key or receipt does not exist.',
        };
      }

      const oldKeyData = oldKeySnapshot.data();
      const receiptData = receiptSnapshot.data();
      const oldOwnerScope = resolveLogicalReadoutOwnerScope(input.oldKeyInput);
      const oldExpectedOwner = resolveReceiptOwner(input.oldKeyInput);
      if (
        !isLogicalReadoutKeyDocument(oldKeyData) ||
        oldKeyData.keyHash !== oldKeyHash ||
        oldKeyData.clientReadoutId !== input.clientReadoutId ||
        oldKeyData.currentCompetitorId !== input.oldCurrentCompetitorId ||
        oldKeyData.siNumber !== input.oldKeyInput.siNumber ||
        (oldOwnerScope.actorUid !== null &&
          oldKeyData.actorUid !== oldOwnerScope.actorUid) ||
        (oldExpectedOwner === UNOWNED_RECEIPT_OWNER
          ? oldKeyData.competitorId !== ''
          : oldKeyData.competitorId !== input.oldKeyInput.competitorId)
      ) {
        return {
          status: 'CONFLICT',
          keyHash: oldKeyHash,
          receiptId: input.clientReadoutId,
          existingReceiptId: null,
          message: 'The old key alias is inconsistent.',
        };
      }

      if (
        receiptData?.receiptId !== input.clientReadoutId ||
        receiptData?.clientReadoutId !== input.clientReadoutId ||
        receiptData?.siNumber !== input.oldKeyInput.siNumber ||
        receiptData?.competitorId !== input.oldKeyInput.competitorId ||
        receiptData?.currentCompetitorId !== input.oldCurrentCompetitorId
      ) {
        return {
          status: 'CONFLICT',
          keyHash: oldKeyHash,
          receiptId: input.clientReadoutId,
          existingReceiptId: null,
          message: 'The receipt owner does not match the old key alias.',
        };
      }

      if (newKeySnapshot.exists) {
        const newKeyData = newKeySnapshot.data();
        if (
          !isLogicalReadoutKeyDocument(newKeyData) ||
          newKeyData.keyHash !== newKeyHash
        ) {
          return {
            status: 'CONFLICT',
            keyHash: newKeyHash,
            receiptId: input.clientReadoutId,
            existingReceiptId: null,
            message: 'The new key document is inconsistent.',
          };
        }
        const existingReceiptRef = getReceiptRef(
          firestore,
          input.competitionId,
          newKeyData.clientReadoutId
        );
        const existingReceiptSnapshot = await transaction.get(existingReceiptRef);
        if (!existingReceiptSnapshot.exists) {
          return {
            status: 'CONFLICT',
            keyHash: newKeyHash,
            receiptId: input.clientReadoutId,
            existingReceiptId: newKeyData.clientReadoutId,
            message: 'The new key exists but its receipt is missing.',
          };
        }
        return {
          status: 'ALREADY_EXISTS',
          keyHash: newKeyHash,
          receiptId: input.clientReadoutId,
          existingReceiptId: newKeyData.clientReadoutId,
        };
      }

      const newOwnerScope = resolveLogicalReadoutOwnerScope(input.newKeyInput);
      const newKeyData = {
        ...oldKeyData,
        keyHash: newKeyHash,
        currentCompetitorId: input.newCurrentCompetitorId,
        ...(newOwnerScope.actorUid
          ? { actorUid: newOwnerScope.actorUid }
          : {}),
        createdAt: FieldValue.serverTimestamp(),
      };
      if (newOwnerScope.actorUid === null) {
        delete newKeyData.actorUid;
      }
      if (
        newKeyData.siNumber !== input.newKeyInput.siNumber ||
        newKeyData.competitorId !== input.newKeyInput.competitorId ||
        newKeyData.currentCompetitorId !== input.newCurrentCompetitorId
      ) {
        return {
          status: 'CONFLICT',
          keyHash: newKeyHash,
          receiptId: input.clientReadoutId,
          existingReceiptId: null,
          message: 'The new key alias is inconsistent.',
        };
      }
      transaction.create(newKeyRef, newKeyData);
      transaction.delete(oldKeyRef);
      transaction.update(receiptRef, {
        currentCompetitorId: input.newCurrentCompetitorId,
        updatedAt: FieldValue.serverTimestamp(),
      });

      return {
        status: 'RESERVED',
        keyHash: newKeyHash,
        receiptId: input.clientReadoutId,
        existingReceiptId: null,
      };
    });
  } catch (error) {
    return {
      status: 'RETRYABLE_ERROR',
      keyHash: oldKeyHash,
      receiptId: input.clientReadoutId,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
