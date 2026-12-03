import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteReadoutResult, ReadoutDeletionError } from './readoutDeletion';

const emulatorDescribe = process.env.FIRESTORE_EMULATOR_HOST ? describe : describe.skip;

emulatorDescribe('deleteReadoutResult', () => {
  const projectId = 'demo-passersi-readout-deletion-tests';
  const app = initializeApp({ projectId }, `readout-deletion-${randomUUID()}`);
  const firestore = getFirestore(app);

  beforeAll(async () => {
    const host = process.env.FIRESTORE_EMULATOR_HOST;
    if (!host) throw new Error('FIRESTORE_EMULATOR_HOST is required for this test.');
    const [hostname, port] = host.split(':');
    firestore.settings({ host: `${hostname}:${port}`, ssl: false });
  });

  afterAll(async () => {
    await deleteApp(app);
  });

  async function seedReadout(autoCreated = false) {
    const suffix = randomUUID().replace(/-/g, '');
    const competitionId = `evt_${suffix}`;
    const actorUid = `usr_${suffix}`;
    const competitorId = `cmp_${suffix}`;
    const readoutId = `ro_${suffix}`;
    const siNumber = 510123;
    const competitionRef = firestore.collection('competitions').doc(competitionId);
    const competitorRef = competitionRef.collection('competitors').doc(competitorId);
    const receiptRef = competitionRef.collection('readoutReceipts').doc(readoutId);
    const publicResultRef = competitionRef.collection('publicResults').doc(competitorId);
    const assignmentRef = competitionRef
      .collection('siCardAssignments')
      .doc(String(siNumber));
    const now = Timestamp.now();

    await Promise.all([
      competitionRef.set({
        competitionId,
        ownerUid: `owner_${suffix}`,
        status: 'LIVE',
        competitorCount: 1,
        finishedCount: 1,
      }),
      firestore.collection('roleAssignments').doc(actorUid).set({
        uid: actorUid,
        role: 'READOUT',
      }),
      competitorRef.set({
        competitorId,
        competitionId,
        ownerUid: actorUid,
        bib: 1,
        fullName: 'Readout Runner',
        club: 'Readout Club',
        classId: 'cls_open',
        siNumber,
        cardSeries: 'SI-Card 10',
        status: 'MP',
        allocatedStartSec: -1,
        checkTimeSec: -1,
        startTimeSec: 36000,
        finishTimeSec: 40000,
        manualFinishTimeSec: -1,
        runningTimeSec: 4000,
        readoutAtIso: '2026-12-03T10:00:00.000Z',
        punchCodes: [31],
        punchTimes: [37000],
        ...(autoCreated ? { readoutReceiptId: readoutId } : {}),
      }),
      receiptRef.set({
        receiptId: readoutId,
        clientReadoutId: readoutId,
        competitionId,
        ownerUid: actorUid,
        siNumber,
        cardSeries: 'SI-Card 10',
        stationCode: 8,
        checkTimeSec: -1,
        startTimeSec: 36000,
        finishTimeSec: 40000,
        punchCodes: [31],
        punchTimes: [37000],
        rawHex: '010203',
        status: 'PROCESSED',
        competitorId,
        currentCompetitorId: competitorId,
        createdAt: now,
      }),
      publicResultRef.set({
        competitionId,
        competitorId,
        bib: 1,
        fullName: 'Readout Runner',
        club: 'Readout Club',
        classId: 'cls_open',
        status: 'MP',
        allocatedStartSec: -1,
        startTimeSec: 36000,
        finishTimeSec: 40000,
        runningTimeSec: 4000,
        radioSplits: [],
      }),
      ...(autoCreated
        ? [
            assignmentRef.set({
              competitionId,
              siNumber,
              cardSeries: 'SI-Card 10',
              competitorId,
              competitorDocumentId: competitorId,
              state: 'ACTIVE',
              assignmentVersion: 1,
              source: 'READOUT',
              ownerUid: actorUid,
              schemaVersion: 1,
              createdAt: now,
              updatedAt: now,
            }),
          ]
        : []),
    ]);

    return {
      actorUid,
      competitionId,
      competitorId,
      readoutId,
      competitionRef,
      competitorRef,
      receiptRef,
      publicResultRef,
      assignmentRef,
    };
  }

  it('resets an existing competitor result and preserves the immutable receipt', async () => {
    const seeded = await seedReadout();
    const operationId = `readout-delete-${randomUUID().replace(/-/g, '')}`;

    const result = await deleteReadoutResult(
      firestore,
      { uid: seeded.actorUid },
      seeded.competitionId,
      seeded.readoutId,
      { operationId }
    );

    expect(result).toMatchObject({
      status: 'DELETED',
      competitorId: seeded.competitorId,
      competitorRemoved: false,
    });
    expect((await seeded.competitorRef.get()).data()).toMatchObject({
      status: 'REGISTERED',
      checkTimeSec: -1,
      startTimeSec: -1,
      finishTimeSec: -1,
      runningTimeSec: -1,
      punchCodes: [],
      punchTimes: [],
    });
    expect((await seeded.publicResultRef.get()).data()?.status).toBe('REGISTERED');
    expect((await seeded.receiptRef.get()).data()?.status).toBe('PROCESSED');
    expect(
      (
        await seeded.competitionRef
          .collection('readoutDeletions')
          .doc(seeded.readoutId)
          .get()
      ).data()
    ).toMatchObject({
      operationId,
      readoutId: seeded.readoutId,
      competitorId: seeded.competitorId,
      competitorRemoved: false,
      reason: 'UNINTENDED_MP_READOUT',
      actorUid: seeded.actorUid,
    });
    expect((await seeded.competitionRef.get()).data()).toMatchObject({
      competitorCount: 1,
      finishedCount: 0,
    });

    const replay = await deleteReadoutResult(
      firestore,
      { uid: seeded.actorUid },
      seeded.competitionId,
      seeded.readoutId,
      { operationId }
    );
    expect(replay.status).toBe('REPLAYED');
  });

  it('removes a competitor created solely by the readout and retires its assignment', async () => {
    const seeded = await seedReadout(true);

    const result = await deleteReadoutResult(
      firestore,
      { uid: seeded.actorUid },
      seeded.competitionId,
      seeded.readoutId,
      { operationId: `readout-delete-${randomUUID().replace(/-/g, '')}` }
    );

    expect(result.competitorRemoved).toBe(true);
    expect((await seeded.competitorRef.get()).exists).toBe(false);
    expect((await seeded.publicResultRef.get()).exists).toBe(false);
    expect((await seeded.assignmentRef.get()).data()).toMatchObject({
      state: 'RETIRED',
      competitorId: null,
      competitorDocumentId: null,
      previousCompetitorId: seeded.competitorId,
      retirementReason: 'readout_result_removed',
    });
    expect((await seeded.competitionRef.get()).data()).toMatchObject({
      competitorCount: 0,
      finishedCount: 0,
    });
    expect((await seeded.receiptRef.get()).exists).toBe(true);
  });

  it('refuses to remove an OK result', async () => {
    const seeded = await seedReadout();
    await seeded.competitorRef.update({ status: 'OK' });

    await expect(
      deleteReadoutResult(
        firestore,
        { uid: seeded.actorUid },
        seeded.competitionId,
        seeded.readoutId,
        { operationId: `readout-delete-${randomUUID().replace(/-/g, '')}` }
      )
    ).rejects.toBeInstanceOf(ReadoutDeletionError);
  });

  it('refuses to change a competitor with multiple processed receipts', async () => {
    const seeded = await seedReadout();
    await seeded.competitionRef.collection('readoutReceipts').doc('ro_other').set({
      receiptId: 'ro_other',
      clientReadoutId: 'ro_other',
      competitionId: seeded.competitionId,
      status: 'PROCESSED',
      competitorId: seeded.competitorId,
      currentCompetitorId: seeded.competitorId,
    });

    await expect(
      deleteReadoutResult(
        firestore,
        { uid: seeded.actorUid },
        seeded.competitionId,
        seeded.readoutId,
        { operationId: `readout-delete-${randomUUID().replace(/-/g, '')}` }
      )
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Multiple readouts are associated with this competitor; no result was changed.',
    });

    expect((await seeded.competitorRef.get()).data()?.status).toBe('MP');
    expect(
      (await seeded.competitionRef.collection('readoutDeletions').get()).empty
    ).toBe(true);
  });
});
