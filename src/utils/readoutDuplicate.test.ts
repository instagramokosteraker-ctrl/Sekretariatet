import { describe, expect, it } from 'vitest';
import {
  findExactProcessedReadoutDuplicateId,
  type ReadoutDuplicatePayload,
  type ReadoutReceiptDuplicateCandidate,
} from './readoutDuplicate';

const payload: ReadoutDuplicatePayload = {
  competitionId: 'competition-1',
  competitorId: 'competitor-1',
  siNumber: 429898,
  cardSeries: 'SI-Card 5',
  checkTimeSec: -1,
  startTimeSec: 23194,
  finishTimeSec: 68050,
  punchCodes: [157, 154, 138],
  punchTimes: [23257, 23301, 24066],
};

function createReceipt(
  overrides: Partial<ReadoutReceiptDuplicateCandidate> = {}
): ReadoutReceiptDuplicateCandidate {
  return {
    id: 'existing-readout',
    status: 'PROCESSED',
    ...payload,
    ...overrides,
  };
}

describe('findExactProcessedReadoutDuplicateId', () => {
  it('finds an exact processed receipt with a different readout ID', () => {
    expect(
      findExactProcessedReadoutDuplicateId(
        [createReceipt()],
        'new-readout',
        payload
      )
    ).toBe('existing-readout');
  });

  it.each([
    ['competitorId', { competitorId: 'competitor-2' }],
    ['SI number', { siNumber: 429899 }],
    ['card series', { cardSeries: 'SI-Card 6' }],
    ['check time', { checkTimeSec: 23190 }],
    ['start time', { startTimeSec: 23195 }],
    ['finish time', { finishTimeSec: 68051 }],
    ['punch codes', { punchCodes: [157, 154, 139] }],
    ['punch times', { punchTimes: [23257, 23301, 24067] }],
    ['receipt status', { status: 'UNKNOWN' }],
  ] as const)(
    'does not classify a partial match with different %s as a duplicate',
    (_field, receiptChanges) => {
      expect(
        findExactProcessedReadoutDuplicateId(
          [createReceipt(receiptChanges)],
          'new-readout',
          payload
        )
      ).toBeNull();
    }
  );

  it('does not classify the same receipt ID as a new duplicate', () => {
    expect(
      findExactProcessedReadoutDuplicateId(
        [createReceipt({ id: 'current-readout' })],
        'current-readout',
        payload
      )
    ).toBeNull();
  });

  it('matches USB and Reader BT payloads with different rawHex values', () => {
    expect(
      findExactProcessedReadoutDuplicateId(
        [
          createReceipt({
            rawHex: 'USB-RAW',
          }),
        ],
        'new-readout',
        payload
      )
    ).toBe('existing-readout');
  });

  it('does not match a different current owner', () => {
    expect(
      findExactProcessedReadoutDuplicateId(
        [
          createReceipt({
            competitorId: 'competitor-original',
            currentCompetitorId: 'competitor-current',
          }),
        ],
        'new-readout',
        {
          ...payload,
          competitorId: 'competitor-other',
        }
      )
    ).toBeNull();
  });

  it('matches a reassigned receipt through its current owner', () => {
    expect(
      findExactProcessedReadoutDuplicateId(
        [
          createReceipt({
            competitorId: 'competitor-original',
            currentCompetitorId: 'competitor-current',
          }),
        ],
        'new-readout',
        {
          ...payload,
          competitorId: 'competitor-current',
        }
      )
    ).toBe('existing-readout');
  });

  it('falls back to the original owner for legacy receipts', () => {
    expect(
      findExactProcessedReadoutDuplicateId(
        [
          createReceipt({
            competitorId: 'competitor-original',
            currentCompetitorId: undefined,
          }),
        ],
        'new-readout',
        {
          ...payload,
          competitorId: 'competitor-original',
        }
      )
    ).toBe('existing-readout');
  });

  it('normalizes null and -1 times', () => {
    expect(
      findExactProcessedReadoutDuplicateId(
        [createReceipt({ checkTimeSec: null })],
        'new-readout',
        payload
      )
    ).toBe('existing-readout');
  });

  it('normalizes punch ordering', () => {
    expect(
      findExactProcessedReadoutDuplicateId(
        [
          createReceipt({
            punchCodes: [154, 157, 138],
            punchTimes: [23301, 23257, 24066],
          }),
        ],
        'new-readout',
        payload
      )
    ).toBe('existing-readout');
  });

  it('does not match different punch times', () => {
    expect(
      findExactProcessedReadoutDuplicateId(
        [
          createReceipt({
            punchTimes: [23257, 23301, 24067],
          }),
        ],
        'new-readout',
        payload
      )
    ).toBeNull();
  });
});
