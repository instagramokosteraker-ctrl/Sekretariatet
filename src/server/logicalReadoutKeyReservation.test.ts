import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  reassignLogicalReadoutKeyAlias,
  reserveLogicalReadoutKeyInTransaction,
  reserveLogicalReadoutKeyAndReceipt,
} from './logicalReadoutKeyReservation';
import {
  createLogicalReadoutKeyHash,
  type LogicalReadoutKeyInput,
} from '../utils/logicalReadoutKey';

const emulatorDescribe = process.env.FIRESTORE_EMULATOR_HOST ? describe : describe.skip;

emulatorDescribe('logical readout key reservation', () => {
  const projectId = 'demo-passersi-logical-readout-key-tests';
  const app = initializeApp({ projectId }, `logical-key-${randomUUID()}`);
  const firestore = getFirestore(app);

  beforeAll(async () => {
    const host = process.env.FIRESTORE_EMULATOR_HOST;
    if (!host) throw new Error('FIRESTORE_EMULATOR_HOST is required.');
    const [hostname, port] = host.split(':');
    firestore.settings({ host: `${hostname}:${port}`, ssl: false });
  });

  afterAll(async () => {
    await deleteApp(app);
  });

  function makeInput(
    competitionId: string,
    clientReadoutId: string,
    currentCompetitorId = 'cmp_current'
  ) {
    const keyInput: LogicalReadoutKeyInput = {
      competitionId,
      currentCompetitorId,
      competitorId: 'cmp_original',
      siNumber: 9150186,
      cardSeries: 'SI-Card 11',
      checkTimeSec: -1,
      startTimeSec: 36000,
      finishTimeSec: 40000,
      punchCodes: [31, 32],
      punchTimes: [37000, 38000],
    };
    return {
      keyInput,
      receiptData: {
        receiptId: clientReadoutId,
        clientReadoutId,
        competitionId,
        ownerUid: 'actor-1',
        siNumber: 9150186,
        cardSeries: 'SI-Card 11',
        stationCode: 1,
        checkTimeSec: -1,
        startTimeSec: 36000,
        finishTimeSec: 40000,
        punchCodes: [31, 32],
        punchTimes: [37000, 38000],
        rawHex: 'USB-RAW',
        status: 'PROCESSED',
        competitorId: 'cmp_original',
        currentCompetitorId,
      },
    };
  }

  async function seedCompetition(competitionId: string) {
    const competitionRef = firestore.collection('competitions').doc(competitionId);
    await competitionRef.set({
      competitionId,
      ownerUid: 'actor-1',
      status: 'LIVE',
    });
    return competitionRef;
  }

  it('allows exactly one concurrent reservation for the same logical key', async () => {
    const competitionId = `evt_${randomUUID().replace(/-/g, '')}`;
    const competitionRef = await seedCompetition(competitionId);
    const first = makeInput(competitionId, `ro_${randomUUID().replace(/-/g, '')}`);
    const second = makeInput(competitionId, `ro_${randomUUID().replace(/-/g, '')}`);
    try {
      const outcomes = await Promise.all([
        reserveLogicalReadoutKeyAndReceipt(firestore, {
          competitionId,
          clientReadoutId: first.receiptData.clientReadoutId as string,
          keyInput: first.keyInput,
          receiptData: first.receiptData,
        }),
        reserveLogicalReadoutKeyAndReceipt(firestore, {
          competitionId,
          clientReadoutId: second.receiptData.clientReadoutId as string,
          keyInput: second.keyInput,
          receiptData: second.receiptData,
        }),
      ]);

      expect(outcomes.map((outcome) => outcome.status).sort()).toEqual([
        'ALREADY_EXISTS',
        'RESERVED',
      ]);
      const keyDocs = await competitionRef.collection('logicalReadoutKeys').get();
      const receiptDocs = await competitionRef.collection('readoutReceipts').get();
      expect(keyDocs.size).toBe(1);
      expect(receiptDocs.size).toBe(1);
    } finally {
      await firestore.recursiveDelete(competitionRef);
    }
  }, 20000);

  it('resolves a logical key that belongs to another receipt', async () => {
    const competitionId = `evt_${randomUUID().replace(/-/g, '')}`;
    const competitionRef = await seedCompetition(competitionId);
    const existing = makeInput(competitionId, `ro_${randomUUID().replace(/-/g, '')}`);
    const retry = makeInput(competitionId, `ro_${randomUUID().replace(/-/g, '')}`);
    try {
      await reserveLogicalReadoutKeyAndReceipt(firestore, {
        competitionId,
        clientReadoutId: existing.receiptData.clientReadoutId as string,
        keyInput: existing.keyInput,
        receiptData: existing.receiptData,
      });

      const outcome = await reserveLogicalReadoutKeyAndReceipt(firestore, {
        competitionId,
        clientReadoutId: retry.receiptData.clientReadoutId as string,
        keyInput: retry.keyInput,
        receiptData: retry.receiptData,
      });

      expect(outcome).toMatchObject({
        status: 'ALREADY_EXISTS',
        existingReceiptId: existing.receiptData.clientReadoutId,
      });
      expect(
        (await competitionRef.collection('logicalReadoutKeys').get()).size
      ).toBe(1);
      expect(
        (await competitionRef.collection('readoutReceipts').get()).size
      ).toBe(1);
    } finally {
      await firestore.recursiveDelete(competitionRef);
    }
  });

  it('returns a conflict when an existing key references a missing receipt', async () => {
    const competitionId = `evt_${randomUUID().replace(/-/g, '')}`;
    const competitionRef = await seedCompetition(competitionId);
    const input = makeInput(competitionId, `ro_${randomUUID().replace(/-/g, '')}`);
    const missingReceiptId = `ro_${randomUUID().replace(/-/g, '')}`;
    try {
      const keyHash = await createLogicalReadoutKeyHash(input.keyInput);
      await competitionRef.collection('logicalReadoutKeys').doc(keyHash).set({
        keyHash,
        clientReadoutId: missingReceiptId,
        competitorId: 'cmp_original',
        currentCompetitorId: 'cmp_current',
        siNumber: 9150186,
        createdAt: new Date(),
        schemaVersion: 1,
      });

      const outcome = await reserveLogicalReadoutKeyAndReceipt(firestore, {
        competitionId,
        clientReadoutId: input.receiptData.clientReadoutId as string,
        keyInput: input.keyInput,
        receiptData: input.receiptData,
      });

      expect(outcome).toMatchObject({
        status: 'CONFLICT',
        existingReceiptId: missingReceiptId,
      });
      expect(
        (await competitionRef.collection('readoutReceipts').get()).size
      ).toBe(0);
    } finally {
      await firestore.recursiveDelete(competitionRef);
    }
  });

  it('rejects the same client readout ID with a changed logical payload', async () => {
    const competitionId = `evt_${randomUUID().replace(/-/g, '')}`;
    const competitionRef = await seedCompetition(competitionId);
    const input = makeInput(competitionId, `ro_${randomUUID().replace(/-/g, '')}`);
    try {
      await reserveLogicalReadoutKeyAndReceipt(firestore, {
        competitionId,
        clientReadoutId: input.receiptData.clientReadoutId as string,
        keyInput: input.keyInput,
        receiptData: input.receiptData,
      });

      const changed = makeInput(
        competitionId,
        input.receiptData.clientReadoutId as string
      );
      changed.keyInput.punchTimes = [37000, 39000];
      changed.receiptData.punchTimes = [37000, 39000];
      const outcome = await reserveLogicalReadoutKeyAndReceipt(firestore, {
        competitionId,
        clientReadoutId: changed.receiptData.clientReadoutId as string,
        keyInput: changed.keyInput,
        receiptData: changed.receiptData,
      });

      expect(outcome).toMatchObject({
        status: 'CONFLICT',
        existingReceiptId: input.receiptData.clientReadoutId,
      });
      expect(
        (await competitionRef.collection('logicalReadoutKeys').get()).size
      ).toBe(1);
      expect(
        (await competitionRef.collection('readoutReceipts').get()).size
      ).toBe(1);
    } finally {
      await firestore.recursiveDelete(competitionRef);
    }
  });

  it('does not leave an orphan key when receipt creation cannot proceed', async () => {
    const competitionId = `evt_${randomUUID().replace(/-/g, '')}`;
    const competitionRef = await seedCompetition(competitionId);
    const input = makeInput(competitionId, `ro_${randomUUID().replace(/-/g, '')}`);
    try {
      await competitionRef
        .collection('readoutReceipts')
        .doc(input.receiptData.clientReadoutId as string)
        .set(input.receiptData);
      const outcome = await reserveLogicalReadoutKeyAndReceipt(firestore, {
        competitionId,
        clientReadoutId: input.receiptData.clientReadoutId as string,
        keyInput: input.keyInput,
        receiptData: input.receiptData,
      });

      expect(outcome.status).toBe('CONFLICT');
      expect(
        (await competitionRef.collection('logicalReadoutKeys').get()).size
      ).toBe(0);
    } finally {
      await firestore.recursiveDelete(competitionRef);
    }
  });

  it('rolls back the key and receipt together when the outer transaction aborts', async () => {
    const competitionId = `evt_${randomUUID().replace(/-/g, '')}`;
    const competitionRef = await seedCompetition(competitionId);
    const input = makeInput(competitionId, `ro_${randomUUID().replace(/-/g, '')}`);
    try {
      await expect(
        firestore.runTransaction(async (transaction) => {
          const outcome = await reserveLogicalReadoutKeyInTransaction(
            firestore,
            transaction,
            {
              competitionId,
              clientReadoutId: input.receiptData.clientReadoutId as string,
              keyInput: input.keyInput,
              receiptData: input.receiptData,
            }
          );
          expect(outcome.status).toBe('RESERVED');
          throw new Error('Abort the parent ingestion transaction.');
        })
      ).rejects.toThrow('Abort the parent ingestion transaction.');

      expect(
        (await competitionRef.collection('logicalReadoutKeys').get()).size
      ).toBe(0);
      expect(
        (await competitionRef.collection('readoutReceipts').get()).size
      ).toBe(0);
    } finally {
      await firestore.recursiveDelete(competitionRef);
    }
  });

  it('returns the existing receipt after a retry', async () => {
    const competitionId = `evt_${randomUUID().replace(/-/g, '')}`;
    const competitionRef = await seedCompetition(competitionId);
    const input = makeInput(competitionId, `ro_${randomUUID().replace(/-/g, '')}`);
    try {
      const first = await reserveLogicalReadoutKeyAndReceipt(firestore, {
        competitionId,
        clientReadoutId: input.receiptData.clientReadoutId as string,
        keyInput: input.keyInput,
        receiptData: input.receiptData,
      });
      const retry = await reserveLogicalReadoutKeyAndReceipt(firestore, {
        competitionId,
        clientReadoutId: input.receiptData.clientReadoutId as string,
        keyInput: input.keyInput,
        receiptData: input.receiptData,
      });

      expect(first.status).toBe('RESERVED');
      expect(retry).toMatchObject({
        status: 'ALREADY_EXISTS',
        existingReceiptId: input.receiptData.clientReadoutId,
      });
    } finally {
      await firestore.recursiveDelete(competitionRef);
    }
  });

  it('moves a reassigned key alias without leaving the old key', async () => {
    const competitionId = `evt_${randomUUID().replace(/-/g, '')}`;
    const competitionRef = await seedCompetition(competitionId);
    const receiptId = `ro_${randomUUID().replace(/-/g, '')}`;
    const oldInput = makeInput(competitionId, receiptId, 'cmp_old');
    const newInput = makeInput(competitionId, receiptId, 'cmp_new');
    try {
      await reserveLogicalReadoutKeyAndReceipt(firestore, {
        competitionId,
        clientReadoutId: receiptId,
        keyInput: oldInput.keyInput,
        receiptData: oldInput.receiptData,
      });
      const outcome = await reassignLogicalReadoutKeyAlias(firestore, {
        competitionId,
        clientReadoutId: receiptId,
        oldKeyInput: oldInput.keyInput,
        newKeyInput: newInput.keyInput,
        oldCurrentCompetitorId: 'cmp_old',
        newCurrentCompetitorId: 'cmp_new',
      });

      expect(outcome.status).toBe('RESERVED');
      const keyDocs = await competitionRef.collection('logicalReadoutKeys').get();
      expect(keyDocs.size).toBe(1);
      expect(keyDocs.docs[0]?.data()).toMatchObject({
        currentCompetitorId: 'cmp_new',
        clientReadoutId: receiptId,
      });
      expect(
        (await competitionRef.collection('readoutReceipts').doc(receiptId).get())
          .data()
          ?.currentCompetitorId
      ).toBe('cmp_new');
    } finally {
      await firestore.recursiveDelete(competitionRef);
    }
  });

  it('uses actorUid scope for unowned reservations', async () => {
    const competitionId = `evt_${randomUUID().replace(/-/g, '')}`;
    const competitionRef = await seedCompetition(competitionId);
    const receiptId = `ro_${randomUUID().replace(/-/g, '')}`;
    const keyInput: LogicalReadoutKeyInput = {
      competitionId,
      currentCompetitorId: '',
      competitorId: '',
      actorUid: 'actor-1',
      siNumber: 9150186,
      cardSeries: 'SI-Card 11',
      checkTimeSec: -1,
      startTimeSec: 36000,
      finishTimeSec: 40000,
      punchCodes: [31],
      punchTimes: [37000],
    };
    try {
      const outcome = await reserveLogicalReadoutKeyAndReceipt(firestore, {
        competitionId,
        clientReadoutId: receiptId,
        keyInput,
        receiptData: {
          receiptId,
          clientReadoutId: receiptId,
          competitionId,
          ownerUid: 'actor-1',
          siNumber: 9150186,
          cardSeries: 'SI-Card 11',
          stationCode: 1,
          checkTimeSec: -1,
          startTimeSec: 36000,
          finishTimeSec: 40000,
          punchCodes: [31],
          punchTimes: [37000],
          rawHex: 'RAW',
          status: 'UNKNOWN',
          competitorId: '',
          currentCompetitorId: '',
        },
      });

      expect(outcome.status).toBe('RESERVED');
      const keyDoc = (await competitionRef.collection('logicalReadoutKeys').get())
        .docs[0]?.data();
      expect(keyDoc).toMatchObject({
        actorUid: 'actor-1',
        competitorId: '',
        currentCompetitorId: '',
      });
    } finally {
      await firestore.recursiveDelete(competitionRef);
    }
  });
});
