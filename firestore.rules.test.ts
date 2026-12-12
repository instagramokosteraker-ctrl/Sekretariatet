/**
 * Zero-Trust Firestore Security Rules Test Suite
 * Verifies security_spec adversarial payloads and write-once readout receipts.
 */
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';
import fs from 'fs';
import path from 'path';

const PROJECT_ID = 'demo-passersi-rules-test';

async function assertPermissionDeniedWithoutExpressionLimit(
  operation: Promise<unknown>,
  label: string
): Promise<void> {
  try {
    await operation;
  } catch (error: unknown) {
    const code =
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      typeof error.code === 'string'
        ? error.code
        : undefined;
    if (code !== 'permission-denied') throw error;
    if (
      error instanceof Error &&
      error.message.includes('maximum of 1000 expressions')
    ) {
      throw new Error(`${label} was denied by the Rules expression limit.`);
    }
    return;
  }

  throw new Error(`${label} unexpectedly succeeded.`);
}

async function assertSucceedsWithLabel(
  operation: Promise<unknown>,
  label: string
): Promise<void> {
  try {
    await assertSucceeds(operation);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${label} failed: ${message}`);
  }
}

export async function runFirestoreRulesDirtyDozenSuite(): Promise<void> {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const testEnv: RulesTestEnvironment = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules },
  });

  try {
    await testEnv.clearFirestore();
    const now = new Date();

    // Seed legacy competition documents with PIN fields to verify the transition path.
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      await adminDb.doc('admins/race_admin_1').set({
        uid: 'race_admin_1',
        displayName: 'Anna Tävlingsledare',
        role: 'RACE_ADMIN',
        inviteId: 'inv_anna',
        createdAt: now,
        updatedAt: now,
      });
      await adminDb.doc('admins/race_admin_2').set({
        uid: 'race_admin_2',
        displayName: 'Erik Tävlingsledare',
        role: 'RACE_ADMIN',
        inviteId: 'inv_erik',
        createdAt: now,
        updatedAt: now,
      });
      await adminDb.doc('roleAssignments/readout_uid').set({
        uid: 'readout_uid',
        role: 'READOUT',
      });
      await adminDb.doc('runnerDb/8500118').set({
        runnerId: '8500118',
        siNumber: 8500118,
        cardSeries: 'SI-Card 10',
        fullName: 'Readout Runner',
        club: 'OK Linné',
      });
      await adminDb.doc('adminInvites/inv_other').set({
        inviteId: 'inv_other',
        email: 'secret@klubb.se',
        displayName: 'Hemlig Ledare',
        role: 'RACE_ADMIN',
        active: true,
        createdByUid: 'super_1',
        createdAt: now,
        updatedAt: now,
      });
      await adminDb.doc('adminInvites/inv_anna').set({
        inviteId: 'inv_anna',
        email: 'anna@klubb.se',
        displayName: 'Anna Tävlingsledare',
        role: 'RACE_ADMIN',
        active: true,
        createdByUid: 'super_1',
        createdAt: now,
        updatedAt: now,
      });
      await adminDb.doc('competitions/evt_live').set({
        competitionId: 'evt_live',
        shortCode: 'oko26a',
        name: 'Torsdagsträning',
        organizer: 'OK Österåker',
        date: '2026-05-14',
        status: 'LIVE',
        zeroTimeStr: '18:00:00',
        zeroTimeSec: 64800,
        arenaInfo: 'Klubbstugan',
        seriesName: 'Torsdagsserien',
        feeTrackingEnabled: false,
        competitorCount: 10,
        finishedCount: 5,
        brokenControls: [],
        pinStart: '1100',
        pinReadout: '2200',
        pinForest: '3300',
        pinSpeaker: '4400',
        pinsCustomized: false,
        ownerUid: 'race_admin_1',
        createdAt: now,
        updatedAt: now,
      });
      await adminDb.doc('competitions/evt_done').set({
        competitionId: 'evt_done',
        shortCode: 'oko26z',
        name: 'Avslutad KM',
        organizer: 'OK Österåker',
        date: '2026-05-01',
        status: 'COMPLETED',
        zeroTimeStr: '10:00:00',
        zeroTimeSec: 36000,
        arenaInfo: '',
        seriesName: '',
        allowSelfRegistration: false,
        enableFeesAndSwish: false,
        competitorCount: 40,
        finishedCount: 38,
        brokenControls: [],
        pinStart: '1100',
        pinReadout: '2200',
        pinForest: '3300',
        pinSpeaker: '4400',
        pinsCustomized: false,
        ownerUid: 'race_admin_1',
        createdAt: now,
        updatedAt: now,
      });
      await adminDb.doc('competitions/evt_owned').set({
        ownerUid: 'competition_owner_uid',
      });
    });

    const attackerCtx = testEnv.authenticatedContext('attacker_uid', {
      email: 'attacker@example.com',
      email_verified: true,
    });
    const competitionOwnerCtx = testEnv.authenticatedContext('competition_owner_uid', {
      email: 'owner@example.com',
      email_verified: true,
    });
    const unverifiedBossCtx = testEnv.authenticatedContext('spoof_uid', {
      email: 'instagram.okosteraker@gmail.com',
      email_verified: false,
    });
    const raceAdminCtx = testEnv.authenticatedContext('race_admin_1', {
      email: 'anna@klubb.se',
      email_verified: true,
    });
    const otherRaceAdminCtx = testEnv.authenticatedContext('race_admin_2', {
      email: 'erik@klubb.se',
      email_verified: true,
    });
    const readoutCtx = testEnv.authenticatedContext('readout_uid', {
      email: 'readout@klubb.se',
      email_verified: true,
    });

    await assertFails(
      raceAdminCtx.firestore().doc('competitions/evt_live').delete()
    );
    await assertFails(
      otherRaceAdminCtx.firestore().doc('competitions/evt_done').delete()
    );

    // Eventor credentials are held only in the admin-restricted private subcollection.
    await assertFails(
      attackerCtx.firestore().doc('clubSettings/default/private/eventor').get()
    );
    await assertSucceeds(
      raceAdminCtx.firestore().doc('clubSettings/default/private/eventor').set({
        apiKey: 'secret-eventor-key',
        orgId: '1234',
        baseUrl: 'https://eventor.orientering.se/api',
      })
    );
    await assertSucceeds(
      raceAdminCtx.firestore().doc('clubSettings/default/private/eventor').get()
    );
    await assertFails(
      attackerCtx.firestore().doc('clubSettings/default/private/eventor').get()
    );
    await assertFails(
      attackerCtx.firestore().doc('clubSettings/default/private/eventor').set({
        apiKey: 'attacker-key',
      })
    );

    // 1. Self-Assigned Admin Escalation -> DENIED
    await assertFails(
      attackerCtx.firestore().doc('admins/attacker_uid').set({
        uid: 'attacker_uid',
        displayName: 'Attacker',
        role: 'SUPER_ADMIN',
        inviteId: 'bootstrap_super_admin',
        createdAt: now,
        updatedAt: now,
      })
    );

    // Official roles are issued only from an admin-created email invite.
    const roleInvite = raceAdminCtx.firestore().doc('roleInvites/inv_official');
    await assertSucceeds(
      roleInvite.set({
        inviteId: 'inv_official',
        email: 'official@klubb.se',
        displayName: 'Klubbfunktionär',
        role: 'START',
        active: true,
        createdByUid: 'race_admin_1',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    const officialCtx = testEnv.authenticatedContext('official_uid', {
      email: 'official@klubb.se',
      email_verified: true,
    });
    await assertSucceeds(officialCtx.firestore().doc('roleInvites/inv_official').get());
    await assertFails(officialCtx.firestore().collection('roleAssignments').get());
    await assertFails(
      attackerCtx.firestore().doc('roleAssignments/attacker_uid').set({
        uid: 'attacker_uid',
        inviteId: 'inv_missing',
        email: 'attacker@example.com',
        displayName: 'Attacker',
        role: 'SUPER_ADMIN',
        createdByUid: 'attacker_uid',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    const claimBatch = writeBatch(officialCtx.firestore());
    claimBatch.set(doc(officialCtx.firestore(), 'roleAssignments/official_uid'), {
      uid: 'official_uid',
      inviteId: 'inv_official',
      email: 'official@klubb.se',
      displayName: 'Klubbfunktionär',
      role: 'START',
      createdByUid: 'race_admin_1',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    claimBatch.update(doc(officialCtx.firestore(), 'roleInvites/inv_official'), {
      active: false,
      claimedUid: 'official_uid',
      updatedAt: serverTimestamp(),
    });
    await assertSucceeds(claimBatch.commit());
    await assertSucceeds(officialCtx.firestore().doc('roleAssignments/official_uid').get());

    // 2. Unverified Email Spoof -> DENIED
    await assertFails(unverifiedBossCtx.firestore().doc('admins/spoof_uid').get());

    // 3. Shadow Ghost Field Injection -> DENIED
    await assertFails(
      raceAdminCtx.firestore().doc('competitions/evt_live').update({
        name: 'Ny titel',
        isOfficial: true,
      })
    );

    // 4. Privilege Escalation via Self-Update -> DENIED
    await assertFails(
      raceAdminCtx.firestore().doc('admins/race_admin_1').update({
        role: 'SUPER_ADMIN',
        updatedAt: now,
      })
    );

    // 5. PII Invite Scraping -> DENIED
    await assertFails(attackerCtx.firestore().doc('adminInvites/inv_other').get());

    // An invited admin can consume only their own active invite after claiming admin status.
    await assertSucceeds(
      raceAdminCtx.firestore().doc('adminInvites/inv_anna').update({
        active: false,
        claimedUid: 'race_admin_1',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      attackerCtx.firestore().doc('adminInvites/inv_other').update({
        active: false,
        updatedAt: serverTimestamp(),
      })
    );

    // 6. ID Poisoning -> DENIED
    await assertFails(
      raceAdminCtx.firestore().doc('competitions/bad$id!').set({
        competitionId: 'bad$id!',
      })
    );

    // New competition documents omit legacy PIN and self-registration fields.
    await assertSucceeds(
      raceAdminCtx.firestore().doc('competitions/evt_new').set({
        competitionId: 'evt_new',
        eventorEventId: 'eventor-event-123',
        shortCode: 'nw26',
        name: 'Ny tävling',
        organizer: 'OK Österåker',
        date: '2026-06-01',
        status: 'UPCOMING',
        zeroTimeStr: '10:00:00',
        zeroTimeSec: 36000,
        arenaInfo: '',
        seriesName: '',
        competitorCount: 0,
        finishedCount: 0,
        brokenControls: [],
        ownerUid: 'race_admin_1',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      raceAdminCtx.firestore().doc('competitions/evt_self_registration').set({
        competitionId: 'evt_self_registration',
        shortCode: 'sr26',
        name: 'Självregistrering',
        organizer: 'OK Österåker',
        date: '2026-06-01',
        status: 'UPCOMING',
        zeroTimeStr: '10:00:00',
        zeroTimeSec: 36000,
        arenaInfo: '',
        seriesName: '',
        allowSelfRegistration: true,
        competitorCount: 0,
        finishedCount: 0,
        brokenControls: [],
        ownerUid: 'race_admin_1',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      raceAdminCtx.firestore().doc('competitions/evt_new/classes/cls_eventor').set({
        classId: 'cls_eventor',
        competitionId: 'evt_new',
        eventorClassId: 'eventor-class-123',
        name: 'D21',
        courseId: '',
        classFormat: 'STANDARD',
        forkCourseIds: [],
        rogainingMaxTimeSec: -1,
        rogainingPenaltyPerMin: -1,
        allowDirectEntry: true,
        freeStart: true,
        autoMatchCourse: true,
        ownerUid: 'race_admin_1',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      raceAdminCtx.firestore().doc('competitions/evt_new/classes/cls_bad_eventor_id').set({
        classId: 'cls_bad_eventor_id',
        competitionId: 'evt_new',
        eventorClassId: 123,
        name: 'D22',
        courseId: '',
        classFormat: 'STANDARD',
        forkCourseIds: [],
        rogainingMaxTimeSec: -1,
        rogainingPenaltyPerMin: -1,
        allowDirectEntry: true,
        freeStart: true,
        autoMatchCourse: true,
        ownerUid: 'race_admin_1',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(raceAdminCtx.firestore().doc('competitions/evt_live').get());
    await assertSucceeds(raceAdminCtx.firestore().doc('competitions/evt_new').get());

    // 7. Identity Spoofing (ownerUid) -> DENIED
    await assertFails(
      raceAdminCtx.firestore().doc('competitions/evt_spoof').set({
        competitionId: 'evt_spoof',
        shortCode: 'sp26',
        name: 'Spoof',
        organizer: 'OK',
        date: '2026-06-01',
        status: 'LIVE',
        zeroTimeStr: '10:00:00',
        zeroTimeSec: 36000,
        arenaInfo: '',
        seriesName: '',
        competitorCount: 0,
        finishedCount: 0,
        brokenControls: [],
        ownerUid: 'someone_else',
        createdAt: now,
        updatedAt: now,
      })
    );

    // Older competition documents without controlTimeOffsets remain writable.
    await assertSucceeds(
      raceAdminCtx.firestore().doc('competitions/evt_live').update({
        competitorCount: 11,
        finishedCount: 6,
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      raceAdminCtx.firestore().doc('competitions/evt_live').update({
        eventorEventId: 'historical-event-should-not-be-added',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      raceAdminCtx.firestore().doc('competitions/evt_live').update({
        allowSelfRegistration: true,
        updatedAt: serverTimestamp(),
      })
    );

    // Competition counters and control offsets are allowed on active races.
    await assertSucceeds(
      raceAdminCtx.firestore().doc('competitions/evt_live').update({
        competitorCount: 12,
        finishedCount: 6,
        controlTimeOffsets: { '42': -3 },
        updatedAt: serverTimestamp(),
      })
    );

    // 8. Terminal State Bypass on COMPLETED competition -> DENIED
    await assertFails(
      raceAdminCtx.firestore().doc('competitions/evt_done').update({
        competitorCount: 99,
        updatedAt: now,
      })
    );

    await assertFails(
      raceAdminCtx.firestore().doc('competitions/evt_done').update({
        status: 'LIVE',
        statusOverride: true,
        competitorCount: 99,
        updatedAt: serverTimestamp(),
      })
    );

    // Reopening a completed competition is allowed only as a status-only change.
    await assertSucceeds(
      raceAdminCtx.firestore().doc('competitions/evt_done').update({
        status: 'LIVE',
        statusOverride: true,
        updatedAt: serverTimestamp(),
      })
    );

    // 9. Timestamp Forgery -> DENIED
    await assertFails(
      raceAdminCtx.firestore().doc('clubSettings/default').set({
        settingId: 'default',
        clubName: 'OK Linné',
        eventorOrgId: '',
        activeEventId: 'evt_live',
        demoCleared: false,
        competitionIds: [],
        ownerUid: 'race_admin_1',
        createdAt: new Date(2020, 1, 1),
        updatedAt: new Date(2020, 1, 1),
      })
    );

    // 10. Orphaned Subcollection Write (Master Gate Bypass) -> DENIED
    await assertFails(
      raceAdminCtx.firestore().doc('competitions/ghost_evt/courses/crs_1').set({
        courseId: 'crs_1',
        competitionId: 'ghost_evt',
        name: 'Bana 1',
        lengthMeters: 3000,
        climbMeters: 50,
        controls: [31, 32, 100],
        ownerUid: 'race_admin_1',
        createdAt: now,
        updatedAt: now,
      })
    );

    const siCardAssignment = {
      competitionId: 'evt_live',
      siNumber: 8500111,
      cardSeries: 'SI-Card 10',
      competitorId: 'cmp_valid',
      competitorDocumentId: 'cmp_valid',
      state: 'ACTIVE',
      assignmentVersion: 1,
      source: 'DIRECT_ENTRY',
      ownerUid: 'race_admin_1',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: 1,
    };
    const initialCompetitor = {
        competitorId: 'cmp_valid',
        competitionId: 'evt_live',
        bib: 101,
        fullName: 'Test Löpare',
        club: 'OK Linné',
        classId: 'cls_1',
        siNumber: 8500111,
        cardSeries: 'SI-Card 10',
        isRentalCard: false,
        rentalReturned: false,
        eventorPersonId: 'eventor-person-123',
        eventorOrgId: 'eventor-org-123',
        status: 'REGISTERED',
        allocatedStartSec: -1,
        guessedTimeSec: 3090,
        checkTimeSec: -1,
        startTimeSec: -1,
        finishTimeSec: -1,
        manualFinishTimeSec: -1,
        runningTimeSec: -1,
        readoutAtIso: '',
        punchCodes: [],
        punchTimes: [],
        ownerUid: 'race_admin_1',
        schemaVersion: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
    };
    const incompleteImportedCompetitor: Record<string, unknown> = {
      ...initialCompetitor,
      competitorId: 'cmp_import_missing_rental_status',
      siNumber: 8500199,
    };
    delete incompleteImportedCompetitor.rentalReturned;
    const incompleteImportBatch = writeBatch(raceAdminCtx.firestore());
    incompleteImportBatch.set(
      doc(
        raceAdminCtx.firestore(),
        'competitions/evt_live/competitors/cmp_import_missing_rental_status'
      ),
      incompleteImportedCompetitor
    );
    incompleteImportBatch.set(
      doc(raceAdminCtx.firestore(), 'competitions/evt_live/siCardAssignments/8500199'),
      {
        ...siCardAssignment,
        competitorId: 'cmp_import_missing_rental_status',
        competitorDocumentId: 'cmp_import_missing_rental_status',
        siNumber: 8500199,
        source: 'IMPORT',
      }
    );
    await assertFails(incompleteImportBatch.commit());

    const feeCompetitorBatch = writeBatch(raceAdminCtx.firestore());
    feeCompetitorBatch.set(
      doc(raceAdminCtx.firestore(), 'competitions/evt_live/competitors/cmp_legacy_fee_create'),
      {
        ...initialCompetitor,
        competitorId: 'cmp_legacy_fee_create',
        siNumber: 8500197,
        feePaid: false,
      }
    );
    feeCompetitorBatch.set(
      doc(raceAdminCtx.firestore(), 'competitions/evt_live/siCardAssignments/8500197'),
      {
        ...siCardAssignment,
        competitorId: 'cmp_legacy_fee_create',
        competitorDocumentId: 'cmp_legacy_fee_create',
        siNumber: 8500197,
        source: 'IMPORT',
      }
    );
    await assertFails(feeCompetitorBatch.commit());

    const invalidCompetitorVersionBatch = writeBatch(raceAdminCtx.firestore());
    invalidCompetitorVersionBatch.set(
      doc(
        raceAdminCtx.firestore(),
        'competitions/evt_live/competitors/cmp_import_invalid_schema'
      ),
      {
        ...initialCompetitor,
        competitorId: 'cmp_import_invalid_schema',
        siNumber: 8500198,
        schemaVersion: 2,
      }
    );
    invalidCompetitorVersionBatch.set(
      doc(raceAdminCtx.firestore(), 'competitions/evt_live/siCardAssignments/8500198'),
      {
        ...siCardAssignment,
        competitorId: 'cmp_import_invalid_schema',
        competitorDocumentId: 'cmp_import_invalid_schema',
        siNumber: 8500198,
        source: 'IMPORT',
      }
    );
    await assertFails(invalidCompetitorVersionBatch.commit());

    const initialCompetitorBatch = writeBatch(raceAdminCtx.firestore());
    initialCompetitorBatch.set(
      doc(raceAdminCtx.firestore(), 'competitions/evt_live/competitors/cmp_valid'),
      initialCompetitor
    );
    initialCompetitorBatch.set(
      doc(raceAdminCtx.firestore(), 'competitions/evt_live/siCardAssignments/8500111'),
      siCardAssignment
    );
    // Competitor creation is now accepted only with its matching assignment.
    await assertSucceeds(initialCompetitorBatch.commit());

    await assertFails(
      attackerCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_valid')
        .get()
    );
    await assertFails(
      attackerCtx
        .firestore()
        .collection('competitions/evt_live/competitors')
        .get()
    );
    await assertFails(
      attackerCtx
        .firestore()
        .doc('competitions/evt_live/stations/station_1')
        .get()
    );
    await assertFails(
      attackerCtx
        .firestore()
        .doc('competitions/evt_live/stationPunches/punch_1')
        .get()
    );
    await assertSucceeds(
      attackerCtx
        .firestore()
        .doc('competitions/evt_live/publicResults/cmp_valid')
        .get()
    );
    await assertSucceeds(
      attackerCtx
        .firestore()
        .doc('competitions/evt_live/publicMetadata/summary')
        .get()
    );

    const publicResult = {
      competitionId: 'evt_live',
      competitorId: 'cmp_valid',
      bib: 101,
      fullName: 'Test Löpare',
      club: 'OK Linné',
      classId: 'cls_1',
      status: 'REGISTERED',
      allocatedStartSec: -1,
      startTimeSec: -1,
      finishTimeSec: -1,
      runningTimeSec: -1,
      guessedTimeSec: 3090,
      radioSplits: [],
      updatedAt: serverTimestamp(),
    };
    await assertSucceeds(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/publicResults/cmp_valid')
        .set(publicResult)
    );
    await assertSucceeds(
      attackerCtx
        .firestore()
        .doc('competitions/evt_live/publicResults/cmp_valid')
        .get()
    );
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/publicResults/cmp_valid')
        .update({
          siNumber: 8500111,
          updatedAt: serverTimestamp(),
        })
    );
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/publicResults/cmp_valid')
        .update({
          status: 'OK',
          updatedAt: serverTimestamp(),
        })
    );

    const clubEditBatch = writeBatch(raceAdminCtx.firestore());
    clubEditBatch.update(
      doc(raceAdminCtx.firestore(), 'competitions/evt_live/competitors/cmp_valid'),
      {
        club: 'Ny klubb',
        isBorrowedCard: false,
        updatedAt: serverTimestamp(),
      }
    );
    clubEditBatch.update(
      doc(raceAdminCtx.firestore(), 'competitions/evt_live/publicResults/cmp_valid'),
      { club: 'Ny klubb', updatedAt: serverTimestamp() }
    );
    await assertSucceeds(clubEditBatch.commit());
    await assertFails(
      updateDoc(
        doc(raceAdminCtx.firestore(), 'competitions/evt_live/competitors/cmp_valid'),
        { isBorrowedCard: 'false', updatedAt: serverTimestamp() }
      )
    );

    const invalidEventorIdentityBatch = writeBatch(raceAdminCtx.firestore());
    invalidEventorIdentityBatch.set(
      doc(
        raceAdminCtx.firestore(),
        'competitions/evt_live/competitors/cmp_bad_eventor_id'
      ),
      {
        ...initialCompetitor,
        competitorId: 'cmp_bad_eventor_id',
        siNumber: 8500196,
        eventorPersonId: 123,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }
    );
    invalidEventorIdentityBatch.set(
      doc(raceAdminCtx.firestore(), 'competitions/evt_live/siCardAssignments/8500196'),
      {
        ...siCardAssignment,
        competitorId: 'cmp_bad_eventor_id',
        competitorDocumentId: 'cmp_bad_eventor_id',
        siNumber: 8500196,
        source: 'IMPORT',
      }
    );
    await assertFails(invalidEventorIdentityBatch.commit());
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_valid')
        .update({ feePaid: false, billingFieldsUpdatedAt: now });
    });

    await assertSucceeds(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_valid')
        .update({ status: 'DNS', updatedAt: serverTimestamp() })
    );
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/siCardAssignments/8500111')
        .update({
          state: 'RETIRED',
          assignmentVersion: 2,
          updatedAt: serverTimestamp(),
          retiredAt: serverTimestamp(),
          retirementReason: 'assignment-only-dns-test',
        })
    );
    await assertSucceeds(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_valid')
        .update({ status: 'REGISTERED', updatedAt: serverTimestamp() })
    );

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      const seededAssignments = [
        {
          ...siCardAssignment,
          siNumber: 8500119,
          competitorId: 'cmp_wrong_assignment_owner',
          competitorDocumentId: 'cmp_wrong_assignment_owner',
          ownerUid: 'race_admin_2',
        },
        {
          ...siCardAssignment,
          siNumber: 8500120,
          competitorId: 'cmp_assigned_elsewhere',
          competitorDocumentId: 'cmp_assigned_elsewhere',
        },
        {
          ...siCardAssignment,
          siNumber: 8500121,
          competitorId: 'cmp_wrong_assignment_document',
          competitorDocumentId: 'cmp_other_document',
        },
        {
          ...siCardAssignment,
          siNumber: 8500122,
          competitorId: 'cmp_wrong_assignment_si',
          competitorDocumentId: 'cmp_wrong_assignment_si',
        },
        {
          ...siCardAssignment,
          siNumber: 8500123,
          competitorId: 'cmp_wrong_competitor_field',
          competitorDocumentId: 'cmp_wrong_competitor_field',
        },
      ];
      for (const assignment of seededAssignments) {
        await adminDb
          .doc(`competitions/evt_live/siCardAssignments/${assignment.siNumber}`)
          .set(
            assignment.siNumber === 8500122
              ? { ...assignment, siNumber: 8500999 }
              : assignment
          );
      }
      await adminDb
        .doc('competitions/evt_live/competitors/cmp_assignment_owner_mismatch')
        .set({
          ...initialCompetitor,
          competitorId: 'cmp_assignment_owner_mismatch',
          siNumber: 8500124,
        });
      await adminDb.doc('competitions/evt_live/competitors/cmp_retire_pair').set({
        ...initialCompetitor,
        competitorId: 'cmp_retire_pair',
        siNumber: 8500125,
        createdAt: now,
        updatedAt: now,
      });
      await adminDb.doc('competitions/evt_live/siCardAssignments/8500125').set({
        ...siCardAssignment,
        siNumber: 8500125,
        competitorId: 'cmp_retire_pair',
        competitorDocumentId: 'cmp_retire_pair',
        createdAt: now,
        updatedAt: now,
      });
    });

    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/siCardAssignments/8500125')
        .update({
          state: 'RETIRED',
          assignmentVersion: 2,
          updatedAt: serverTimestamp(),
          retiredAt: serverTimestamp(),
          retirementReason: 'standalone-retirement-test',
        })
    );
    const pairedRetirementBatch = writeBatch(raceAdminCtx.firestore());
    pairedRetirementBatch.update(
      doc(raceAdminCtx.firestore(), 'competitions/evt_live/competitors/cmp_retire_pair'),
      { status: 'DNS', updatedAt: serverTimestamp() }
    );
    pairedRetirementBatch.update(
      doc(raceAdminCtx.firestore(), 'competitions/evt_live/siCardAssignments/8500125'),
      {
        state: 'RETIRED',
        assignmentVersion: 2,
        updatedAt: serverTimestamp(),
        retiredAt: serverTimestamp(),
        retirementReason: 'paired-retirement-test',
      }
    );
    await assertSucceeds(pairedRetirementBatch.commit());

    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_wrong_assignment_owner')
        .set({
          ...initialCompetitor,
          competitorId: 'cmp_wrong_assignment_owner',
          siNumber: 8500119,
          ownerUid: 'race_admin_1',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
    );
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_new_owner')
        .set({
          ...initialCompetitor,
          competitorId: 'cmp_new_owner',
          siNumber: 8500120,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
    );
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_wrong_assignment_document')
        .set({
          ...initialCompetitor,
          competitorId: 'cmp_wrong_assignment_document',
          siNumber: 8500121,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
    );
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_wrong_assignment_si')
        .set({
          ...initialCompetitor,
          competitorId: 'cmp_wrong_assignment_si',
          siNumber: 8500122,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
    );
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_wrong_competitor_field')
        .set({
          ...initialCompetitor,
          competitorId: 'cmp_different_document_id',
          siNumber: 8500123,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
    );
    const mismatchedOwnerAssignment = writeBatch(otherRaceAdminCtx.firestore());
    mismatchedOwnerAssignment.update(
      doc(
        otherRaceAdminCtx.firestore(),
        'competitions/evt_live/competitors/cmp_assignment_owner_mismatch'
      ),
      { status: 'CHECKED', updatedAt: serverTimestamp() }
    );
    mismatchedOwnerAssignment.set(
      doc(otherRaceAdminCtx.firestore(), 'competitions/evt_live/siCardAssignments/8500124'),
      {
        ...siCardAssignment,
        siNumber: 8500124,
        competitorId: 'cmp_assignment_owner_mismatch',
        competitorDocumentId: 'cmp_assignment_owner_mismatch',
        ownerUid: 'race_admin_2',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }
    );
    await assertFails(mismatchedOwnerAssignment.commit());

    const readoutCreatedCompetitor = {
      ...initialCompetitor,
      competitorId: 'cmp_readout_test',
      bib: 411,
      fullName: 'Readout Runner',
      siNumber: 8500118,
      ownerUid: 'readout_uid',
      readoutReceiptId: 'ro_readout_test',
      status: 'OK',
    };
    const readoutCreatedAssignment = {
      ...siCardAssignment,
      siNumber: 8500118,
      competitorId: 'cmp_readout_test',
      competitorDocumentId: 'cmp_readout_test',
      source: 'READOUT',
      ownerUid: 'readout_uid',
    };
    const readoutAutocreateBatch = writeBatch(readoutCtx.firestore());
    readoutAutocreateBatch.set(
      doc(
        readoutCtx.firestore(),
        'competitions/evt_live/competitors/cmp_readout_test'
      ),
      {
        ...readoutCreatedCompetitor,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }
    );
    readoutAutocreateBatch.set(
      doc(
        readoutCtx.firestore(),
        'competitions/evt_live/siCardAssignments/8500118'
      ),
      {
        ...readoutCreatedAssignment,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }
    );
    readoutAutocreateBatch.set(
      doc(
        readoutCtx.firestore(),
        'competitions/evt_live/readoutReceipts/ro_readout_test'
      ),
      {
        receiptId: 'ro_readout_test',
        competitionId: 'evt_live',
        ownerUid: 'readout_uid',
        clientReadoutId: 'ro_readout_test',
        siNumber: 8500118,
        cardSeries: 'SI-Card 10',
        stationCode: 1,
        checkTimeSec: -1,
        startTimeSec: -1,
        finishTimeSec: -1,
        punchCodes: [],
        punchTimes: [],
        rawHex: '',
        status: 'PROCESSED',
        competitorId: 'cmp_readout_test',
        createdAt: serverTimestamp(),
      }
    );
    // READOUT auto-create now goes through the trusted transaction endpoint.
    await assertFails(readoutAutocreateBatch.commit());
    await assertFails(
      readoutCtx.firestore().doc('competitions/evt_live').update({
        competitorCount: 11,
        finishedCount: 6,
        updatedAt: serverTimestamp(),
      })
    );

    const spoofedReadoutAutocreate = writeBatch(readoutCtx.firestore());
    spoofedReadoutAutocreate.set(
      doc(
        readoutCtx.firestore(),
        'competitions/evt_live/competitors/cmp_readout_spoof'
      ),
      {
        ...readoutCreatedCompetitor,
        competitorId: 'cmp_readout_spoof',
        fullName: 'Spoofed Name',
        siNumber: 8500119,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }
    );
    spoofedReadoutAutocreate.set(
      doc(
        readoutCtx.firestore(),
        'competitions/evt_live/siCardAssignments/8500119'
      ),
      {
        ...readoutCreatedAssignment,
        siNumber: 8500119,
        competitorId: 'cmp_readout_spoof',
        competitorDocumentId: 'cmp_readout_spoof',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }
    );
    await assertFails(spoofedReadoutAutocreate.commit());

    // READOUT officials may update rental return status, but not legacy payment fields.
    await assertSucceeds(
      readoutCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_valid')
        .update({
          rentalReturned: true,
          updatedAt: serverTimestamp(),
        })
    );
    await assertFails(
      readoutCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_valid')
        .update({ feePaid: true, updatedAt: serverTimestamp() })
    );
    await assertFails(
      readoutCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_valid')
        .update({
          billingFieldsUpdatedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
    );
    await assertFails(
      readoutCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_valid')
        .update({
          rentalReturned: false,
          status: 'OK',
          updatedAt: serverTimestamp(),
        })
    );
    await assertFails(
      readoutCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_valid')
        .update({ status: 'DNS', updatedAt: serverTimestamp() })
    );
    await assertPermissionDeniedWithoutExpressionLimit(
      readoutCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_valid')
        .update({
          fullName: 'Unauthorized Readout Edit',
          updatedAt: serverTimestamp(),
        }),
      'READOUT full-name update'
    );
    await assertFails(
      readoutCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_valid')
        .update({ siNumber: 8500199, updatedAt: serverTimestamp() })
    );
    await assertSucceedsWithLabel(
      readoutCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_valid')
        .update({
          status: 'OK',
          checkTimeSec: 36000,
          startTimeSec: 36100,
          finishTimeSec: 37500,
          runningTimeSec: 1400,
          readoutAtIso: new Date().toISOString(),
          punchCodes: [31],
          punchTimes: [36500],
          updatedAt: serverTimestamp(),
        }),
      'Valid READOUT result update'
    );
    await assertPermissionDeniedWithoutExpressionLimit(
      readoutCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_valid')
        .update({
          status: 'NOT_A_RESULT',
          readoutAtIso: new Date().toISOString(),
          updatedAt: serverTimestamp(),
        }),
      'Malformed READOUT status'
    );
    await assertPermissionDeniedWithoutExpressionLimit(
      readoutCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_valid')
        .update({
          finishTimeSec: 86401,
          readoutAtIso: new Date().toISOString(),
          updatedAt: serverTimestamp(),
        }),
      'Out-of-range READOUT finish time'
    );
    await assertPermissionDeniedWithoutExpressionLimit(
      readoutCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_valid')
        .update({
          punchCodes: [31, 32],
          punchTimes: [36500],
          readoutAtIso: new Date().toISOString(),
          updatedAt: serverTimestamp(),
        }),
      'Mismatched READOUT punch arrays'
    );

    // 12. Mismatched Punch Arrays -> DENIED
    await assertFails(
      raceAdminCtx.firestore().doc('competitions/evt_live/competitors/cmp_1').set({
        competitorId: 'cmp_1',
        competitionId: 'evt_live',
        bib: 101,
        fullName: 'Test Löpare',
        club: 'OK Linné',
        classId: 'cls_1',
        siNumber: 8500111,
        cardSeries: 'SI-Card 10',
        isRentalCard: false,
        rentalReturned: false,
        status: 'OK',
        allocatedStartSec: -1,
        checkTimeSec: 36000,
        startTimeSec: 36100,
        finishTimeSec: 37500,
        manualFinishTimeSec: -1,
        runningTimeSec: 1400,
        readoutAtIso: '',
        punchCodes: [31, 32],
        punchTimes: [36500],
        ownerUid: 'race_admin_1',
        createdAt: now,
        updatedAt: now,
      })
    );

    // 12. Blanket List Query Scraping -> DENIED
    await assertFails(attackerCtx.firestore().collection('competitions').get());
    await assertSucceeds(raceAdminCtx.firestore().collection('competitions').get());
    await assertSucceeds(
      getDocs(
          query(
            collection(raceAdminCtx.firestore(), 'competitions'),
            where('ownerUid', '==', 'race_admin_1')
          )
      )
    );
    await assertFails(competitionOwnerCtx.firestore().collection('competitions').get());
    await assertSucceeds(
      getDocs(
        query(
          collection(competitionOwnerCtx.firestore(), 'competitions'),
          where('ownerUid', '==', 'competition_owner_uid')
        )
      )
    );

    // 13. SVG XSS / Invalid Hex Color Poisoning on clubSettings/default -> DENIED
    await assertFails(
      raceAdminCtx.firestore().doc('clubSettings/default').set({
        settingId: 'default',
        clubName: 'OK Linné',
        eventorOrgId: '',
        logoDataUrl: 'data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+',
        customBgColor: 'javascript:alert(1)',
        activeEventId: 'evt_live',
        demoCleared: false,
        competitionIds: [],
        ownerUid: 'race_admin_1',
        createdAt: now,
        updatedAt: now,
      })
    );

    // Per-series scoring settings are accepted by the club settings document
    await assertSucceeds(
      raceAdminCtx.firestore().doc('clubSettings/default').set({
        settingId: 'default',
        clubName: 'OK Linné',
        eventorOrgId: '',
        seriesScoringSettings: {
          'Vårserien': {
            model: 'PLACEMENT',
            placementPoints: [10, 8, 6, 5, 4, 3, 2, 1],
            participationPoints: 1,
          },
        },
        activeEventId: 'evt_live',
        demoCleared: false,
        competitionIds: [],
        ownerUid: 'race_admin_1',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      otherRaceAdminCtx.firestore().doc('clubSettings/default').update({
        eventorOrgId: '1234',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      otherRaceAdminCtx.firestore().doc('clubSettings/default').update({
        clubName: 'Unauthorized profile change',
        updatedAt: serverTimestamp(),
      })
    );

    // Positive sanity check: Valid owner read succeeds
    await assertSucceeds(raceAdminCtx.firestore().doc('competitions/evt_live').get());

    const runnerDbEntry = {
      runnerId: '8500111',
      siNumber: 8500111,
      cardSeries: 'SI-Card 10',
      fullName: 'Test Löpare',
      club: 'OK Österåker',
      birthYear: 2000,
      defaultClassName: 'D21',
      eventorPersonId: '',
      eventorOrgId: '',
      source: 'EVENTOR_XML',
      updatedAtIso: new Date().toISOString(),
      ownerUid: 'race_admin_1',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await assertSucceeds(
      raceAdminCtx.firestore().doc('runnerDb/8500111').set(runnerDbEntry)
    );
    await assertSucceeds(officialCtx.firestore().doc('runnerDb/8500111').get());
    await assertSucceeds(officialCtx.firestore().collection('runnerDb').get());
    await assertFails(
      officialCtx.firestore().doc('runnerDb/8500111').update({
        fullName: 'Unauthorized edit',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(attackerCtx.firestore().collection('runnerDb').get());
    await assertFails(
      raceAdminCtx.firestore().doc('runnerDb/8500111').update({
        source: 'UNTRUSTED',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(attackerCtx.firestore().doc('runnerDb/8500111').delete());
    await assertSucceeds(raceAdminCtx.firestore().doc('runnerDb/8500111').delete());

    // Receipt creation is reserved for trusted server code, regardless of status.
    const receipt = {
      receiptId: 'ro_test_1',
      competitionId: 'evt_live',
      ownerUid: 'race_admin_1',
      clientReadoutId: 'ro_test_1',
      siNumber: 8500111,
      cardSeries: 'SI-Card 10',
      stationCode: 1,
      checkTimeSec: -1,
      startTimeSec: 36000,
      finishTimeSec: 37500,
      punchCodes: [31],
      punchTimes: [36500],
      rawHex: '',
      status: 'PROCESSED',
      competitorId: 'cmp_1',
      createdAt: serverTimestamp(),
    };
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/readoutReceipts/ro_test_1')
        .set(receipt)
    );
    const authorizedUnknownReceipt = {
      ...receipt,
      receiptId: 'ro_unknown_authorized',
      clientReadoutId: 'ro_unknown_authorized',
      status: 'UNKNOWN',
      competitorId: '',
    };
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/readoutReceipts/ro_unknown_authorized')
        .set(authorizedUnknownReceipt)
    );
    await assertFails(
        attackerCtx
          .firestore()
          .doc('competitions/evt_live/readoutReceipts/ro_unknown_attacker')
          .set({
            ...authorizedUnknownReceipt,
            receiptId: 'ro_unknown_attacker',
            clientReadoutId: 'ro_unknown_attacker',
            ownerUid: 'attacker_uid',
          })
    );
    await assertFails(
      attackerCtx
        .firestore()
        .doc('competitions/evt_live/readoutReceipts/ro_attacker')
        .set({
          ...receipt,
          receiptId: 'ro_attacker',
          clientReadoutId: 'ro_attacker',
          ownerUid: 'attacker_uid',
        })
    );
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/readoutReceipts/ro_test_1')
        .update({ status: 'UNKNOWN' })
    );
    await assertSucceeds(
      raceAdminCtx.firestore().collection('competitions/evt_live/readoutReceipts').get()
    );
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/readoutReceipts/ro_test_1')
        .delete()
    );

    const station = {
      stationId: 'st_42',
      competitionId: 'evt_live',
      ownerUid: 'race_admin_1',
      stationCode: 42,
      name: 'K42',
      hardwareModel: 'SRR-USB (Air+)',
      stationFunction: 'RADIO',
      baudRate: 38400,
      extendedProtocol: true,
      batteryMv: 3500,
      firmware: '',
      lastSeenAt: '',
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await assertSucceeds(
      raceAdminCtx.firestore().doc('competitions/evt_live/stations/st_42').set(station)
    );
    await assertSucceeds(
      raceAdminCtx.firestore().collection('competitions/evt_live/stations').get()
    );
    await assertFails(
      attackerCtx.firestore().collection('competitions/evt_live/stations').get()
    );
    await assertFails(
      attackerCtx.firestore().doc('competitions/evt_live/stations/st_43').set({
        ...station,
        stationId: 'st_43',
        ownerUid: 'attacker_uid',
      })
    );

    const stationPunch = {
      punchId: 'op_test_1',
      competitionId: 'evt_live',
      ownerUid: 'race_admin_1',
      clientPunchId: 'op_test_1',
      siNumber: 8500111,
      stationCode: 42,
      punchTimeSec: 36500,
      rawHex: '',
      stationName: 'K42',
      stationFunction: 'RADIO',
      competitorId: 'cmp_1',
      runningTimeSec: 500,
      isPrewarning: false,
      createdAt: serverTimestamp(),
    };
    await assertSucceeds(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/stationPunches/op_test_1')
        .set(stationPunch)
    );
    await assertSucceeds(
      officialCtx
        .firestore()
        .doc('competitions/evt_live/stationPunches/op_official')
        .set({
          ...stationPunch,
          punchId: 'op_official',
          clientPunchId: 'op_official',
          ownerUid: 'official_uid',
          stationFunction: 'RADIO',
          createdAt: serverTimestamp(),
        })
    );
    await assertFails(
      officialCtx
        .firestore()
        .doc('competitions/evt_live/stationPunches/op_forbidden')
        .set({
          ...stationPunch,
          punchId: 'op_forbidden',
          clientPunchId: 'op_forbidden',
          ownerUid: 'official_uid',
          stationFunction: 'FINISH',
          createdAt: serverTimestamp(),
        })
    );
    await assertSucceeds(
      raceAdminCtx.firestore().collection('competitions/evt_live/stationPunches').get()
    );
    await assertSucceeds(
      readoutCtx.firestore().collection('competitions/evt_live/stationPunches').get()
    );
    await assertFails(
      officialCtx.firestore().collection('competitions/evt_live/stationPunches').get()
    );
    await assertFails(
      attackerCtx.firestore().collection('competitions/evt_live/stationPunches').get()
    );
    await assertFails(
      attackerCtx.firestore().doc('competitions/evt_live/stationPunches/op_attacker').set({
        ...stationPunch,
        punchId: 'op_attacker',
        clientPunchId: 'op_attacker',
        ownerUid: 'attacker_uid',
      })
    );
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/stationPunches/op_test_1')
        .update({ stationCode: 43 })
    );
    await assertSucceeds(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/stationPunches/op_test_1')
        .delete()
    );

    await assertSucceeds(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/siCardAssignments/8500111')
        .get()
    );
    await assertSucceeds(
      readoutCtx
        .firestore()
        .doc('competitions/evt_live/siCardAssignments/8500111')
        .get()
    );
    await assertSucceeds(
      readoutCtx
        .firestore()
        .collection('competitions/evt_live/siCardAssignments')
        .get()
    );
    await assertFails(
      officialCtx
        .firestore()
        .doc('competitions/evt_live/siCardAssignments/8500111')
        .get()
    );
    await assertFails(
      attackerCtx
        .firestore()
        .collection('competitions/evt_live/siCardAssignments')
        .get()
    );
    await assertFails(
      attackerCtx
        .firestore()
        .doc('competitions/evt_live/siCardAssignments/8500112')
        .set({
          ...siCardAssignment,
          siNumber: 8500112,
          competitorId: 'cmp_attacker',
          ownerUid: 'attacker_uid',
        })
    );
    await assertFails(
      readoutCtx
        .firestore()
        .doc('competitions/evt_live/siCardAssignments/8500111')
        .set({
          ...siCardAssignment,
          ownerUid: 'readout_uid',
        })
    );
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/siCardAssignments/8500113')
        .set({
          ...siCardAssignment,
          siNumber: 8500113,
          state: 'DUPLICATE_CONFIRMED',
          conflictReason: 'Imported duplicate',
        })
    );
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/siCardAssignments/8500114')
        .set({
          siNumber: 8500114,
          competitionId: 'evt_live',
          cardSeries: 'SI-Card 10',
          competitorId: 'cmp_valid',
          competitorDocumentId: 'cmp_valid',
          assignmentVersion: 1,
          source: 'DIRECT_ENTRY',
          ownerUid: 'race_admin_1',
          schemaVersion: 1,
          createdAt: now,
          updatedAt: now,
          status: 'ACTIVE',
        })
    );
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/siCardAssignments/8500115')
        .set({
          ...siCardAssignment,
          siNumber: 8500115,
          createdAt: new Date().toISOString(),
        })
    );
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/siCardAssignments/8500116')
        .set({
          ...siCardAssignment,
          siNumber: 8500116,
          schemaVersion: 2,
        })
    );

    // P0 Step 7: verify the paired reassignment succeeds, while independent
    // identity and assignment mutations are fenced by rules.
    const reassignmentBatch = writeBatch(raceAdminCtx.firestore());
    const competitorReassignment: DocumentData = {
      siNumber: 8500112,
      updatedAt: serverTimestamp(),
    };
    const retireOldAssignment: DocumentData = {
      state: 'RETIRED',
      assignmentVersion: 2,
      updatedAt: serverTimestamp(),
      retiredAt: serverTimestamp(),
      retirementReason: 'si_reassigned',
    };
    const newAssignment: DocumentData = {
      ...siCardAssignment,
      siNumber: 8500112,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    reassignmentBatch.update<DocumentData, DocumentData>(
      doc(raceAdminCtx.firestore(), 'competitions/evt_live/competitors/cmp_valid'),
      competitorReassignment
    );
    reassignmentBatch.update<DocumentData, DocumentData>(
      doc(raceAdminCtx.firestore(), 'competitions/evt_live/siCardAssignments/8500111'),
      retireOldAssignment
    );
    reassignmentBatch.set<DocumentData, DocumentData>(
      doc(raceAdminCtx.firestore(), 'competitions/evt_live/siCardAssignments/8500112'),
      newAssignment
    );
    await assertSucceedsWithLabel(
      reassignmentBatch.commit(),
      'Paired SI reassignment'
    );

    // An ACTIVE assignment owned by another competitor cannot be reused.
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_duplicate')
        .set({
          ...initialCompetitor,
          competitorId: 'cmp_duplicate',
          bib: 102,
          siNumber: 8500112,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
    );

    const reassignmentWithoutRetirementBatch = writeBatch(raceAdminCtx.firestore());
    reassignmentWithoutRetirementBatch.update(
      doc(raceAdminCtx.firestore(), 'competitions/evt_live/competitors/cmp_valid'),
      { siNumber: 8500113, updatedAt: serverTimestamp() }
    );
    reassignmentWithoutRetirementBatch.set(
      doc(raceAdminCtx.firestore(), 'competitions/evt_live/siCardAssignments/8500113'),
      {
        ...siCardAssignment,
        siNumber: 8500113,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }
    );
    await assertFails(reassignmentWithoutRetirementBatch.commit());

    await assertPermissionDeniedWithoutExpressionLimit(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_valid')
        .update({ siNumber: 8500113, updatedAt: serverTimestamp() }),
      'Unpaired direct SI-number update'
    );
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_valid')
        .update({ cardSeries: 'SI-Card 11', updatedAt: serverTimestamp() })
    );
    const cardSeriesBatch = writeBatch(raceAdminCtx.firestore());
    cardSeriesBatch.update(
      doc(raceAdminCtx.firestore(), 'competitions/evt_live/competitors/cmp_valid'),
      { cardSeries: 'SI-Card 11', updatedAt: serverTimestamp() }
    );
    cardSeriesBatch.update(
      doc(raceAdminCtx.firestore(), 'competitions/evt_live/siCardAssignments/8500112'),
      {
        cardSeries: 'SI-Card 11',
        assignmentVersion: 2,
        updatedAt: serverTimestamp(),
      }
    );
    await assertSucceeds(cardSeriesBatch.commit());
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/siCardAssignments/8500112')
        .update({
          state: 'RETIRED',
          assignmentVersion: 3,
          updatedAt: serverTimestamp(),
          retiredAt: serverTimestamp(),
          retirementReason: 'manual_rule_test',
        })
    );
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/siCardAssignments/8500112')
        .update({
          cardSeries: 'SI-Card 11',
          assignmentVersion: 3,
          updatedAt: serverTimestamp(),
        })
    );

    // Mismatched assignment identity is schema-valid but cannot be committed
    // without a matching competitor mutation.
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/siCardAssignments/8500117')
        .set({
          ...siCardAssignment,
          siNumber: 8500117,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
    );
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/siCardAssignments/8500117')
        .delete()
    );

    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/competitors/cmp_valid')
        .delete()
    );
    const retirementBatch = writeBatch(raceAdminCtx.firestore());
    retirementBatch.set(
      doc(
        raceAdminCtx.firestore(),
        'competitions/evt_live/competitorDeletionAudits/cmp_valid'
      ),
      {
        auditId: 'cmp_valid',
        competitionId: 'evt_live',
        competitorId: 'cmp_valid',
        competitorName: 'Test Löpare',
        actorUid: 'race_admin_1',
        reasonCode: 'DUPLICATE_REGISTRATION',
        reason: 'Dublettregistrering',
        createdAt: serverTimestamp(),
      }
    );
    retirementBatch.delete(
      doc(raceAdminCtx.firestore(), 'competitions/evt_live/competitors/cmp_valid')
    );
    retirementBatch.update(
      doc(raceAdminCtx.firestore(), 'competitions/evt_live/siCardAssignments/8500112'),
      {
        state: 'RETIRED',
        assignmentVersion: 2,
        updatedAt: serverTimestamp(),
        retiredAt: serverTimestamp(),
        retirementReason: 'competitor_deleted',
      }
    );
    await assertSucceeds(retirementBatch.commit());
    await assertFails(
      raceAdminCtx
        .firestore()
        .doc('competitions/evt_live/siCardAssignments/8500112')
        .delete()
    );
  } finally {
    await testEnv.cleanup();
  }
}

export async function runCompetitorDeletionRulesSuite(): Promise<void> {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const testEnv = await initializeTestEnvironment({
    projectId: 'demo-passersi-competitor-deletion-test',
    firestore: { rules },
  });

  try {
    await testEnv.clearFirestore();
    const now = new Date();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await db.doc('admins/deletion_admin').set({
        uid: 'deletion_admin',
        role: 'RACE_ADMIN',
      });
      await db.doc('competitions/evt_deletion').set({
        competitionId: 'evt_deletion',
        ownerUid: 'deletion_admin',
        status: 'LIVE',
      });
      await db.doc('competitions/evt_deletion/competitors/cmp_deletion').set({
        competitorId: 'cmp_deletion',
        competitionId: 'evt_deletion',
        ownerUid: 'deletion_admin',
        fullName: 'Deletion Test Runner',
      });
    });

    const adminDb = testEnv
      .authenticatedContext('deletion_admin', { email_verified: true })
      .firestore();
    const competitorRef = doc(
      adminDb,
      'competitions/evt_deletion/competitors/cmp_deletion'
    );
    const auditRef = doc(
      adminDb,
      'competitions/evt_deletion/competitorDeletionAudits/cmp_deletion'
    );

    await assertFails(deleteDoc(competitorRef));
    await assertFails(
      setDoc(auditRef, {
        auditId: 'cmp_deletion',
        competitionId: 'evt_deletion',
        competitorId: 'cmp_deletion',
        competitorName: 'Deletion Test Runner',
        actorUid: 'deletion_admin',
        reasonCode: 'TEST_DATA',
        reason: 'Testdata',
        createdAt: serverTimestamp(),
      })
    );

    const auditWithoutReasonBatch = writeBatch(adminDb);
    auditWithoutReasonBatch.set(auditRef, {
      auditId: 'cmp_deletion',
      competitionId: 'evt_deletion',
      competitorId: 'cmp_deletion',
      competitorName: 'Deletion Test Runner',
      actorUid: 'deletion_admin',
      reasonCode: 'TEST_DATA',
      createdAt: serverTimestamp(),
    });
    auditWithoutReasonBatch.delete(competitorRef);
    await assertFails(auditWithoutReasonBatch.commit());

    const deletionBatch = writeBatch(adminDb);
    deletionBatch.set(auditRef, {
      auditId: 'cmp_deletion',
      competitionId: 'evt_deletion',
      competitorId: 'cmp_deletion',
      competitorName: 'Deletion Test Runner',
      actorUid: 'deletion_admin',
      reasonCode: 'TEST_DATA',
      reason: 'Testdata',
      createdAt: serverTimestamp(),
    });
    deletionBatch.delete(competitorRef);
    await assertSucceeds(deletionBatch.commit());
    await assertFails(deleteDoc(auditRef));
  } finally {
    await testEnv.cleanup();
  }
}

export async function runPublicProjectionRulesSuite(): Promise<void> {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const testEnv = await initializeTestEnvironment({
    projectId: 'demo-passersi-public-projection-test',
    firestore: { rules },
  });

  try {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc('admins/projection_admin').set({
        uid: 'projection_admin',
      });
      await ctx.firestore().doc('competitions/evt_projection').set({
        competitionId: 'evt_projection',
      });
      await ctx.firestore().doc('roleAssignments/projection_forest').set({
        uid: 'projection_forest',
        role: 'FOREST',
      });
      await ctx
        .firestore()
        .doc('competitions/evt_projection/competitors/cmp_projection')
        .set({
          competitorId: 'cmp_projection',
          competitionId: 'evt_projection',
          bib: 14,
          fullName: 'Safe Runner',
          club: 'Safe Club',
          classId: 'class_1',
          siNumber: 12345678,
          cardSeries: 'SI-Card 10',
          isRentalCard: false,
          rentalReturned: false,
          status: 'IN_FOREST',
          allocatedStartSec: 36000,
          checkTimeSec: -1,
          startTimeSec: 36005,
          finishTimeSec: -1,
          manualFinishTimeSec: -1,
          runningTimeSec: -1,
          readoutAtIso: '',
          punchCodes: [],
          punchTimes: [],
          ownerUid: 'projection_owner',
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      await ctx
        .firestore()
        .doc('competitions/evt_projection/publicMetadata/summary')
        .set({
          competition: {
            id: 'evt_projection',
            status: 'LIVE',
            name: 'Projection Test',
          },
          radioControls: [],
          emergency: {
            brokenControls: [],
            controlTimeOffsets: {},
          },
          updatedAt: new Date(),
        });
    });

    const publicCtx = testEnv.authenticatedContext('public_viewer', {
      email: 'viewer@example.com',
      email_verified: true,
    });
    const adminCtx = testEnv.authenticatedContext('projection_admin', {
      email: 'admin@example.com',
      email_verified: true,
    });
    const forestCtx = testEnv.authenticatedContext('projection_forest', {
      email: 'forest@example.com',
      email_verified: true,
    });

    await assertFails(
      publicCtx
        .firestore()
        .doc('competitions/evt_projection/competitors/cmp_projection')
        .get()
    );
    await assertFails(
      publicCtx
        .firestore()
        .doc('competitions/evt_projection/stations/station_1')
        .get()
    );
    await assertFails(
      publicCtx
        .firestore()
        .doc('competitions/evt_projection/stationPunches/punch_1')
        .get()
    );
    await assertSucceeds(
      publicCtx
        .firestore()
        .doc('competitions/evt_projection/publicResults/cmp_projection')
        .get()
    );
    await assertSucceeds(
      publicCtx
        .firestore()
        .doc('competitions/evt_projection/publicMetadata/summary')
        .get()
    );

    const projectionRef = adminCtx
      .firestore()
      .doc('competitions/evt_projection/publicResults/cmp_projection');
    await assertSucceeds(
      projectionRef.set({
        competitionId: 'evt_projection',
        competitorId: 'cmp_projection',
        bib: 14,
        fullName: 'Safe Runner',
        club: 'Safe Club',
        classId: 'class_1',
        status: 'IN_FOREST',
        allocatedStartSec: 36000,
        startTimeSec: 36005,
        finishTimeSec: -1,
        runningTimeSec: -1,
        radioSplits: [],
        courseSplits: [{
          order: 1,
          controlCode: 31,
          status: 'OK',
          legSec: 90,
          cumulativeSec: 90,
        }],
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      projectionRef.update({
        status: 'OK',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      projectionRef.update({
        siNumber: 12345678,
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      projectionRef.update({
        courseSplits: [{
          order: 1,
          controlCode: 31,
          status: 'OK',
          legSec: 90,
          cumulativeSec: 90,
          punchTimeSec: 36100,
        }],
        updatedAt: serverTimestamp(),
      })
    );
    const forestProjectionRef = forestCtx
      .firestore()
      .doc('competitions/evt_projection/publicResults/cmp_projection');
    await assertSucceeds(
      updateDoc(
        forestCtx
          .firestore()
          .doc('competitions/evt_projection/competitors/cmp_projection'),
        {
          status: 'OK',
          finishTimeSec: 37200,
          manualFinishTimeSec: 37200,
          runningTimeSec: 1195,
          updatedAt: serverTimestamp(),
        }
      )
    );

    await assertSucceeds(
      updateDoc(forestProjectionRef, {
        status: 'OK',
        finishTimeSec: 37200,
        runningTimeSec: 1195,
        updatedAt: serverTimestamp(),
      })
    );

    await assertSucceeds(
      adminCtx
        .firestore()
        .doc('competitions/evt_projection/publicMetadata/summary')
        .set({
          competition: {
            id: 'evt_projection',
            status: 'LIVE',
            name: 'Projection Test',
          },
          radioControls: [],
          emergency: {
            brokenControls: [],
            controlTimeOffsets: {},
          },
          updatedAt: serverTimestamp(),
        })
    );
  } finally {
    await testEnv.cleanup();
  }
}

export async function runLogicalReadoutKeyRulesSuite(): Promise<void> {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const testEnv = await initializeTestEnvironment({
    projectId: 'demo-passersi-logical-readout-key-rules-test',
    firestore: { rules },
  });

  try {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await db.doc('competitions/evt_key_rules').set({
        competitionId: 'evt_key_rules',
        ownerUid: 'key_admin',
        status: 'LIVE',
      });
      await db.doc('roleAssignments/key_readout').set({
        uid: 'key_readout',
        role: 'READOUT',
      });
      await db.doc('competitions/evt_key_rules/readoutReceipts/ro_key_rules').set({
        receiptId: 'ro_key_rules',
        competitionId: 'evt_key_rules',
        ownerUid: 'key_readout',
        clientReadoutId: 'ro_key_rules',
        siNumber: 9150186,
        cardSeries: 'SI-Card 11',
        stationCode: 1,
        checkTimeSec: -1,
        startTimeSec: 36000,
        finishTimeSec: 40000,
        punchCodes: [31],
        punchTimes: [37000],
        rawHex: '010203',
        status: 'PROCESSED',
        competitorId: 'cmp_key_rules',
        currentCompetitorId: 'cmp_key_rules',
        createdAt: serverTimestamp(),
      });
      await db
        .doc('competitions/evt_key_rules/readoutReceipts/ro_unknown_admin')
        .set({
          receiptId: 'ro_unknown_admin',
          competitionId: 'evt_key_rules',
          ownerUid: 'key_readout',
          clientReadoutId: 'ro_unknown_admin',
          siNumber: 9150186,
          cardSeries: 'SI-Card 11',
          stationCode: 1,
          checkTimeSec: -1,
          startTimeSec: 36000,
          finishTimeSec: 40000,
          punchCodes: [31],
          punchTimes: [37000],
          rawHex: '010203',
          status: 'UNKNOWN',
          competitorId: '',
          createdAt: serverTimestamp(),
        });
    });

    const ordinaryCtx = testEnv.authenticatedContext('ordinary_user', {
      email: 'ordinary@example.com',
      email_verified: true,
    });
    const readoutCtx = testEnv.authenticatedContext('key_readout', {
      email: 'readout@example.com',
      email_verified: true,
    });
    const keyPath =
      'competitions/evt_key_rules/logicalReadoutKeys/sha256_' +
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const keyRef = doc(ordinaryCtx.firestore(), keyPath);

    await assertFails(
      setDoc(keyRef, {
        keyHash: 'sha256_' +
          'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        clientReadoutId: 'ro_key_rules',
        competitorId: 'cmp_key_rules',
        currentCompetitorId: 'cmp_key_rules',
        siNumber: 9150186,
        createdAt: serverTimestamp(),
        schemaVersion: 1,
      })
    );
    await assertFails(
      ordinaryCtx.firestore().doc(keyPath).get()
    );
    await assertSucceeds(
      readoutCtx
        .firestore()
        .doc('competitions/evt_key_rules/readoutReceipts/ro_key_rules')
        .get()
    );
    await assertSucceeds(
      readoutCtx
        .firestore()
        .doc('competitions/evt_key_rules/readoutReceipts/ro_unknown_admin')
        .get()
    );
    await assertFails(
      ordinaryCtx
        .firestore()
        .doc('competitions/evt_key_rules/readoutReceipts/ro_unknown_admin')
        .get()
    );
    await assertFails(
      readoutCtx
        .firestore()
        .doc('competitions/evt_key_rules/readoutReceipts/ro_unknown_client')
        .set({
          receiptId: 'ro_unknown_client',
          competitionId: 'evt_key_rules',
          ownerUid: 'key_readout',
          clientReadoutId: 'ro_unknown_client',
          siNumber: 9150186,
          cardSeries: 'SI-Card 11',
          stationCode: 1,
          checkTimeSec: -1,
          startTimeSec: 36000,
          finishTimeSec: 40000,
          punchCodes: [31],
          punchTimes: [37000],
          rawHex: '010203',
          status: 'UNKNOWN',
          competitorId: '',
          createdAt: serverTimestamp(),
        })
    );
    await assertFails(
      readoutCtx
        .firestore()
        .doc('competitions/evt_key_rules/readoutReceipts/ro_unknown_admin')
        .update({ status: 'PROCESSED' })
    );

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc(keyPath).set({
        keyHash: 'sha256_' +
          'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        clientReadoutId: 'ro_key_rules',
        competitorId: 'cmp_key_rules',
        currentCompetitorId: 'cmp_key_rules',
        siNumber: 9150186,
        createdAt: serverTimestamp(),
        schemaVersion: 1,
      });
    });
  } finally {
    await testEnv.cleanup();
  }
}
