import { describe, expect, it } from 'vitest';
import {
  logicalFingerprint,
  normalizeReadoutTime,
  resolveReceiptOwner,
  UNOWNED_RECEIPT_OWNER,
} from './readoutIdentity';

describe('readout identity primitives', () => {
  it('uses a valid current owner before the original owner', () => {
    expect(
      resolveReceiptOwner({
        currentCompetitorId: 'cmp_current',
        competitorId: 'cmp_original',
      })
    ).toBe('cmp_current');
  });

  it('falls back to the original owner when the current owner is malformed', () => {
    expect(
      resolveReceiptOwner({
        currentCompetitorId: '',
        competitorId: 'cmp_original',
      })
    ).toBe('cmp_original');
    expect(
      resolveReceiptOwner({
        currentCompetitorId: 'invalid owner',
        competitorId: 'cmp_original',
      })
    ).toBe('cmp_original');
  });

  it('returns the unowned sentinel when neither owner is valid', () => {
    expect(
      resolveReceiptOwner({
        currentCompetitorId: '',
        competitorId: '',
      })
    ).toBe(UNOWNED_RECEIPT_OWNER);
  });

  it('normalizes null and -1 to the same missing time', () => {
    expect(normalizeReadoutTime(null)).toBeNull();
    expect(normalizeReadoutTime(-1)).toBeNull();
    expect(normalizeReadoutTime(36000)).toBe(36000);
  });

  it('creates the same fingerprint for reordered punch pairs', () => {
    const base = {
      competitionId: 'evt_1',
      currentCompetitorId: 'cmp_current',
      competitorId: 'cmp_original',
      siNumber: 9150186,
      cardSeries: 'SI-Card 11',
      checkTimeSec: -1,
      startTimeSec: 36000,
      finishTimeSec: 40000,
      punchCodes: [31, 32, 33],
      punchTimes: [37000, 36500, 38000],
    };

    expect(
      logicalFingerprint(base)
    ).toBe(
      logicalFingerprint({
        ...base,
        punchCodes: [32, 31, 33],
        punchTimes: [36500, 37000, 38000],
      })
    );
  });

  it('includes the resolved owner and normalized times in the fingerprint', () => {
    const reassigned = logicalFingerprint({
      competitionId: 'evt_1',
      currentCompetitorId: 'cmp_current',
      competitorId: 'cmp_original',
      siNumber: 9150186,
      cardSeries: 'SI-Card 11',
      checkTimeSec: null,
      startTimeSec: 36000,
      finishTimeSec: 40000,
      punchCodes: [31],
      punchTimes: [37000],
    });
    const originalOwner = logicalFingerprint({
      competitionId: 'evt_1',
      currentCompetitorId: '',
      competitorId: 'cmp_original',
      siNumber: 9150186,
      cardSeries: 'SI-Card 11',
      checkTimeSec: -1,
      startTimeSec: 36000,
      finishTimeSec: 40000,
      punchCodes: [31],
      punchTimes: [37000],
    });

    expect(reassigned).not.toBe(originalOwner);
    expect(
      logicalFingerprint({
        competitionId: 'evt_1',
        currentCompetitorId: '',
        competitorId: 'cmp_original',
        siNumber: 9150186,
        cardSeries: 'SI-Card 11',
        checkTimeSec: null,
        startTimeSec: 36000,
        finishTimeSec: 40000,
        punchCodes: [31],
        punchTimes: [37000],
      })
    ).toBe(originalOwner);
  });

  it('keeps unowned receipts distinct from a valid owner', () => {
    const unowned = logicalFingerprint({
      competitionId: 'evt_1',
      currentCompetitorId: '',
      competitorId: '',
      siNumber: 9150186,
      cardSeries: 'SI-Card 11',
      checkTimeSec: null,
      startTimeSec: 36000,
      finishTimeSec: 40000,
      punchCodes: [31],
      punchTimes: [37000],
    });
    const owned = logicalFingerprint({
      competitionId: 'evt_1',
      currentCompetitorId: 'cmp_current',
      competitorId: '',
      siNumber: 9150186,
      cardSeries: 'SI-Card 11',
      checkTimeSec: null,
      startTimeSec: 36000,
      finishTimeSec: 40000,
      punchCodes: [31],
      punchTimes: [37000],
    });

    expect(unowned).not.toBe(owned);
  });
});
