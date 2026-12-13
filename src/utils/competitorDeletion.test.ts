import { describe, expect, it } from 'vitest';
import {
  buildCompetitorDeletionImpact,
  hasCompetitorReadoutLink,
  isActiveReadoutReceiptForCompetitor,
} from './competitorDeletion';

describe('buildCompetitorDeletionImpact', () => {
  it('allows ordinary pre-start competitors without history to use the simple confirmation', () => {
    expect(
      buildCompetitorDeletionImpact({
        status: 'REGISTERED',
        readoutCount: 0,
        receiptCount: 0,
        radioPassageCount: 0,
        hasManualFinish: false,
        hasLocalReadout: false,
      }).hasHistory
    ).toBe(false);
  });

  describe('isActiveReadoutReceiptForCompetitor', () => {
    it('blocks deletion for active receipts resolved to the competitor', () => {
      expect(
        isActiveReadoutReceiptForCompetitor(
          {
            status: 'PROCESSED',
            competitorId: 'cmp_runner',
            currentCompetitorId: 'cmp_runner',
          },
          'cmp_runner'
        )
      ).toBe(true);
      expect(
        isActiveReadoutReceiptForCompetitor(
          { status: 'UNKNOWN', competitorId: 'cmp_runner' },
          'cmp_runner'
        )
      ).toBe(true);
    });

    it('allows deletion for discarded receipts and receipts reassigned elsewhere', () => {
      expect(
        isActiveReadoutReceiptForCompetitor(
          {
            status: 'DISCARDED',
            competitorId: 'cmp_runner',
            currentCompetitorId: 'cmp_runner',
          },
          'cmp_runner'
        )
      ).toBe(false);
      expect(
        isActiveReadoutReceiptForCompetitor(
          {
            status: 'PROCESSED',
            competitorId: 'cmp_runner',
            currentCompetitorId: 'cmp_current_owner',
          },
          'cmp_runner'
        )
      ).toBe(false);
    });
  });

  describe('hasCompetitorReadoutLink', () => {
    it('keeps competitors with readout-backed state from being deleted directly', () => {
      expect(hasCompetitorReadoutLink({ readoutReceiptId: 'ro_1' })).toBe(true);
      expect(hasCompetitorReadoutLink({ readoutAtIso: '2026-01-01T10:00:00Z' })).toBe(
        true
      );
      expect(hasCompetitorReadoutLink({ readoutAtIso: '' })).toBe(false);
      expect(hasCompetitorReadoutLink({ status: 'REGISTERED' })).toBe(false);
    });
  });

  it('requires the history warning for results, manual finishes, receipts and local readouts', () => {
    const cases = [
      { status: 'OK' as const },
      { status: 'IN_FOREST' as const },
      { status: 'REGISTERED' as const, hasManualFinish: true },
      { status: 'REGISTERED' as const, readoutCount: 1 },
      { status: 'REGISTERED' as const, receiptCount: 1 },
      { status: 'REGISTERED' as const, hasLocalReadout: true },
      { status: 'REGISTERED' as const, radioPassageCount: 1 },
    ];

    for (const testCase of cases) {
      expect(
        buildCompetitorDeletionImpact({
          readoutCount: 0,
          receiptCount: 0,
          radioPassageCount: 0,
          hasManualFinish: false,
          hasLocalReadout: false,
          ...testCase,
          status: testCase.status ?? 'REGISTERED',
        }).hasHistory
      ).toBe(true);
    }
  });
});
