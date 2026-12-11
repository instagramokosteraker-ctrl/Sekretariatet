import { describe, expect, it } from 'vitest';
import {
  receiptMatchesLogicalPayload,
  type ReadoutAutoCreateInput,
} from './readoutAutocreate';

const input: ReadoutAutoCreateInput = {
  competitorId: 'cmp_current',
  siNumber: 9150186,
  cardSeries: 'SI-Card 11',
  stationCode: 1,
  checkTimeSec: -1,
  startTimeSec: 36000,
  finishTimeSec: 40000,
  punchCodes: [31, 32],
  punchTimes: [37000, 38000],
  rawHex: 'READER-BT-RAW',
  expectedRunnerDb: {
    fullName: 'Runner',
    club: 'Club',
    cardSeries: 'SI-Card 11',
  },
  competitor: {
    classId: 'class-1',
    status: 'OK',
    checkTimeSec: -1,
    startTimeSec: 36000,
    finishTimeSec: 40000,
    runningTimeSec: 4000,
    readoutAtIso: '2026-12-11T20:00:00.000Z',
  },
};

function receipt(overrides: Record<string, unknown> = {}) {
  return {
    ownerUid: 'actor-1',
    siNumber: input.siNumber,
    cardSeries: input.cardSeries,
    stationCode: input.stationCode,
    checkTimeSec: input.checkTimeSec,
    startTimeSec: input.startTimeSec,
    finishTimeSec: input.finishTimeSec,
    punchCodes: input.punchCodes,
    punchTimes: input.punchTimes,
    rawHex: 'USB-RAW',
    competitorId: 'cmp_current',
    currentCompetitorId: 'cmp_current',
    ...overrides,
  };
}

describe('readout autocreate logical matching', () => {
  it('matches USB and Reader BT payloads with different rawHex', () => {
    expect(
      receiptMatchesLogicalPayload(receipt(), input, 'actor-1', 'evt-1')
    ).toBe(true);
  });

  it('does not match an actorUid mismatch', () => {
    expect(
      receiptMatchesLogicalPayload(receipt(), input, 'actor-2', 'evt-1')
    ).toBe(false);
  });

  it('matches a reassigned receipt through currentCompetitorId', () => {
    expect(
      receiptMatchesLogicalPayload(
        receipt({
          competitorId: 'cmp_original',
          currentCompetitorId: 'cmp_current',
        }),
        input,
        'actor-1',
        'evt-1'
      )
    ).toBe(true);
  });

  it('matches a legacy receipt through competitorId', () => {
    expect(
      receiptMatchesLogicalPayload(
        receipt({
          competitorId: 'cmp_current',
          currentCompetitorId: undefined,
        }),
        input,
        'actor-1',
        'evt-1'
      )
    ).toBe(true);
  });

  it('falls back from malformed current owner to original owner', () => {
    expect(
      receiptMatchesLogicalPayload(
        receipt({
          competitorId: 'cmp_current',
          currentCompetitorId: 'invalid owner',
        }),
        input,
        'actor-1',
        'evt-1'
      )
    ).toBe(true);
  });

  it('matches an unowned receipt without attaching it to the input owner', () => {
    expect(
      receiptMatchesLogicalPayload(
        receipt({
          competitorId: '',
          currentCompetitorId: '',
        }),
        input,
        'actor-1',
        'evt-1'
      )
    ).toBe(true);
  });

  it('does not match a different owner', () => {
    expect(
      receiptMatchesLogicalPayload(
        receipt({
          competitorId: 'cmp_other',
          currentCompetitorId: 'cmp_other',
        }),
        input,
        'actor-1',
        'evt-1'
      )
    ).toBe(false);
  });

  it('does not match different punch times', () => {
    expect(
      receiptMatchesLogicalPayload(
        receipt({ punchTimes: [37000, 38001] }),
        input,
        'actor-1',
        'evt-1'
      )
    ).toBe(false);
  });

  it('does not match different check time', () => {
    expect(
      receiptMatchesLogicalPayload(
        receipt({ checkTimeSec: 35900 }),
        input,
        'actor-1',
        'evt-1'
      )
    ).toBe(false);
  });
});
