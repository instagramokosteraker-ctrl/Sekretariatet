import { describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { createLogicalReadoutKeyHash } from '../utils/logicalReadoutKey';
import {
  analyzeReadoutCompetition,
  inventoryReadoutConsistency,
  type ReadoutConsistencyCompetitionInput,
  type ReadoutInventoryDocument,
} from './readoutConsistencyInventory';

function processedReceipt(
  competitionId: string,
  receiptId: string,
  fields: Record<string, unknown> = {}
): ReadoutInventoryDocument {
  return {
    id: receiptId,
    data: {
      receiptId,
      clientReadoutId: receiptId,
      competitionId,
      ownerUid: 'actor_1',
      siNumber: 8500190,
      cardSeries: 'SI-Card 10',
      stationCode: 8,
      checkTimeSec: -1,
      startTimeSec: 36000,
      finishTimeSec: 40000,
      punchCodes: [31, 32],
      punchTimes: [37000, 38000],
      rawHex: `raw-${receiptId}`,
      status: 'PROCESSED',
      competitorId: 'cmp_original',
      currentCompetitorId: 'cmp_original',
      ...fields,
    },
  };
}

function keyDocument(
  keyHash: string,
  receiptId: string,
  fields: Record<string, unknown> = {}
): ReadoutInventoryDocument {
  return {
    id: keyHash,
    data: {
      keyHash,
      clientReadoutId: receiptId,
      competitorId: 'cmp_original',
      currentCompetitorId: 'cmp_original',
      siNumber: 8500190,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      schemaVersion: 1,
      ...fields,
    },
  };
}

function mockFirestore(
  competitions: Record<
    string,
    Partial<
      Pick<
        ReadoutConsistencyCompetitionInput,
        'receipts' | 'keys' | 'competitors' | 'corrections' | 'deletions'
      >
    >
  >
): Firestore {
  const competitionCollection = {
    get: async () => ({
      docs: Object.keys(competitions).map((id) => ({ id })),
    }),
    doc: (competitionId: string) => ({
      get: async () => ({ exists: competitionId in competitions }),
      collection: (collectionName: string) => ({
        get: async () => ({
          docs: competitions[competitionId]?.[
            collectionName as keyof (typeof competitions)[string]
          ] ?? [],
        }),
      }),
    }),
  };
  return {
    collection: () => competitionCollection,
  } as unknown as Firestore;
}

describe('readout consistency inventory', () => {
  it('reports duplicates, missing and orphan keys, stale owners, and invalid unowned actor scopes', async () => {
    const competitionId = 'evt_inventory';
    const receiptA = processedReceipt(competitionId, 'ro_a');
    const receiptB = processedReceipt(competitionId, 'ro_b');
    const reassigned = processedReceipt(competitionId, 'ro_reassigned', {
      competitorId: 'cmp_original',
      currentCompetitorId: 'cmp_missing',
    });
    const unowned: ReadoutInventoryDocument = {
      id: 'ro_unowned',
      data: {
        receiptId: 'ro_unowned',
        clientReadoutId: 'ro_unowned',
        competitionId,
        ownerUid: 'invalid actor uid',
        siNumber: 8500191,
        cardSeries: 'SI-Card 10',
        checkTimeSec: -1,
        startTimeSec: 36000,
        finishTimeSec: 40000,
        punchCodes: [31],
        punchTimes: [37000],
        status: 'UNKNOWN',
        competitorId: '',
        currentCompetitorId: '',
      },
    };
    const mismatchedHash = `sha256:${'a'.repeat(64)}`;
    const orphanHash = `sha256:${'b'.repeat(64)}`;
    const input: ReadoutConsistencyCompetitionInput = {
      competitionId,
      receipts: [receiptA, receiptB, reassigned, unowned],
      keys: [
        keyDocument(mismatchedHash, 'ro_a'),
        keyDocument(orphanHash, 'ro_missing', {
          keyHash: `sha256:${'c'.repeat(64)}`,
        }),
      ],
      competitors: [
        {
          id: 'cmp_original',
          data: { competitorId: 'cmp_original', competitionId },
        },
      ],
      corrections: [
        {
          id: 'corr_reassigned',
          data: {
            readoutId: 'ro_reassigned',
            sequence: 1,
            timestamp: '2026-01-02T00:00:00.000Z',
            originalCompetitorId: 'cmp_original',
            correctedCompetitorId: 'cmp_missing',
            result: { status: 'APPLIED' },
          },
        },
      ],
    };

    const report = await analyzeReadoutCompetition(input);
    const codes = report.findings.map((finding) => finding.code);

    expect(report).toMatchObject({
      competitionId,
      receiptCount: 4,
      keyCount: 2,
      duplicateCount: 1,
      orphanCount: 2,
    });
    expect(codes).toContain('DUPLICATE_LOGICAL_READOUT');
    expect(codes).toContain('RECEIPT_WITHOUT_LOGICAL_KEY');
    expect(codes).toContain('KEY_FINGERPRINT_MISMATCH');
    expect(codes).toContain('KEY_HASH_PATH_MISMATCH');
    expect(codes).toContain('KEY_REFERENCES_MISSING_RECEIPT');
    expect(codes).toContain('STALE_CURRENT_COMPETITOR_ID');
    expect(codes).toContain('REASSIGNED_RECEIPT_MISSING_ALIAS');
    expect(codes).toContain('UNOWNED_RECEIPT_INVALID_ACTOR_UID');
    expect(report.blockerCount).toBeGreaterThan(0);
  });

  it('accepts a current reassignment alias when receipt and audit agree', async () => {
    const competitionId = 'evt_consistent';
    const receipt = processedReceipt(competitionId, 'ro_current', {
      competitorId: 'cmp_original',
      currentCompetitorId: 'cmp_current',
    });
    const keyInput = {
      competitionId,
      competitorId: 'cmp_original',
      currentCompetitorId: 'cmp_current',
      siNumber: 8500190,
      cardSeries: 'SI-Card 10',
      checkTimeSec: -1,
      startTimeSec: 36000,
      finishTimeSec: 40000,
      punchCodes: [31, 32],
      punchTimes: [37000, 38000],
    };
    const keyHash = await createLogicalReadoutKeyHash(keyInput);
    const input: ReadoutConsistencyCompetitionInput = {
      competitionId,
      receipts: [receipt],
      keys: [
        keyDocument(keyHash, 'ro_current', {
          competitorId: 'cmp_original',
          currentCompetitorId: 'cmp_current',
        }),
      ],
      competitors: [
        {
          id: 'cmp_current',
          data: { competitorId: 'cmp_current', competitionId },
        },
      ],
      corrections: [
        {
          id: 'corr_current',
          data: {
            readoutId: 'ro_current',
            sequence: 1,
            timestamp: '2026-01-02T00:00:00.000Z',
            originalCompetitorId: 'cmp_original',
            correctedCompetitorId: 'cmp_current',
            result: { status: 'APPLIED' },
          },
        },
      ],
    };

    const report = await analyzeReadoutCompetition(input);

    expect(report.blockerCount).toBe(0);
    expect(report.findings).toEqual([]);
    expect(report.keyCount).toBe(1);
  });

  it('classifies discarded receipts as audit-only and ignores missing former owners', async () => {
    const competitionId = 'evt_discarded';
    const discarded = processedReceipt(competitionId, 'ro_discarded', {
      status: 'DISCARDED',
      competitorId: 'cmp_deleted',
      currentCompetitorId: 'cmp_deleted',
      discardReason: 'UNINTENDED_MP_READOUT',
      discardedBy: 'actor_1',
      discardedAt: new Date('2026-01-03T00:00:00.000Z'),
    });
    const legacyDiscard = processedReceipt(competitionId, 'ro_legacy_discard', {
      competitorId: 'cmp_deleted',
      currentCompetitorId: 'cmp_deleted',
    });
    const active = processedReceipt(competitionId, 'ro_legitimate');
    const activeKeyHash = await createLogicalReadoutKeyHash({
      competitionId,
      competitorId: 'cmp_original',
      currentCompetitorId: 'cmp_original',
      siNumber: 8500190,
      cardSeries: 'SI-Card 10',
      checkTimeSec: -1,
      startTimeSec: 36000,
      finishTimeSec: 40000,
      punchCodes: [31, 32],
      punchTimes: [37000, 38000],
    });

    const report = await analyzeReadoutCompetition({
      competitionId,
      receipts: [discarded, legacyDiscard, active],
      keys: [keyDocument(activeKeyHash, 'ro_legitimate')],
      competitors: [
        {
          id: 'cmp_original',
          data: { competitorId: 'cmp_original', competitionId },
        },
      ],
      corrections: [],
      deletions: [
        {
          id: 'ro_discarded',
          data: {
            readoutId: 'ro_discarded',
            competitionId,
            operationId: 'readout-delete-ro_discarded',
            actorUid: 'actor_1',
            competitorId: 'cmp_deleted',
            reason: 'UNINTENDED_MP_READOUT',
          },
        },
        {
          id: 'ro_legacy_discard',
          data: {
            readoutId: 'ro_legacy_discard',
            competitionId,
            operationId: 'readout-delete-ro_legacy_discard',
            actorUid: 'actor_1',
            competitorId: 'cmp_deleted',
            reason: 'UNINTENDED_MP_READOUT',
          },
        },
      ],
    });

    expect(report.duplicateCount).toBe(0);
    expect(report.blockerCount).toBe(0);
    expect(report.findings).toContainEqual(
      expect.objectContaining({
        severity: 'INFO',
        code: 'INTENTIONALLY_DISCARDED_RECEIPT',
        receiptId: 'ro_discarded',
      })
    );
    expect(report.findings).toContainEqual(
      expect.objectContaining({
        severity: 'INFO',
        code: 'INTENTIONALLY_DISCARDED_RECEIPT',
        receiptId: 'ro_legacy_discard',
      })
    );
    for (const receiptId of ['ro_discarded', 'ro_legacy_discard']) {
      expect(
        report.findings.some(
          (finding) =>
            ['STALE_CURRENT_COMPETITOR_ID', 'RECEIPT_WITHOUT_LOGICAL_KEY'].includes(
              finding.code
            ) && finding.receiptId === receiptId
        )
      ).toBe(false);
    }
  });

  it('blocks discarded receipts whose logical keys were not released', async () => {
    const competitionId = 'evt_discarded_key';
    const discarded = processedReceipt(competitionId, 'ro_discarded_key', {
      status: 'DISCARDED',
      discardReason: 'UNINTENDED_UNKNOWN_READOUT',
      discardedBy: 'actor_1',
      discardedAt: new Date('2026-01-03T00:00:00.000Z'),
    });
    const hash = `sha256:${'d'.repeat(64)}`;

    const report = await analyzeReadoutCompetition({
      competitionId,
      receipts: [discarded],
      keys: [keyDocument(hash, 'ro_discarded_key')],
      competitors: [],
      corrections: [],
      deletions: [
        {
          id: 'ro_discarded_key',
          data: {
            readoutId: 'ro_discarded_key',
            competitionId,
            operationId: 'readout-delete-ro_discarded_key',
            actorUid: 'actor_1',
            competitorId: 'cmp_original',
            reason: 'UNINTENDED_MP_READOUT',
          },
        },
      ],
    });

    expect(report.findings).toContainEqual(
      expect.objectContaining({
        severity: 'BLOCKER',
        code: 'DISCARDED_RECEIPT_HAS_LOGICAL_KEY',
      })
    );
  });

  it('supports a single competition or all competitions using reads only', async () => {
    const firestore = mockFirestore({
      evt_one: { receipts: [], keys: [], competitors: [], corrections: [] },
      evt_two: { receipts: [], keys: [], competitors: [], corrections: [] },
    });

    const single = await inventoryReadoutConsistency(firestore, 'evt_one');
    const all = await inventoryReadoutConsistency(firestore);

    expect(single.scope).toBe('competition');
    expect(single.competitionCount).toBe(1);
    expect(single.competitions.map((report) => report.competitionId)).toEqual([
      'evt_one',
    ]);
    expect(all.scope).toBe('all');
    expect(all.competitionCount).toBe(2);
    expect(all.totals).toMatchObject({
      receiptCount: 0,
      keyCount: 0,
      duplicateCount: 0,
      orphanCount: 0,
      ownershipInconsistencies: 0,
      blockerCount: 0,
    });
  });
});
