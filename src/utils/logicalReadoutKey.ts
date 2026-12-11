import {
  logicalFingerprint,
  resolveReceiptOwner,
  UNOWNED_RECEIPT_OWNER,
  type LogicalReadoutFingerprintInput,
} from './readoutIdentity';

export const LOGICAL_READOUT_KEY_SCHEMA_VERSION = 1;
export const LOGICAL_READOUT_KEY_PREFIX = 'sha256:';

const VALID_ID = /^[a-zA-Z0-9_-]{1,128}$/;

export interface LogicalReadoutKeyInput
  extends LogicalReadoutFingerprintInput {
  actorUid?: unknown;
}

export interface LogicalReadoutOwnerScope {
  owner: string;
  actorUid: string | null;
}

export interface LogicalReadoutKeyDocument {
  keyHash: string;
  clientReadoutId: string;
  competitorId: string;
  currentCompetitorId: string;
  siNumber: number;
  actorUid?: string;
  createdAt: unknown;
  schemaVersion: number;
}

function isValidId(value: unknown): value is string {
  return typeof value === 'string' && VALID_ID.test(value);
}

function validateKeyInput(input: LogicalReadoutKeyInput): void {
  if (!isValidId(input.competitionId)) {
    throw new Error('Logical readout key has an invalid competition ID.');
  }
  if (
    !Number.isInteger(input.siNumber) ||
    input.siNumber < 1 ||
    input.siNumber > 99999999
  ) {
    throw new Error('Logical readout key has an invalid SI number.');
  }
  if (
    typeof input.cardSeries !== 'string' ||
    input.cardSeries.length < 1 ||
    input.cardSeries.length > 24
  ) {
    throw new Error('Logical readout key has an invalid card series.');
  }
}

export function resolveLogicalReadoutOwnerScope(
  input: LogicalReadoutKeyInput
): LogicalReadoutOwnerScope {
  const owner = resolveReceiptOwner(input);
  if (owner !== UNOWNED_RECEIPT_OWNER) {
    return { owner, actorUid: null };
  }
  if (!isValidId(input.actorUid)) {
    throw new Error(
      'An unowned logical readout key requires a valid actorUid.'
    );
  }
  return { owner, actorUid: input.actorUid };
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export async function createLogicalReadoutKeyHash(
  input: LogicalReadoutKeyInput
): Promise<string> {
  validateKeyInput(input);
  const ownerScope = resolveLogicalReadoutOwnerScope(input);
  const canonical = JSON.stringify({
    fingerprint: logicalFingerprint(input),
    actorUid: ownerScope.actorUid,
  });
  return `${LOGICAL_READOUT_KEY_PREFIX}${await sha256Hex(canonical)}`;
}

export function isLogicalReadoutKeyHash(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^sha256:[0-9a-f]{64}$/i.test(value)
  );
}

export function isLogicalReadoutKeyDocument(
  value: unknown
): value is LogicalReadoutKeyDocument {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const document = value as Record<string, unknown>;
  const isUnowned =
    document.competitorId === '' &&
    document.currentCompetitorId === '';
  const isOwned =
    isValidId(document.competitorId) &&
    isValidId(document.currentCompetitorId);
  return (
    isLogicalReadoutKeyHash(document.keyHash) &&
    isValidId(document.clientReadoutId) &&
    (isOwned || isUnowned) &&
    Number.isInteger(document.siNumber) &&
    Number(document.siNumber) >= 1 &&
    Number(document.siNumber) <= 99999999 &&
    (isUnowned
      ? isValidId(document.actorUid)
      : document.actorUid === undefined) &&
    document.createdAt !== undefined &&
    document.schemaVersion === LOGICAL_READOUT_KEY_SCHEMA_VERSION
  );
}
