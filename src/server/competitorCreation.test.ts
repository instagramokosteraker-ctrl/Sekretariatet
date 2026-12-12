import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  createLogicalReadoutKeyHash,
  LOGICAL_READOUT_KEY_SCHEMA_VERSION,
  type LogicalReadoutKeyInput,
} from '../utils/logicalReadoutKey';
import {
  createCompetitorWithAssignment,
  type TrustedCompetitorCreateInput,
} from './competitorCreation';

const emulatorDescribe = process.env.FIRESTORE_EMULATOR_HOST ? describe : describe.skip;

const createInput: TrustedCompetitorCreateInput = {
  bib: 401,
  fullName: 'Test Runner',
  club: 'Test Club',
  classId: 'cls_open',
  siNumber: 8500190,
  cardSeries: 'SI-Card 10',
  isRentalCard: false,
  rentalReturned: false,
  status: 'REGISTERED',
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

emulatorDescribe('createCompetitorWithAssignment', () => {
  const projectId = 'demo-passersi-competitor-create-tests';
  const app = initializeApp({ projectId }, `competitor-create-${randomUUID()}`);
  const firestore = getFirestore(app);

  beforeAll(async () => {
    const host = process.env.FIRESTORE_EMULATOR_HOST;
    if (!host) throw new Error('FIRESTORE_EMULATOR_HOST is required for this test.');
    const [hostname, port] = host.split(':');
    firestore.settings({ host: `${hostname}:${port}`, ssl: false });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await deleteApp(app);
  });

  it('creates the competitor, assignment, counters, and learned RunnerDb entry atomically', async () => {
    const suffix = randomUUID().replace(/-/g, '');
    const competitionId = `evt_${suffix}`;
    const competitorId = `cmp_${suffix}`;
    const ownerUid = `usr_${suffix}`;
    const competitionRef = firestore.collection('competitions').doc(competitionId);
    const adminRef = firestore.collection('admins').doc(ownerUid);

    await adminRef.set({ uid: ownerUid, role: 'RACE_ADMIN' });
    await competitionRef.set({
      competitionId,
      ownerUid,
      status: 'LIVE',
      competitorCount: 0,
      finishedCount: 0,
    });

    try {
      const result = await createCompetitorWithAssignment(
        firestore,
        { uid: ownerUid },
        competitionId,
        competitorId,
        createInput,
        {
          fullName: createInput.fullName,
          club: createInput.club,
          cardSeries: createInput.cardSeries,
          defaultClassName: 'Open',
        }
      );
      const [competitionAfter, competitorAfter, assignmentAfter, runnerAfter] =
        await Promise.all([
          competitionRef.get(),
          competitionRef.collection('competitors').doc(competitorId).get(),
          competitionRef
            .collection('siCardAssignments')
            .doc(String(createInput.siNumber))
            .get(),
          firestore.collection('runnerDb').doc(String(createInput.siNumber)).get(),
        ]);

      expect(competitorAfter.data()).toMatchObject({
        competitorId,
        competitionId,
        ownerUid,
        siNumber: createInput.siNumber,
        cardSeries: createInput.cardSeries,
      });
      expect(assignmentAfter.data()).toMatchObject({
        competitorId,
        competitorDocumentId: competitorId,
        ownerUid,
        state: 'ACTIVE',
      });
      expect(competitionAfter.data()).toMatchObject({
        competitorCount: 1,
        finishedCount: 0,
      });
      expect(runnerAfter.data()).toMatchObject({
        runnerId: String(createInput.siNumber),
        ownerUid,
        fullName: createInput.fullName,
      });
      expect(result.runnerDbEntry).toMatchObject({
        id: String(createInput.siNumber),
        siNumber: createInput.siNumber,
        fullName: createInput.fullName,
      });
    } finally {
      await firestore.recursiveDelete(competitionRef);
      await firestore.collection('runnerDb').doc(String(createInput.siNumber)).delete();
      await adminRef.delete();
    }
  });

  it('promotes a matched unknown-card receipt atomically with direct entry', async () => {
    vi.stubEnv('ENABLE_ATOMIC_LOGICAL_READOUT_KEYS', 'false');
    const suffix = randomUUID().replace(/-/g, '');
    const competitionId = `evt_${suffix}`;
    const competitorId = `cmp_${suffix}`;
    const readoutId = `ro_${suffix}`;
    const ownerUid = `usr_${suffix}`;
    const competitionRef = firestore.collection('competitions').doc(competitionId);
    const receiptRef = competitionRef.collection('readoutReceipts').doc(readoutId);
    const adminRef = firestore.collection('admins').doc(ownerUid);
    const directEntry = {
      ...createInput,
      status: 'OK',
      checkTimeSec: -1,
      startTimeSec: 36000,
      finishTimeSec: 40000,
      runningTimeSec: 4000,
      punchCodes: [31],
      punchTimes: [37000],
    } satisfies TrustedCompetitorCreateInput;
    const readoutReceiptPromotion = {
      clientReadoutId: readoutId,
      stationCode: 8,
      checkTimeSec: -1,
      startTimeSec: 36000,
      finishTimeSec: 40000,
      punchCodes: [31],
      punchTimes: [37000],
      rawHex: '010203',
    };

    await adminRef.set({ uid: ownerUid, role: 'RACE_ADMIN' });
    await competitionRef.set({
      competitionId,
      ownerUid,
      status: 'LIVE',
      competitorCount: 0,
      finishedCount: 0,
    });
    await receiptRef.set({
      receiptId: readoutId,
      clientReadoutId: readoutId,
      competitionId,
      ownerUid,
      siNumber: directEntry.siNumber,
      cardSeries: directEntry.cardSeries,
      stationCode: readoutReceiptPromotion.stationCode,
      checkTimeSec: readoutReceiptPromotion.checkTimeSec,
      startTimeSec: readoutReceiptPromotion.startTimeSec,
      finishTimeSec: readoutReceiptPromotion.finishTimeSec,
      punchCodes: readoutReceiptPromotion.punchCodes,
      punchTimes: readoutReceiptPromotion.punchTimes,
      rawHex: readoutReceiptPromotion.rawHex,
      status: 'UNKNOWN',
      competitorId: '',
    });

    try {
      const result = await createCompetitorWithAssignment(
        firestore,
        { uid: ownerUid },
        competitionId,
        competitorId,
        directEntry,
        null,
        null,
        false,
        readoutReceiptPromotion
      );
      const promotedReceipt = (await receiptRef.get()).data();

      expect(result.readoutReceiptId).toBe(readoutId);
      expect(promotedReceipt).toMatchObject({
        status: 'PROCESSED',
        competitorId,
        currentCompetitorId: competitorId,
      });
      expect(result.logicalKeyStatus).toBeUndefined();
      expect(
        (await competitionRef.collection('logicalReadoutKeys').get()).size
      ).toBe(0);
    } finally {
      await firestore.recursiveDelete(competitionRef);
      await adminRef.delete();
    }
  });

  it('moves an actor-scoped unknown alias during enabled Direct Entry promotion and replays safely', async () => {
    vi.stubEnv('ENABLE_ATOMIC_LOGICAL_READOUT_KEYS', 'true');
    const suffix = randomUUID().replace(/-/g, '');
    const competitionId = `evt_${suffix}`;
    const competitorId = `cmp_${suffix}`;
    const readoutId = `ro_${suffix}`;
    const ownerUid = `usr_${suffix}`;
    const competitionRef = firestore.collection('competitions').doc(competitionId);
    const receiptRef = competitionRef.collection('readoutReceipts').doc(readoutId);
    const adminRef = firestore.collection('admins').doc(ownerUid);
    const logicalInput = {
      competitionId,
      competitorId: '',
      currentCompetitorId: '',
      actorUid: ownerUid,
      siNumber: createInput.siNumber,
      cardSeries: createInput.cardSeries,
      checkTimeSec: -1,
      startTimeSec: 36000,
      finishTimeSec: 40000,
      punchCodes: [31],
      punchTimes: [37000],
    } satisfies LogicalReadoutKeyInput;
    const directEntry = {
      ...createInput,
      status: 'OK',
      checkTimeSec: -1,
      startTimeSec: 36000,
      finishTimeSec: 40000,
      runningTimeSec: 4000,
      punchCodes: [31],
      punchTimes: [37000],
    } satisfies TrustedCompetitorCreateInput;
    const promotion = {
      clientReadoutId: readoutId,
      stationCode: 8,
      checkTimeSec: -1,
      startTimeSec: 36000,
      finishTimeSec: 40000,
      punchCodes: [31],
      punchTimes: [37000],
      rawHex: '010203',
    };

    await adminRef.set({ uid: ownerUid, role: 'RACE_ADMIN' });
    await competitionRef.set({
      competitionId,
      ownerUid,
      status: 'LIVE',
      competitorCount: 0,
      finishedCount: 0,
    });
    await receiptRef.set({
      receiptId: readoutId,
      clientReadoutId: readoutId,
      competitionId,
      ownerUid,
      siNumber: directEntry.siNumber,
      cardSeries: directEntry.cardSeries,
      stationCode: promotion.stationCode,
      checkTimeSec: promotion.checkTimeSec,
      startTimeSec: promotion.startTimeSec,
      finishTimeSec: promotion.finishTimeSec,
      punchCodes: promotion.punchCodes,
      punchTimes: promotion.punchTimes,
      rawHex: promotion.rawHex,
      status: 'UNKNOWN',
      competitorId: '',
      currentCompetitorId: '',
    });
    const oldKeyHash = await createLogicalReadoutKeyHash(logicalInput);
    const oldKeyRef = competitionRef.collection('logicalReadoutKeys').doc(oldKeyHash);
    await oldKeyRef.set({
      keyHash: oldKeyHash,
      clientReadoutId: readoutId,
      competitorId: '',
      currentCompetitorId: '',
      siNumber: directEntry.siNumber,
      actorUid: ownerUid,
      createdAt: new Date(),
      schemaVersion: LOGICAL_READOUT_KEY_SCHEMA_VERSION,
    });

    try {
      const create = () =>
        createCompetitorWithAssignment(
          firestore,
          { uid: ownerUid },
          competitionId,
          competitorId,
          directEntry,
          null,
          null,
          false,
          promotion
        );
      const [result, replay] = await Promise.all([create(), create()]);
      const retry = await create();
      const newKeyInput: LogicalReadoutKeyInput = {
        ...logicalInput,
        competitorId,
        currentCompetitorId: competitorId,
        actorUid: undefined,
      };
      const newKeyHash = await createLogicalReadoutKeyHash(newKeyInput);
      const [oldKeyAfter, newKeyAfter, receiptAfter, competitionAfter] =
        await Promise.all([
          oldKeyRef.get(),
          competitionRef.collection('logicalReadoutKeys').doc(newKeyHash).get(),
          receiptRef.get(),
          competitionRef.get(),
        ]);

      expect([result, replay].some((item) => item.logicalKeyStatus === 'MOVED'))
        .toBe(true);
      expect(replay.readoutReceiptId).toBe(readoutId);
      expect(retry.readoutReceiptId).toBe(readoutId);
      expect(oldKeyAfter.exists).toBe(false);
      expect(newKeyAfter.data()).toMatchObject({
        keyHash: newKeyHash,
        clientReadoutId: readoutId,
        competitorId,
        currentCompetitorId: competitorId,
        siNumber: directEntry.siNumber,
      });
      expect(receiptAfter.data()).toMatchObject({
        status: 'PROCESSED',
        competitorId,
        currentCompetitorId: competitorId,
        rawHex: promotion.rawHex,
      });
      expect(competitionAfter.data()).toMatchObject({
        competitorCount: 1,
        finishedCount: 1,
      });
      expect(
        (await competitionRef.collection('logicalReadoutKeys').get()).size
      ).toBe(1);
    } finally {
      await firestore.recursiveDelete(competitionRef);
      await adminRef.delete();
    }
  });

  it('promotes an enabled legacy UNKNOWN receipt without inventing a key alias', async () => {
    vi.stubEnv('ENABLE_ATOMIC_LOGICAL_READOUT_KEYS', 'true');
    const suffix = randomUUID().replace(/-/g, '');
    const competitionId = `evt_${suffix}`;
    const competitorId = `cmp_${suffix}`;
    const readoutId = `ro_${suffix}`;
    const ownerUid = `usr_${suffix}`;
    const competitionRef = firestore.collection('competitions').doc(competitionId);
    const receiptRef = competitionRef.collection('readoutReceipts').doc(readoutId);
    const adminRef = firestore.collection('admins').doc(ownerUid);
    const directEntry = {
      ...createInput,
      status: 'OK',
      checkTimeSec: -1,
      startTimeSec: 36000,
      finishTimeSec: 40000,
      runningTimeSec: 4000,
      punchCodes: [31],
      punchTimes: [37000],
    } satisfies TrustedCompetitorCreateInput;
    const promotion = {
      clientReadoutId: readoutId,
      stationCode: 8,
      checkTimeSec: -1,
      startTimeSec: 36000,
      finishTimeSec: 40000,
      punchCodes: [31],
      punchTimes: [37000],
      rawHex: '010203',
    };

    await adminRef.set({ uid: ownerUid, role: 'RACE_ADMIN' });
    await competitionRef.set({
      competitionId,
      ownerUid,
      status: 'LIVE',
      competitorCount: 0,
      finishedCount: 0,
    });
    await receiptRef.set({
      receiptId: readoutId,
      clientReadoutId: readoutId,
      competitionId,
      ownerUid,
      siNumber: directEntry.siNumber,
      cardSeries: directEntry.cardSeries,
      stationCode: promotion.stationCode,
      checkTimeSec: promotion.checkTimeSec,
      startTimeSec: promotion.startTimeSec,
      finishTimeSec: promotion.finishTimeSec,
      punchCodes: promotion.punchCodes,
      punchTimes: promotion.punchTimes,
      rawHex: promotion.rawHex,
      status: 'UNKNOWN',
      competitorId: '',
    });

    try {
      const result = await createCompetitorWithAssignment(
        firestore,
        { uid: ownerUid },
        competitionId,
        competitorId,
        directEntry,
        null,
        null,
        false,
        promotion
      );

      expect(result.logicalKeyStatus).toBe('LEGACY_NO_KEY');
      expect((await receiptRef.get()).data()).toMatchObject({
        status: 'PROCESSED',
        competitorId,
        currentCompetitorId: competitorId,
      });
      expect((await competitionRef.collection('logicalReadoutKeys').get()).size)
        .toBe(0);
    } finally {
      await firestore.recursiveDelete(competitionRef);
      await adminRef.delete();
    }
  });

  it('does not promote a receipt when the target logical alias is occupied', async () => {
    vi.stubEnv('ENABLE_ATOMIC_LOGICAL_READOUT_KEYS', 'true');
    const suffix = randomUUID().replace(/-/g, '');
    const competitionId = `evt_${suffix}`;
    const competitorId = `cmp_${suffix}`;
    const readoutId = `ro_${suffix}`;
    const otherReadoutId = `ro_other_${suffix}`;
    const ownerUid = `usr_${suffix}`;
    const competitionRef = firestore.collection('competitions').doc(competitionId);
    const receiptRef = competitionRef.collection('readoutReceipts').doc(readoutId);
    const adminRef = firestore.collection('admins').doc(ownerUid);
    const directEntry = {
      ...createInput,
      status: 'OK',
      checkTimeSec: -1,
      startTimeSec: 36000,
      finishTimeSec: 40000,
      runningTimeSec: 4000,
      punchCodes: [31],
      punchTimes: [37000],
    } satisfies TrustedCompetitorCreateInput;
    const promotion = {
      clientReadoutId: readoutId,
      stationCode: 8,
      checkTimeSec: -1,
      startTimeSec: 36000,
      finishTimeSec: 40000,
      punchCodes: [31],
      punchTimes: [37000],
      rawHex: '010203',
    };
    const targetKeyInput: LogicalReadoutKeyInput = {
      competitionId,
      competitorId,
      currentCompetitorId: competitorId,
      siNumber: directEntry.siNumber,
      cardSeries: directEntry.cardSeries,
      checkTimeSec: promotion.checkTimeSec,
      startTimeSec: promotion.startTimeSec,
      finishTimeSec: promotion.finishTimeSec,
      punchCodes: promotion.punchCodes,
      punchTimes: promotion.punchTimes,
    };
    const targetKeyHash = await createLogicalReadoutKeyHash(targetKeyInput);

    await adminRef.set({ uid: ownerUid, role: 'RACE_ADMIN' });
    await competitionRef.set({
      competitionId,
      ownerUid,
      status: 'LIVE',
      competitorCount: 0,
      finishedCount: 0,
    });
    await receiptRef.set({
      receiptId: readoutId,
      clientReadoutId: readoutId,
      competitionId,
      ownerUid,
      siNumber: directEntry.siNumber,
      cardSeries: directEntry.cardSeries,
      stationCode: promotion.stationCode,
      checkTimeSec: promotion.checkTimeSec,
      startTimeSec: promotion.startTimeSec,
      finishTimeSec: promotion.finishTimeSec,
      punchCodes: promotion.punchCodes,
      punchTimes: promotion.punchTimes,
      rawHex: promotion.rawHex,
      status: 'UNKNOWN',
      competitorId: '',
    });
    await competitionRef.collection('logicalReadoutKeys').doc(targetKeyHash).set({
      keyHash: targetKeyHash,
      clientReadoutId: otherReadoutId,
      competitorId,
      currentCompetitorId: competitorId,
      siNumber: directEntry.siNumber,
      createdAt: new Date(),
      schemaVersion: LOGICAL_READOUT_KEY_SCHEMA_VERSION,
    });

    try {
      await expect(
        createCompetitorWithAssignment(
          firestore,
          { uid: ownerUid },
          competitionId,
          competitorId,
          directEntry,
          null,
          null,
          false,
          promotion
        )
      ).rejects.toMatchObject({ statusCode: 409 });

      expect((await receiptRef.get()).data()?.status).toBe('UNKNOWN');
      expect(
        (await competitionRef.collection('competitors').doc(competitorId).get())
          .exists
      ).toBe(false);
      expect((await competitionRef.get()).data()?.competitorCount).toBe(0);
      expect((await competitionRef.collection('logicalReadoutKeys').get()).size)
        .toBe(1);
    } finally {
      await firestore.recursiveDelete(competitionRef);
      await adminRef.delete();
    }
  });

  it('does not create a direct entry when its unknown-card receipt cannot be matched', async () => {
    const suffix = randomUUID().replace(/-/g, '');
    const competitionId = `evt_${suffix}`;
    const competitorId = `cmp_${suffix}`;
    const readoutId = `ro_${suffix}`;
    const ownerUid = `usr_${suffix}`;
    const competitionRef = firestore.collection('competitions').doc(competitionId);
    const receiptRef = competitionRef.collection('readoutReceipts').doc(readoutId);
    const adminRef = firestore.collection('admins').doc(ownerUid);
    const readoutReceiptPromotion = {
      clientReadoutId: readoutId,
      stationCode: 8,
      checkTimeSec: -1,
      startTimeSec: -1,
      finishTimeSec: -1,
      punchCodes: [],
      punchTimes: [],
      rawHex: 'mismatched-readout',
    };

    await adminRef.set({ uid: ownerUid, role: 'RACE_ADMIN' });
    await competitionRef.set({
      competitionId,
      ownerUid,
      status: 'LIVE',
      competitorCount: 0,
      finishedCount: 0,
    });
    await receiptRef.set({
      receiptId: readoutId,
      clientReadoutId: readoutId,
      competitionId,
      siNumber: createInput.siNumber,
      cardSeries: createInput.cardSeries,
      stationCode: 8,
      checkTimeSec: -1,
      startTimeSec: -1,
      finishTimeSec: -1,
      punchCodes: [],
      punchTimes: [],
      rawHex: '',
      status: 'UNKNOWN',
      competitorId: '',
    });

    try {
      await expect(
        createCompetitorWithAssignment(
          firestore,
          { uid: ownerUid },
          competitionId,
          competitorId,
          createInput,
          null,
          null,
          false,
          readoutReceiptPromotion
        )
      ).rejects.toMatchObject({ statusCode: 409 });

      expect((await receiptRef.get()).data()?.status).toBe('UNKNOWN');
      expect(
        (await competitionRef.collection('competitors').doc(competitorId).get()).exists
      ).toBe(false);
    } finally {
      await firestore.recursiveDelete(competitionRef);
      await adminRef.delete();
    }
  });

  it('moves a selected runner profile to the new SI number when it is not borrowed', async () => {
    const suffix = randomUUID().replace(/-/g, '');
    const competitionId = `evt_${suffix}`;
    const competitorId = `cmp_${suffix}`;
    const ownerUid = `usr_${suffix}`;
    const previousSiNumber = createInput.siNumber + 1;
    const competitionRef = firestore.collection('competitions').doc(competitionId);
    const adminRef = firestore.collection('admins').doc(ownerUid);
    const previousRunnerRef = firestore
      .collection('runnerDb')
      .doc(String(previousSiNumber));
    const nextRunnerRef = firestore
      .collection('runnerDb')
      .doc(String(createInput.siNumber));

    await adminRef.set({ uid: ownerUid, role: 'RACE_ADMIN' });
    await competitionRef.set({
      competitionId,
      ownerUid,
      status: 'LIVE',
      competitorCount: 0,
      finishedCount: 0,
    });
    await previousRunnerRef.set({
      runnerId: String(previousSiNumber),
      siNumber: previousSiNumber,
      fullName: createInput.fullName,
      club: createInput.club,
      cardSeries: createInput.cardSeries,
      birthYear: 2000,
      defaultClassName: 'Open',
      eventorPersonId: '',
      eventorOrgId: '',
      source: 'EVENTOR_API',
      ownerUid,
    });

    try {
      const result = await createCompetitorWithAssignment(
        firestore,
        { uid: ownerUid },
        competitionId,
        competitorId,
        createInput,
        {
          fullName: createInput.fullName,
          club: createInput.club,
          cardSeries: createInput.cardSeries,
          defaultClassName: 'Open',
        },
        String(previousSiNumber)
      );

      expect((await previousRunnerRef.get()).exists).toBe(false);
      expect((await nextRunnerRef.get()).data()).toMatchObject({
        runnerId: String(createInput.siNumber),
        siNumber: createInput.siNumber,
        fullName: createInput.fullName,
        birthYear: 2000,
        source: 'EVENTOR_API',
      });
      expect(result.runnerDbEntry).toMatchObject({
        id: String(createInput.siNumber),
        siNumber: createInput.siNumber,
        fullName: createInput.fullName,
      });
      expect(result.previousRunnerSiNumber).toBe(previousSiNumber);
    } finally {
      await firestore.recursiveDelete(competitionRef);
      await previousRunnerRef.delete();
      await nextRunnerRef.delete();
      await adminRef.delete();
    }
  });

  it('keeps the selected runner profile unchanged when the card is borrowed', async () => {
    const suffix = randomUUID().replace(/-/g, '');
    const competitionId = `evt_${suffix}`;
    const competitorId = `cmp_${suffix}`;
    const ownerUid = `usr_${suffix}`;
    const previousSiNumber = createInput.siNumber + 1;
    const competitionRef = firestore.collection('competitions').doc(competitionId);
    const adminRef = firestore.collection('admins').doc(ownerUid);
    const previousRunnerRef = firestore
      .collection('runnerDb')
      .doc(String(previousSiNumber));
    const nextRunnerRef = firestore
      .collection('runnerDb')
      .doc(String(createInput.siNumber));

    await adminRef.set({ uid: ownerUid, role: 'RACE_ADMIN' });
    await competitionRef.set({
      competitionId,
      ownerUid,
      status: 'LIVE',
      competitorCount: 0,
      finishedCount: 0,
    });
    await previousRunnerRef.set({
      runnerId: String(previousSiNumber),
      siNumber: previousSiNumber,
      fullName: createInput.fullName,
      club: createInput.club,
      cardSeries: createInput.cardSeries,
      defaultClassName: 'Open',
      source: 'EVENTOR_API',
      ownerUid,
    });

    try {
      const result = await createCompetitorWithAssignment(
        firestore,
        { uid: ownerUid },
        competitionId,
        competitorId,
        createInput,
        {
          fullName: createInput.fullName,
          club: createInput.club,
          cardSeries: createInput.cardSeries,
          defaultClassName: 'Open',
        },
        String(previousSiNumber),
        true
      );

      expect((await previousRunnerRef.get()).data()).toMatchObject({
        runnerId: String(previousSiNumber),
        siNumber: previousSiNumber,
        fullName: createInput.fullName,
      });
      expect((await nextRunnerRef.get()).exists).toBe(false);
      expect(result.runnerDbEntry).toBeNull();
      expect(result.previousRunnerSiNumber).toBeNull();
    } finally {
      await firestore.recursiveDelete(competitionRef);
      await previousRunnerRef.delete();
      await nextRunnerRef.delete();
      await adminRef.delete();
    }
  });

  it('rejects assignments with mismatched owner, competitor, document, or SI identity', async () => {
    const cases = [
      {
        name: 'ownerUid',
        assignment: (competitionId: string, competitorId: string, ownerUid: string) => ({
          competitionId,
          siNumber: createInput.siNumber,
          cardSeries: createInput.cardSeries,
          competitorId,
          competitorDocumentId: competitorId,
          state: 'ACTIVE',
          assignmentVersion: 1,
          ownerUid: `${ownerUid}_other`,
          schemaVersion: 1,
        }),
      },
      {
        name: 'competitorId',
        assignment: (competitionId: string, _competitorId: string, ownerUid: string) => ({
          competitionId,
          siNumber: createInput.siNumber,
          cardSeries: createInput.cardSeries,
          competitorId: 'cmp_other',
          competitorDocumentId: 'cmp_other',
          state: 'ACTIVE',
          assignmentVersion: 1,
          ownerUid,
          schemaVersion: 1,
        }),
      },
      {
        name: 'competitorDocumentId',
        assignment: (competitionId: string, competitorId: string, ownerUid: string) => ({
          competitionId,
          siNumber: createInput.siNumber,
          cardSeries: createInput.cardSeries,
          competitorId,
          competitorDocumentId: 'cmp_other',
          state: 'ACTIVE',
          assignmentVersion: 1,
          ownerUid,
          schemaVersion: 1,
        }),
      },
      {
        name: 'siNumber',
        assignment: (competitionId: string, competitorId: string, ownerUid: string) => ({
          competitionId,
          siNumber: createInput.siNumber + 1,
          cardSeries: createInput.cardSeries,
          competitorId,
          competitorDocumentId: competitorId,
          state: 'ACTIVE',
          assignmentVersion: 1,
          ownerUid,
          schemaVersion: 1,
        }),
      },
    ];

    for (const testCase of cases) {
      const suffix = `${testCase.name}_${randomUUID().replace(/-/g, '')}`;
      const competitionId = `evt_${suffix}`;
      const competitorId = `cmp_${suffix}`;
      const ownerUid = `usr_${suffix}`;
      const competitionRef = firestore.collection('competitions').doc(competitionId);
      const adminRef = firestore.collection('admins').doc(ownerUid);
      const assignmentRef = competitionRef
        .collection('siCardAssignments')
        .doc(String(createInput.siNumber));

      await adminRef.set({ uid: ownerUid, role: 'RACE_ADMIN' });
      await competitionRef.set({
        competitionId,
        ownerUid,
        status: 'LIVE',
        competitorCount: 0,
        finishedCount: 0,
      });
      await assignmentRef.set(testCase.assignment(competitionId, competitorId, ownerUid));

      try {
        await expect(
          createCompetitorWithAssignment(
            firestore,
            { uid: ownerUid },
            competitionId,
            competitorId,
            createInput,
            null
          )
        ).rejects.toThrow('assigned to another competitor or owner');
        expect(
          (await competitionRef.collection('competitors').doc(competitorId).get()).exists
        ).toBe(false);
        expect((await competitionRef.get()).data()?.competitorCount).toBe(0);
      } finally {
        await firestore.recursiveDelete(competitionRef);
        await adminRef.delete();
      }
    }
  });
});
