import type {
  LogicalReadoutKeyAliasOutcome,
  LogicalReadoutReservationOutcome,
} from './logicalReadoutKeyReservation';

export type LogicalReadoutKeyOperation =
  | 'ingest_unknown_readout'
  | 'ingest_readout'
  | 'runnerdb_autocreate'
  | 'readout_reassignment'
  | 'direct_entry_promotion'
  | 'reserve_receipt';

export type LogicalReadoutKeyOutcome =
  | 'RESERVED'
  | 'ALREADY_EXISTS'
  | 'CONFLICT'
  | 'RETRYABLE_ERROR'
  | 'LEGACY_NO_KEY';

export interface LogicalReadoutKeyMonitoringEvent {
  competitionId: string;
  clientReadoutId: string;
  operation: LogicalReadoutKeyOperation;
  outcome: LogicalReadoutKeyOutcome;
  reason?: string;
}

export interface LogicalReadoutKeyMonitoringCounters {
  RESERVED: number;
  ALREADY_EXISTS: number;
  CONFLICT: number;
  RETRYABLE_ERROR: number;
  LEGACY_NO_KEY: number;
}

const counters: LogicalReadoutKeyMonitoringCounters = {
  RESERVED: 0,
  ALREADY_EXISTS: 0,
  CONFLICT: 0,
  RETRYABLE_ERROR: 0,
  LEGACY_NO_KEY: 0,
};

export function createLogicalReadoutKeyMonitoringEvent(
  competitionId: string,
  clientReadoutId: string,
  operation: LogicalReadoutKeyOperation,
  outcome: LogicalReadoutReservationOutcome | LogicalReadoutKeyAliasOutcome
): LogicalReadoutKeyMonitoringEvent | null {
  if (outcome.status === 'NOT_FOUND') {
    return {
      competitionId,
      clientReadoutId,
      operation,
      outcome: 'LEGACY_NO_KEY',
      reason: 'LEGACY_RECEIPT_WITHOUT_KEY',
    };
  }
  const reason =
    outcome.status === 'CONFLICT'
      ? classifyConflictReason(outcome.message)
      : undefined;
  return {
    competitionId,
    clientReadoutId,
    operation,
    outcome: outcome.status,
    ...(reason ? { reason } : {}),
  };
}

function classifyConflictReason(message: string): string {
  const normalized = message.toLowerCase();
  if (
    normalized.includes('inconsistent') ||
    normalized.includes(' is missing') ||
    normalized.includes('missing.')
  ) {
    return 'KEY_RECEIPT_INCONSISTENT';
  }
  if (normalized.includes('occupied')) return 'TARGET_ALIAS_OCCUPIED';
  if (normalized.includes('receipt does not exist')) return 'RECEIPT_MISSING';
  if (normalized.includes('owner does not match')) {
    return 'RECEIPT_OWNER_MISMATCH';
  }
  return 'RESERVATION_CONFLICT';
}

export function recordLogicalReadoutKeyEvent(
  event: LogicalReadoutKeyMonitoringEvent
): void {
  counters[event.outcome] += 1;
  console.info(
    JSON.stringify({
      ...event,
      timestamp: new Date().toISOString(),
      counters: { ...counters },
    })
  );
}

export function getLogicalReadoutKeyMonitoringCounters(): LogicalReadoutKeyMonitoringCounters {
  return { ...counters };
}
