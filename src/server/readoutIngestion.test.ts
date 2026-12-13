import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  createLogicalReadoutKeyHash,
  type LogicalReadoutKeyInput,
} from '../utils/logicalReadoutKey';
import { createRawPayloadDigest } from '../utils/readoutIdentity';
import {
  ingestReadout,
  ingestUnknownReadout,
  type ReadoutIngestionInput,
} from './readoutIngestion';

const emulatorDescribe = process.env.FIRESTORE_EMULATOR_HOST ? describe : describe.skip;

emulatorDescribe('ingestReadout', () => {
  const projectId = 'demo-passersi-readout-ingestion-tests';
  const app = initializeApp({ projectId }, `readout-ingestion-${randomUUID()}`);
  const firestore = getFirestore(app);

  beforeAll(async () => {
    const host = process.env.FIRESTORE_EMULATOR_HOST;
    if (!host) throw new Error('FIRESTORE_EMULATOR_HOST is required for this test.');
    const [hostname, port] = host.split(':');
    firestore.settings({ host: `${hostname}:${port}`, ssl: false });
  });

  beforeEach(() => {
    vi.stubEnv('ENABLE_ATOMIC_LOGICAL_READOUT_KEYS', 'false');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await deleteApp(app);
  });

  async function seedReadout(options?: { competitorStatus?: string }) {
    const suffix = randomUUID().replace(/-/g, '');
    const competitionId = `evt_${suffix}`;
    const competitorId = `cmp_${suffix}`;
    const receiptId = `ro_${suffix}`;
    const actorUid = `usr_${suffix}`;
    const siNumber = 85000000 + Math.floor(Math.random() * 1000000);
    const competitionRef = firestore.collection('competitions').doc(competitionId);
    const competitorRef = competitionRef.collection('competitors').doc(competitorId);
    const receiptCollection = competitionRef.collection('readoutReceipts');
    const receiptRef = receiptCollection.doc(receiptId);
    const publicResultRef = competitionRef.collection('publicResults').doc(competitorId);
    const baseInput: ReadoutIngestionInput = {
      competitorId,
      siNumber,
      cardSeries: 'SI-Card 10',
      stationCode: 1,
      checkTimeSec: -1,
      startTimeSec: 36000,
      finishTimeSec: 40000,
      punchCodes: [31, 32],
      punchTimes: [37000, 38000],
      rawHex: '012345',
      result: {
        status: 'OK',
        checkTimeSec: -1,
        startTimeSec: 36000,
        finishTimeSec: 40000,
        runningTimeSec: 4000,
        readoutAtIso: new Date().toISOString(),
      },
    };
    const competitorData = {
      competitorId,
      competitionId,
      ownerUid: actorUid,
      bib: 1,
      fullName: 'Readout Runner',
      club: 'Readout Club',
      classId: 'cls_open',
      siNumber,
      cardSeries: 'SI-Card 10',
      isRentalCard: false,
      rentalReturned: false,
      status: options?.competitorStatus ?? 'REGISTERED',
      allocatedStartSec: -1,
      checkTimeSec: -1,
      startTimeSec: -1,
      finishTimeSec: -1,
      manualFinishTimeSec: -1,
      runningTimeSec: -1,
      readoutAtIso: '',
      punchCodes: [],
      punchTimes: [],
    };

    await Promise.all([
      firestore.collection('roleAssignments').doc(actorUid).set({
        uid: actorUid,
        role: 'READOUT',
      }),
      competitionRef.set({
        competitionId,
        ownerUid: `usr_owner_${suffix}`,
        status: 'LIVE',
        competitorCount: 1,
        finishedCount: 0,
      }),
      competitorRef.set(competitorData),
    ]);

    return {
      competitionId,
      competitorId,
      receiptId,
      actorUid,
      siNumber,
      input: baseInput,
      competitionRef,
      competitorRef,
      receiptCollection,
      receiptRef,
      publicResultRef,
      async addProcessedReceipt(id: string, currentCompetitorId?: string) {
        await receiptCollection.doc(id).set({
          receiptId: id,
          competitionId,
          ownerUid: actorUid,
          clientReadoutId: id,
          siNumber,
          cardSeries: baseInput.cardSeries,
          stationCode: baseInput.stationCode,
          checkTimeSec: baseInput.checkTimeSec,
          startTimeSec: baseInput.startTimeSec,
          finishTimeSec: baseInput.finishTimeSec,
          punchCodes: baseInput.punchCodes,
          punchTimes: baseInput.punchTimes,
          rawHex: baseInput.rawHex,
          status: 'PROCESSED',
          competitorId,
          ...(currentCompetitorId ? { currentCompetitorId } : {}),
          createdAt: new Date(),
        });
      },
      async cleanup() {
        await firestore.recursiveDelete(competitionRef);
        await firestore.collection('roleAssignments').doc(actorUid).delete();
      },
    };
  }

  it('preserves legacy ingestion behavior and creates no logical key when disabled', async () => {
    vi.stubEnv('ENABLE_ATOMIC_LOGICAL_READOUT_KEYS', 'false');
    const fixture = await seedReadout();
    try {
      const result = await ingestReadout(
        firestore,
        { uid: fixture.actorUid },
        fixture.competitionId,
        fixture.receiptId,
        fixture.input
      );

      expect(result).toMatchObject({
        status: 'PROCESSED',
        competitorId: fixture.competitorId,
        replayed: false,
      });
      expect(
        (await fixture.competitionRef.collection('logicalReadoutKeys').get()).size
      ).toBe(0);
      expect((await fixture.receiptRef.get()).data()?.rawHex).toBe(
        fixture.input.rawHex
      );
      expect((await fixture.competitorRef.get()).data()?.status).toBe('OK');
      expect((await fixture.publicResultRef.get()).exists).toBe(true);
    } finally {
      await fixture.cleanup();
    }
  });

  it('reserves one key atomically and replays an exact retry when enabled', async () => {
    vi.stubEnv('ENABLE_ATOMIC_LOGICAL_READOUT_KEYS', 'true');
    const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const fixture = await seedReadout();
    const input = {
      ...fixture.input,
      rawPayloadDigest: await createRawPayloadDigest(fixture.input.rawHex),
    };
    try {
      const first = await ingestReadout(
        firestore,
        { uid: fixture.actorUid },
        fixture.competitionId,
        fixture.receiptId,
        input
      );
      const replay = await ingestReadout(
        firestore,
        { uid: fixture.actorUid },
        fixture.competitionId,
        fixture.receiptId,
        input
      );

      expect(first).toMatchObject({
        status: 'PROCESSED',
        competitorId: fixture.competitorId,
        replayed: false,
      });
      expect(replay).toMatchObject({
        status: 'PROCESSED',
        competitorId: fixture.competitorId,
        replayed: true,
      });
      expect(
        (await fixture.competitionRef.collection('logicalReadoutKeys').get()).size
      ).toBe(1);
      expect((await fixture.receiptRef.get()).data()).toMatchObject({
        rawPayloadDigest: input.rawPayloadDigest,
        rawHex: input.rawHex,
      });
      expect((await fixture.receiptCollection.get()).size).toBe(1);
      expect((await fixture.competitionRef.get()).data()?.finishedCount).toBe(1);
      const monitoringLog = log.mock.calls.find(([message]) =>
        String(message).includes('"operation":"ingest_readout"')
      )?.[0];
      expect(monitoringLog).toBeDefined();
      const monitoringEvent = JSON.parse(
        String(monitoringLog)
      ) as Record<string, unknown>;
      expect(monitoringEvent).toMatchObject({
        competitionId: fixture.competitionId,
        clientReadoutId: fixture.receiptId,
        operation: 'ingest_readout',
        outcome: 'RESERVED',
      });
      expect(typeof monitoringEvent.timestamp).toBe('string');
      expect(monitoringEvent).not.toHaveProperty('rawHex');
    } finally {
      log.mockRestore();
      await fixture.cleanup();
    }
  });

  it('prevents concurrent logical duplicates when atomic keys are enabled', async () => {
    vi.stubEnv('ENABLE_ATOMIC_LOGICAL_READOUT_KEYS', 'true');
    const fixture = await seedReadout();
    const secondReceiptId = `ro_${randomUUID().replace(/-/g, '')}`;
    try {
      const results = await Promise.all([
        ingestReadout(
          firestore,
          { uid: fixture.actorUid },
          fixture.competitionId,
          fixture.receiptId,
          fixture.input
        ),
        ingestReadout(
          firestore,
          { uid: fixture.actorUid },
          fixture.competitionId,
          secondReceiptId,
          fixture.input
        ),
      ]);

      expect(results.map((result) => result.status).sort()).toEqual([
        'DUPLICATE',
        'PROCESSED',
      ]);
      expect(
        (await fixture.competitionRef.collection('logicalReadoutKeys').get()).size
      ).toBe(1);
      expect((await fixture.receiptCollection.get()).size).toBe(1);
      expect((await fixture.competitionRef.get()).data()?.finishedCount).toBe(1);
      expect((await fixture.publicResultRef.get()).exists).toBe(true);
    } finally {
      await fixture.cleanup();
    }
  }, 20000);

  it('creates one actor-scoped UNKNOWN receipt for concurrent transport-equivalent reads', async () => {
    vi.stubEnv('ENABLE_ATOMIC_LOGICAL_READOUT_KEYS', 'true');
    const suffix = randomUUID().replace(/-/g, '');
    const competitionId = `evt_${suffix}`;
    const actorUid = `usr_${suffix}`;
    const otherActorUid = `usr_other_${suffix}`;
    const firstReceiptId = `ro_usb_${suffix}`;
    const secondReceiptId = `ro_bt_${suffix}`;
    const siNumber = 85000000 + Math.floor(Math.random() * 1000000);
    const competitionRef = firestore.collection('competitions').doc(competitionId);
    const receiptCollection = competitionRef.collection('readoutReceipts');
    const unknownInput = {
      siNumber,
      cardSeries: 'SI-Card 10',
      stationCode: 8,
      checkTimeSec: -1,
      startTimeSec: 36000,
      finishTimeSec: 40000,
      punchCodes: [31, 32],
      punchTimes: [37000, 38000],
      rawHex: 'transport-specific-payload',
    };

    await Promise.all([
      competitionRef.set({
        competitionId,
        ownerUid: `usr_owner_${suffix}`,
        status: 'LIVE',
        competitorCount: 0,
        finishedCount: 0,
      }),
      firestore.collection('roleAssignments').doc(actorUid).set({
        uid: actorUid,
        role: 'READOUT',
      }),
      firestore.collection('roleAssignments').doc(otherActorUid).set({
        uid: otherActorUid,
        role: 'READOUT',
      }),
    ]);

    try {
      const results = await Promise.all([
        ingestUnknownReadout(
          firestore,
          { uid: actorUid },
          competitionId,
          firstReceiptId,
          unknownInput
        ),
        ingestUnknownReadout(
          firestore,
          { uid: actorUid },
          competitionId,
          secondReceiptId,
          { ...unknownInput, rawHex: 'different-transport-payload' }
        ),
      ]);
      const receipts = await receiptCollection.get();
      const keys = await competitionRef.collection('logicalReadoutKeys').get();
      const persistedReceipt = receipts.docs[0]?.data();

      expect(results.map((result) => result.replayed).sort()).toEqual([
        false,
        true,
      ]);
      expect(receipts.size).toBe(1);
      expect(keys.size).toBe(1);
      expect(persistedReceipt).toMatchObject({
        status: 'UNKNOWN',
        competitorId: '',
        currentCompetitorId: '',
        ownerUid: actorUid,
      });
      expect(keys.docs[0]?.data()).toMatchObject({
        clientReadoutId: persistedReceipt?.clientReadoutId,
        competitorId: '',
        currentCompetitorId: '',
        actorUid,
      });

      const winningReceiptId = String(persistedReceipt?.clientReadoutId);
      await expect(
        ingestUnknownReadout(
          firestore,
          { uid: actorUid },
          competitionId,
          winningReceiptId,
          { ...unknownInput, punchCodes: [31, 33], punchTimes: [37000, 39000] }
        )
      ).rejects.toMatchObject({ statusCode: 409 });
      expect((await receiptCollection.get()).size).toBe(1);
      expect((await competitionRef.collection('logicalReadoutKeys').get()).size)
        .toBe(1);

      const otherActorResult = await ingestUnknownReadout(
        firestore,
        { uid: otherActorUid },
        competitionId,
        `ro_other_actor_${suffix}`,
        { ...unknownInput, rawHex: 'same-logical-payload-different-owner' }
      );
      expect(otherActorResult.replayed).toBe(false);
      expect((await receiptCollection.get()).size).toBe(2);
      expect((await competitionRef.collection('logicalReadoutKeys').get()).size)
        .toBe(2);
    } finally {
      await firestore.recursiveDelete(competitionRef);
      await firestore.collection('roleAssignments').doc(actorUid).delete();
      await firestore.collection('roleAssignments').doc(otherActorUid).delete();
    }
  }, 20000);

  it('preserves UNKNOWN receipt creation without logical keys when disabled', async () => {
    vi.stubEnv('ENABLE_ATOMIC_LOGICAL_READOUT_KEYS', 'false');
    const suffix = randomUUID().replace(/-/g, '');
    const competitionId = `evt_${suffix}`;
    const actorUid = `usr_${suffix}`;
    const receiptId = `ro_${suffix}`;
    const competitionRef = firestore.collection('competitions').doc(competitionId);

    await Promise.all([
      competitionRef.set({
        competitionId,
        ownerUid: `usr_owner_${suffix}`,
        status: 'LIVE',
        competitorCount: 0,
        finishedCount: 0,
      }),
      firestore.collection('roleAssignments').doc(actorUid).set({
        uid: actorUid,
        role: 'READOUT',
      }),
    ]);

    try {
      const result = await ingestUnknownReadout(
        firestore,
        { uid: actorUid },
        competitionId,
        receiptId,
        {
          siNumber: 8500190,
          cardSeries: 'SI-Card 10',
          stationCode: 8,
          checkTimeSec: -1,
          startTimeSec: 36000,
          finishTimeSec: 40000,
          punchCodes: [31],
          punchTimes: [37000],
          rawHex: '010203',
        }
      );

      expect(result).toMatchObject({
        status: 'UNKNOWN',
        competitorId: null,
        replayed: false,
      });
      expect((await competitionRef.collection('readoutReceipts').get()).size)
        .toBe(1);
      expect((await competitionRef.collection('logicalReadoutKeys').get()).size)
        .toBe(0);
    } finally {
      await firestore.recursiveDelete(competitionRef);
      await firestore.collection('roleAssignments').doc(actorUid).delete();
    }
  });

  it('does not mutate results when reservation finds an orphan key', async () => {
    vi.stubEnv('ENABLE_ATOMIC_LOGICAL_READOUT_KEYS', 'true');
    const fixture = await seedReadout();
    const keyInput: LogicalReadoutKeyInput = {
      competitionId: fixture.competitionId,
      competitorId: fixture.competitorId,
      currentCompetitorId: fixture.competitorId,
      actorUid: fixture.actorUid,
      siNumber: fixture.siNumber,
      cardSeries: fixture.input.cardSeries,
      checkTimeSec: fixture.input.checkTimeSec,
      startTimeSec: fixture.input.startTimeSec,
      finishTimeSec: fixture.input.finishTimeSec,
      punchCodes: fixture.input.punchCodes,
      punchTimes: fixture.input.punchTimes,
    };
    try {
      const keyHash = await createLogicalReadoutKeyHash(keyInput);
      await fixture.competitionRef
        .collection('logicalReadoutKeys')
        .doc(keyHash)
        .set({
          keyHash,
          clientReadoutId: `ro_missing_${randomUUID().replace(/-/g, '')}`,
          competitorId: fixture.competitorId,
          currentCompetitorId: fixture.competitorId,
          siNumber: fixture.siNumber,
          createdAt: new Date(),
          schemaVersion: 1,
        });
      const competitorBefore = (await fixture.competitorRef.get()).data();
      const competitionBefore = (await fixture.competitionRef.get()).data();

      await expect(
        ingestReadout(
          firestore,
          { uid: fixture.actorUid },
          fixture.competitionId,
          fixture.receiptId,
          fixture.input
        )
      ).rejects.toMatchObject({ statusCode: 409 });

      expect((await fixture.receiptRef.get()).exists).toBe(false);
      expect((await fixture.competitorRef.get()).data()).toEqual(competitorBefore);
      expect((await fixture.competitionRef.get()).data()).toEqual(competitionBefore);
      expect((await fixture.publicResultRef.get()).exists).toBe(false);
      expect(
        (await fixture.competitionRef.collection('logicalReadoutKeys').get()).size
      ).toBe(1);
    } finally {
      await fixture.cleanup();
    }
  });

  it('does not create a receipt or mutate results for an exact logical duplicate', async () => {
    const fixture = await seedReadout();
    const originalReceiptId = `ro_original_${randomUUID().replace(/-/g, '')}`;
    try {
      await fixture.addProcessedReceipt(originalReceiptId);
      const competitorBefore = (await fixture.competitorRef.get()).data();
      const competitionBefore = (await fixture.competitionRef.get()).data();
      const result = await ingestReadout(
        firestore,
        { uid: fixture.actorUid },
        fixture.competitionId,
        fixture.receiptId,
        fixture.input
      );

      expect(result).toMatchObject({
        status: 'DUPLICATE',
        competitorId: fixture.competitorId,
        duplicateReceiptId: originalReceiptId,
        replayed: false,
      });

      expect((await fixture.receiptRef.get()).exists).toBe(false);
      expect((await fixture.competitorRef.get()).data()).toEqual(competitorBefore);
      expect((await fixture.competitionRef.get()).data()).toEqual(competitionBefore);
      expect((await fixture.publicResultRef.get()).exists).toBe(false);
      expect((await fixture.receiptCollection.get()).size).toBe(1);
    } finally {
      await fixture.cleanup();
    }
  });

  it('does not treat a reassigned receipt as a duplicate for the original owner', async () => {
    const fixture = await seedReadout();
    const originalReceiptId = `ro_original_${randomUUID().replace(/-/g, '')}`;
    const currentCompetitorId = `cmp_corrected_${randomUUID().replace(/-/g, '')}`;
    try {
      await fixture.addProcessedReceipt(originalReceiptId, currentCompetitorId);
      const result = await ingestReadout(
        firestore,
        { uid: fixture.actorUid },
        fixture.competitionId,
        fixture.receiptId,
        fixture.input
      );

      expect(result).toMatchObject({
        status: 'PROCESSED',
        competitorId: fixture.competitorId,
        replayed: false,
      });
      expect((await fixture.receiptRef.get()).exists).toBe(true);
      expect((await fixture.receiptCollection.get()).size).toBe(2);
    } finally {
      await fixture.cleanup();
    }
  });

  it('processes a readout with different punch data', async () => {
    const fixture = await seedReadout();
    const originalReceiptId = `ro_original_${randomUUID().replace(/-/g, '')}`;
    try {
      await fixture.addProcessedReceipt(originalReceiptId);
      const result = await ingestReadout(
        firestore,
        { uid: fixture.actorUid },
        fixture.competitionId,
        fixture.receiptId,
        {
          ...fixture.input,
          punchCodes: [31, 33],
          punchTimes: [37000, 39000],
        }
      );

      expect(result).toMatchObject({
        status: 'PROCESSED',
        competitorId: fixture.competitorId,
        replayed: false,
      });
      expect((await fixture.receiptRef.get()).data()).toMatchObject({
        status: 'PROCESSED',
        currentCompetitorId: fixture.competitorId,
        punchCodes: [31, 33],
        punchTimes: [37000, 39000],
      });
      expect((await fixture.receiptCollection.get()).size).toBe(2);
      expect((await fixture.competitorRef.get()).data()).toMatchObject({
        status: 'OK',
        punchCodes: [31, 33],
        punchTimes: [37000, 39000],
      });
      expect((await fixture.publicResultRef.get()).data()?.status).toBe('OK');
      expect((await fixture.competitionRef.get()).data()?.finishedCount).toBe(1);
    } finally {
      await fixture.cleanup();
    }
  });

  it('serializes concurrent exact captures so only one receipt is processed', async () => {
    const fixture = await seedReadout();
    const secondReceiptId = `ro_${randomUUID().replace(/-/g, '')}`;
    try {
      const results = await Promise.all([
        ingestReadout(
          firestore,
          { uid: fixture.actorUid },
          fixture.competitionId,
          fixture.receiptId,
          fixture.input
        ),
        ingestReadout(
          firestore,
          { uid: fixture.actorUid },
          fixture.competitionId,
          secondReceiptId,
          fixture.input
        ),
      ]);

      expect(results.map((result) => result.status).sort()).toEqual([
        'DUPLICATE',
        'PROCESSED',
      ]);
      expect((await fixture.receiptCollection.get()).size).toBe(1);
      expect((await fixture.competitionRef.get()).data()?.finishedCount).toBe(1);
    } finally {
      await fixture.cleanup();
    }
  });

  it('preserves same-receipt-ID replay behavior without reapplying the result', async () => {
    const fixture = await seedReadout();
    try {
      await fixture.addProcessedReceipt(fixture.receiptId);
      const result = await ingestReadout(
        firestore,
        { uid: fixture.actorUid },
        fixture.competitionId,
        fixture.receiptId,
        fixture.input
      );

      expect(result).toMatchObject({
        status: 'PROCESSED',
        competitorId: fixture.competitorId,
        replayed: true,
      });
      expect((await fixture.competitorRef.get()).data()?.status).toBe('REGISTERED');
      expect((await fixture.competitionRef.get()).data()?.finishedCount).toBe(0);
      expect((await fixture.receiptCollection.get()).size).toBe(1);
      await expect(
        ingestReadout(
          firestore,
          { uid: fixture.actorUid },
          fixture.competitionId,
          fixture.receiptId,
          { ...fixture.input, rawHex: 'different-payload' }
        )
      ).rejects.toThrow('already used for another readout');
    } finally {
      await fixture.cleanup();
    }
  });

  it('rejects same-receipt-ID replay for a different current owner', async () => {
    const fixture = await seedReadout();
    const currentCompetitorId = `cmp_current_${randomUUID().replace(/-/g, '')}`;
    try {
      await fixture.addProcessedReceipt(fixture.receiptId, currentCompetitorId);
      await expect(
        ingestReadout(
          firestore,
          { uid: fixture.actorUid },
          fixture.competitionId,
          fixture.receiptId,
          fixture.input
        )
      ).rejects.toThrow('already used for another readout');
    } finally {
      await fixture.cleanup();
    }
  });

  it('accepts same-receipt-ID replay for the reassigned current owner', async () => {
    const fixture = await seedReadout();
    const currentCompetitorId = `cmp_current_${randomUUID().replace(/-/g, '')}`;
    try {
      await fixture.addProcessedReceipt(fixture.receiptId, currentCompetitorId);
      const result = await ingestReadout(
        firestore,
        { uid: fixture.actorUid },
        fixture.competitionId,
        fixture.receiptId,
        {
          ...fixture.input,
          competitorId: currentCompetitorId,
        }
      );

      expect(result).toMatchObject({
        status: 'PROCESSED',
        competitorId: currentCompetitorId,
        replayed: true,
      });
    } finally {
      await fixture.cleanup();
    }
  });
});
