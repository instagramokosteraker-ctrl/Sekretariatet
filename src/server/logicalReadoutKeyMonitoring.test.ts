import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createLogicalReadoutKeyMonitoringEvent,
  getLogicalReadoutKeyMonitoringCounters,
  recordLogicalReadoutKeyEvent,
} from './logicalReadoutKeyMonitoring';

describe('logical readout key monitoring', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('emits structured outcome events and updates process-local counters', () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const before = getLogicalReadoutKeyMonitoringCounters();

    recordLogicalReadoutKeyEvent({
      competitionId: 'evt_test',
      clientReadoutId: 'ro_test',
      operation: 'ingest_readout',
      outcome: 'RESERVED',
    });

    const event = JSON.parse(String(log.mock.calls[0][0])) as Record<
      string,
      unknown
    >;
    expect(event).toMatchObject({
      competitionId: 'evt_test',
      clientReadoutId: 'ro_test',
      operation: 'ingest_readout',
      outcome: 'RESERVED',
      counters: {
        RESERVED: before.RESERVED + 1,
      },
    });
    expect(typeof event.timestamp).toBe('string');
    expect(event).not.toHaveProperty('rawHex');
    expect(event).not.toHaveProperty('credentials');
    expect(
      getLogicalReadoutKeyMonitoringCounters().RESERVED
    ).toBe(before.RESERVED + 1);
  });

  it('includes a bounded diagnostic reason for key/receipt inconsistencies', () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);

    recordLogicalReadoutKeyEvent({
      competitionId: 'evt_test',
      clientReadoutId: 'ro_test',
      operation: 'readout_reassignment',
      outcome: 'CONFLICT',
      reason: 'KEY_RECEIPT_INCONSISTENT',
    });

    expect(JSON.parse(String(log.mock.calls[0][0]))).toMatchObject({
      operation: 'readout_reassignment',
      outcome: 'CONFLICT',
      reason: 'KEY_RECEIPT_INCONSISTENT',
    });
  });

  it('distinguishes a legacy receipt without an alias from a conflict', () => {
    expect(
      createLogicalReadoutKeyMonitoringEvent(
        'evt_test',
        'ro_test',
        'readout_reassignment',
        {
          status: 'NOT_FOUND',
          keyHash: 'key_hash',
          receiptId: 'ro_test',
          existingReceiptId: null,
          message: 'The receipt has no logical key alias to move.',
        }
      )
    ).toMatchObject({
      outcome: 'LEGACY_NO_KEY',
      reason: 'LEGACY_RECEIPT_WITHOUT_KEY',
    });
  });
});
