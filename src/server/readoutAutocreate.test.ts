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
  createReadoutCompetitorFromRunnerDb,
  type ReadoutAutoCreateInput,
} from './readoutAutocreate';

const emulatorDescribe = process.env.FIRESTORE_EMULATOR_HOST ? describe : describe.skip;

emulatorDescribe('createReadoutCompetitorFromRunnerDb', () => {
  const projectId = 'demo-passersi-readout-autocreate-tests';
  const app = initializeApp({ projectId }, `readout-autocreate-${randomUUID()}`);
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

  async function seedReadout(input?: {
    expectedName?: string;
    assignmentOwnerUid?: string;
  }) {
    const suffix = randomUUID().replace(/-/g, '');
    const competitionId = `evt_${suffix}`;
    const competitorId = `cmp_${suffix}`;
    const receiptId = `ro_${suffix}`;
    const actorUid = `usr_${suffix}`;
    const siNumber = 85000000 + Math.floor(Math.random() * 1000000);
    const competitionRef = firestore.collection('competitions').doc(competitionId);
    const competitorRef = competitionRef.collection('competitors').doc(competitorId);
    const assignmentRef = competitionRef
      .collection('siCardAssignments')
      .doc(String(siNumber));
    const receiptRef = competitionRef.collection('readoutReceipts').doc(receiptId);
    const runnerRef = firestore.collection('runnerDb').doc(String(siNumber));
    const officialRef = firestore.collection('roleAssignments').doc(actorUid);

    await Promise.all([
      officialRef.set({ uid: actorUid, role: 'READOUT' }),
      competitionRef.set({
        competitionId,
        ownerUid: `usr_owner_${suffix}`,
        status: 'LIVE',
        competitorCount: 0,
        finishedCount: 0,
      }),
      runnerRef.set({
        runnerId: String(siNumber),
        siNumber,
        fullName: 'Readout Runner',
        club: 'Readout Club',
        cardSeries: 'SI-Card 10',
      }),
    ]);

    if (input?.assignmentOwnerUid) {
      await assignmentRef.set({
        competitionId,
        siNumber,
        cardSeries: 'SI-Card 10',
        competitorId: `cmp_other_${suffix}`,
        competitorDocumentId: `cmp_other_${suffix}`,
        state: 'ACTIVE',
        assignmentVersion: 1,
        source: 'DIRECT_ENTRY',
        ownerUid: input.assignmentOwnerUid,
        schemaVersion: 1,
      });
    }

    const request: ReadoutAutoCreateInput = {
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
      expectedRunnerDb: {
        fullName: input?.expectedName ?? 'Readout Runner',
        club: 'Readout Club',
        cardSeries: 'SI-Card 10',
      },
      competitor: {
        classId: 'cls_open',
        status: 'OK',
        checkTimeSec: -1,
        startTimeSec: 36000,
        finishTimeSec: 40000,
        runningTimeSec: 4000,
        readoutAtIso: new Date().toISOString(),
      },
    };

    return {
      competitionId,
      competitorId,
      receiptId,
      actorUid,
      siNumber,
      request,
      competitionRef,
      competitorRef,
      assignmentRef,
      receiptRef,
      runnerRef,
      officialRef,
      async cleanup() {
        await firestore.recursiveDelete(competitionRef);
        await Promise.all([runnerRef.delete(), officialRef.delete()]);
      },
    };
  }

  it('creates competitor, assignment, counter, and receipt atomically and replays idempotently', async () => {
    const fixture = await seedReadout();
    try {
      const result = await createReadoutCompetitorFromRunnerDb(
        firestore,
        { uid: fixture.actorUid },
        fixture.competitionId,
        fixture.receiptId,
        fixture.request
      );
      expect(result).toMatchObject({
        status: 'PROCESSED',
        competitorId: fixture.competitorId,
        bib: 401,
        replayed: false,
      });

      const [competition, competitor, assignment, receipt] = await Promise.all([
        fixture.competitionRef.get(),
        fixture.competitorRef.get(),
        fixture.assignmentRef.get(),
        fixture.receiptRef.get(),
      ]);
      expect(competition.data()).toMatchObject({
        competitorCount: 1,
        finishedCount: 1,
      });
      expect(competitor.data()).toMatchObject({
        competitorId: fixture.competitorId,
        ownerUid: fixture.actorUid,
        fullName: 'Readout Runner',
        siNumber: fixture.siNumber,
        readoutReceiptId: fixture.receiptId,
      });
      expect(assignment.data()).toMatchObject({
        competitorId: fixture.competitorId,
        competitorDocumentId: fixture.competitorId,
        ownerUid: fixture.actorUid,
        state: 'ACTIVE',
        source: 'READOUT',
      });
      expect(receipt.data()).toMatchObject({
        receiptId: fixture.receiptId,
        ownerUid: fixture.actorUid,
        status: 'PROCESSED',
        competitorId: fixture.competitorId,
        punchCodes: fixture.request.punchCodes,
        punchTimes: fixture.request.punchTimes,
      });
      expect(
        (await fixture.competitionRef.collection('logicalReadoutKeys').get()).size
      ).toBe(0);

      const replay = await createReadoutCompetitorFromRunnerDb(
        firestore,
        { uid: fixture.actorUid },
        fixture.competitionId,
        fixture.receiptId,
        fixture.request
      );
      expect(replay).toMatchObject({
        status: 'PROCESSED',
        competitorId: fixture.competitorId,
        bib: result.bib,
        replayed: true,
      });
      const differentOperationId = `ro_${randomUUID().replace(/-/g, '')}`;
      const logicalReplay = await createReadoutCompetitorFromRunnerDb(
        firestore,
        { uid: fixture.actorUid },
        fixture.competitionId,
        differentOperationId,
        fixture.request
      );
      expect(logicalReplay).toMatchObject({
        status: 'PROCESSED',
        competitorId: fixture.competitorId,
        bib: result.bib,
        replayed: true,
      });
      const readerBtLogicalReplay = await createReadoutCompetitorFromRunnerDb(
        firestore,
        { uid: fixture.actorUid },
        fixture.competitionId,
        `ro_${randomUUID().replace(/-/g, '')}`,
        {
          ...fixture.request,
          rawHex: 'reader-bt-raw-payload',
        }
      );
      expect(readerBtLogicalReplay).toMatchObject({
        status: 'PROCESSED',
        competitorId: fixture.competitorId,
        bib: result.bib,
        replayed: true,
      });
      await expect(
        firestore.collection('competitions')
          .doc(fixture.competitionId)
          .collection('readoutReceipts')
          .doc(differentOperationId)
          .get()
      ).resolves.toMatchObject({ exists: false });
      await expect(
        createReadoutCompetitorFromRunnerDb(
          firestore,
          { uid: fixture.actorUid },
          fixture.competitionId,
          fixture.receiptId,
          { ...fixture.request, rawHex: 'different-readout' }
        )
      ).rejects.toThrow('already used for another readout');
    } finally {
      await fixture.cleanup();
    }
  });

  it('allows a new autocreate after a matching historical receipt was discarded', async () => {
    const fixture = await seedReadout();
    const discardedReceiptId = `ro_discarded_${randomUUID().replace(/-/g, '')}`;
    try {
      await fixture.competitionRef
        .collection('readoutReceipts')
        .doc(discardedReceiptId)
        .set({
          receiptId: discardedReceiptId,
          clientReadoutId: discardedReceiptId,
          competitionId: fixture.competitionId,
          ownerUid: fixture.actorUid,
          siNumber: fixture.request.siNumber,
          cardSeries: fixture.request.cardSeries,
          checkTimeSec: fixture.request.checkTimeSec,
          startTimeSec: fixture.request.startTimeSec,
          finishTimeSec: fixture.request.finishTimeSec,
          punchCodes: fixture.request.punchCodes,
          punchTimes: fixture.request.punchTimes,
          status: 'DISCARDED',
          competitorId: '',
          currentCompetitorId: '',
          discardReason: 'UNINTENDED_UNKNOWN_READOUT',
          discardedBy: fixture.actorUid,
          discardedAt: new Date(),
        });

      const result = await createReadoutCompetitorFromRunnerDb(
        firestore,
        { uid: fixture.actorUid },
        fixture.competitionId,
        fixture.receiptId,
        fixture.request
      );

      expect(result).toMatchObject({
        status: 'PROCESSED',
        competitorId: fixture.competitorId,
        replayed: false,
      });
      expect((await fixture.receiptRef.get()).data()?.status).toBe('PROCESSED');
      expect((await fixture.competitorRef.get()).exists).toBe(true);
    } finally {
      await fixture.cleanup();
    }
  });

  it('handles concurrent logical autocreate attempts without creating a duplicate competitor', async () => {
    vi.stubEnv('ENABLE_ATOMIC_LOGICAL_READOUT_KEYS', 'true');
    const fixture = await seedReadout();
    const secondReceiptId = `ro_${randomUUID().replace(/-/g, '')}`;
    try {
      const results = await Promise.all([
        createReadoutCompetitorFromRunnerDb(
          firestore,
          { uid: fixture.actorUid },
          fixture.competitionId,
          fixture.receiptId,
          fixture.request
        ),
        createReadoutCompetitorFromRunnerDb(
          firestore,
          { uid: fixture.actorUid },
          fixture.competitionId,
          secondReceiptId,
          fixture.request
        ),
      ]);

      expect(results.map((result) => result.status)).toEqual([
        'PROCESSED',
        'PROCESSED',
      ]);
      expect(results.filter((result) => result.replayed)).toHaveLength(1);
      expect(results.filter((result) => !result.replayed)).toHaveLength(1);
      expect((await fixture.competitorRef.get()).exists).toBe(true);
      expect((await fixture.competitionRef.get()).data()?.competitorCount).toBe(1);
      expect(
        (await fixture.competitionRef.collection('readoutReceipts').get()).size
      ).toBe(1);
      expect(
        (await fixture.competitionRef.collection('logicalReadoutKeys').get()).size
      ).toBe(1);
    } finally {
      await fixture.cleanup();
    }
  }, 20000);

  it('reserves an owned key and retains the raw payload digest when enabled', async () => {
    vi.stubEnv('ENABLE_ATOMIC_LOGICAL_READOUT_KEYS', 'true');
    const fixture = await seedReadout();
    const request = {
      ...fixture.request,
      rawPayloadDigest: await createRawPayloadDigest(fixture.request.rawHex),
    };
    try {
      const result = await createReadoutCompetitorFromRunnerDb(
        firestore,
        { uid: fixture.actorUid },
        fixture.competitionId,
        fixture.receiptId,
        request
      );
      const replay = await createReadoutCompetitorFromRunnerDb(
        firestore,
        { uid: fixture.actorUid },
        fixture.competitionId,
        fixture.receiptId,
        request
      );

      expect(result.status).toBe('PROCESSED');
      expect(replay.replayed).toBe(true);
      expect(
        (await fixture.competitionRef.collection('logicalReadoutKeys').get()).size
      ).toBe(1);
      expect((await fixture.receiptRef.get()).data()).toMatchObject({
        rawPayloadDigest: request.rawPayloadDigest,
        rawHex: request.rawHex,
      });
    } finally {
      await fixture.cleanup();
    }
  });

  it('records an UNKNOWN receipt without creating documents when RunnerDb identity changed', async () => {
    const fixture = await seedReadout({ expectedName: 'Stale Runner Name' });
    try {
      const result = await createReadoutCompetitorFromRunnerDb(
        firestore,
        { uid: fixture.actorUid },
        fixture.competitionId,
        fixture.receiptId,
        fixture.request
      );

      expect(result).toMatchObject({
        status: 'UNKNOWN',
        competitorId: null,
        bib: null,
        replayed: false,
      });

      expect((await fixture.receiptRef.get()).data()).toMatchObject({
        status: 'UNKNOWN',
        ownerUid: fixture.actorUid,
        competitorId: '',
      });
      expect((await fixture.competitorRef.get()).exists).toBe(false);
      expect((await fixture.assignmentRef.get()).exists).toBe(false);
      expect((await fixture.competitionRef.get()).data()?.competitorCount).toBe(0);
    } finally {
      await fixture.cleanup();
    }
  });

  it('records an UNKNOWN receipt when the SI assignment is already owned elsewhere', async () => {
    const fixture = await seedReadout({ assignmentOwnerUid: 'usr_other_owner' });
    try {
      const result = await createReadoutCompetitorFromRunnerDb(
        firestore,
        { uid: fixture.actorUid },
        fixture.competitionId,
        fixture.receiptId,
        fixture.request
      );

      expect(result.status).toBe('UNKNOWN');
      expect((await fixture.receiptRef.get()).data()?.status).toBe('UNKNOWN');
      expect((await fixture.competitorRef.get()).exists).toBe(false);
      expect((await fixture.assignmentRef.get()).data()?.ownerUid).toBe(
        'usr_other_owner'
      );
      expect((await fixture.competitionRef.get()).data()?.competitorCount).toBe(0);
    } finally {
      await fixture.cleanup();
    }
  });

  it('scopes enabled unowned UNKNOWN receipts to the actor', async () => {
    vi.stubEnv('ENABLE_ATOMIC_LOGICAL_READOUT_KEYS', 'true');
    const fixture = await seedReadout({ expectedName: 'Stale Runner Name' });
    try {
      const result = await createReadoutCompetitorFromRunnerDb(
        firestore,
        { uid: fixture.actorUid },
        fixture.competitionId,
        fixture.receiptId,
        fixture.request
      );

      expect(result.status).toBe('UNKNOWN');
      expect(
        (await fixture.competitionRef.collection('logicalReadoutKeys').get())
          .docs[0]?.data()
      ).toMatchObject({
        actorUid: fixture.actorUid,
        competitorId: '',
        currentCompetitorId: '',
      });
      expect((await fixture.receiptRef.get()).data()?.currentCompetitorId).toBe('');
      expect((await fixture.competitorRef.get()).exists).toBe(false);
    } finally {
      await fixture.cleanup();
    }
  });

  it('does not create competitor or result documents when reservation conflicts', async () => {
    vi.stubEnv('ENABLE_ATOMIC_LOGICAL_READOUT_KEYS', 'true');
    const fixture = await seedReadout();
    const keyInput: LogicalReadoutKeyInput = {
      competitionId: fixture.competitionId,
      competitorId: fixture.competitorId,
      currentCompetitorId: fixture.competitorId,
      actorUid: fixture.actorUid,
      siNumber: fixture.siNumber,
      cardSeries: fixture.request.cardSeries,
      checkTimeSec: fixture.request.checkTimeSec,
      startTimeSec: fixture.request.startTimeSec,
      finishTimeSec: fixture.request.finishTimeSec,
      punchCodes: fixture.request.punchCodes,
      punchTimes: fixture.request.punchTimes,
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

      await expect(
        createReadoutCompetitorFromRunnerDb(
          firestore,
          { uid: fixture.actorUid },
          fixture.competitionId,
          fixture.receiptId,
          fixture.request
        )
      ).rejects.toMatchObject({ statusCode: 409 });

      expect((await fixture.competitorRef.get()).exists).toBe(false);
      expect((await fixture.assignmentRef.get()).exists).toBe(false);
      expect((await fixture.receiptRef.get()).exists).toBe(false);
      expect(
        (
          await fixture.competitionRef
            .collection('publicResults')
            .doc(fixture.competitorId)
            .get()
        ).exists
      ).toBe(false);
      expect((await fixture.competitionRef.get()).data()?.competitorCount).toBe(0);
    } finally {
      await fixture.cleanup();
    }
  });
});
