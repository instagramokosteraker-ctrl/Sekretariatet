import { describe, expect, it } from 'vitest';
import {
  createLogicalReadoutKeyHash,
  isLogicalReadoutKeyDocument,
  isLogicalReadoutKeyHash,
  LOGICAL_READOUT_KEY_SCHEMA_VERSION,
  resolveLogicalReadoutOwnerScope,
  type LogicalReadoutKeyInput,
} from './logicalReadoutKey';

const input: LogicalReadoutKeyInput = {
  competitionId: 'evt_1',
  currentCompetitorId: 'cmp_current',
  competitorId: 'cmp_original',
  siNumber: 9150186,
  cardSeries: 'SI-Card 11',
  checkTimeSec: -1,
  startTimeSec: 36000,
  finishTimeSec: 40000,
  punchCodes: [31, 32],
  punchTimes: [37000, 38000],
};

describe('logical readout key primitives', () => {
  it('creates a deterministic key hash', async () => {
    const first = await createLogicalReadoutKeyHash(input);
    const second = await createLogicalReadoutKeyHash(input);

    expect(first).toBe(second);
    expect(isLogicalReadoutKeyHash(first)).toBe(true);
  });

  it('changes the key for competition, owner, SI number, and payload', async () => {
    const base = await createLogicalReadoutKeyHash(input);

    await expect(
      createLogicalReadoutKeyHash({ ...input, competitionId: 'evt_2' })
    ).resolves.not.toBe(base);
    await expect(
      createLogicalReadoutKeyHash({
        ...input,
        currentCompetitorId: 'cmp_other',
      })
    ).resolves.not.toBe(base);
    await expect(
      createLogicalReadoutKeyHash({ ...input, siNumber: 9150187 })
    ).resolves.not.toBe(base);
    await expect(
      createLogicalReadoutKeyHash({
        ...input,
        punchTimes: [37000, 38001],
      })
    ).resolves.not.toBe(base);
  });

  it('uses current owner before original owner', () => {
    expect(resolveLogicalReadoutOwnerScope(input)).toEqual({
      owner: 'cmp_current',
      actorUid: null,
    });
  });

  it('falls back to original owner for malformed current owner', () => {
    expect(
      resolveLogicalReadoutOwnerScope({
        ...input,
        currentCompetitorId: 'invalid owner',
      })
    ).toEqual({
      owner: 'cmp_original',
      actorUid: null,
    });
  });

  it('requires actorUid for an unowned key scope', () => {
    expect(() =>
      resolveLogicalReadoutOwnerScope({
        ...input,
        currentCompetitorId: '',
        competitorId: '',
      })
    ).toThrow(/actorUid/);
    expect(
      resolveLogicalReadoutOwnerScope({
        ...input,
        currentCompetitorId: '',
        competitorId: '',
        actorUid: 'actor-1',
      })
    ).toEqual({
      owner: '<UNOWNED>',
      actorUid: 'actor-1',
    });
  });

  it('uses actorUid only for unowned key scope', async () => {
    const unowned = {
      ...input,
      currentCompetitorId: '',
      competitorId: '',
    };
    const actorOne = await createLogicalReadoutKeyHash({
      ...unowned,
      actorUid: 'actor-1',
    });
    const actorTwo = await createLogicalReadoutKeyHash({
      ...unowned,
      actorUid: 'actor-2',
    });
    expect(actorOne).not.toBe(actorTwo);

    const ownedOne = await createLogicalReadoutKeyHash({
      ...input,
      actorUid: 'actor-1',
    });
    const ownedTwo = await createLogicalReadoutKeyHash({
      ...input,
      actorUid: 'actor-2',
    });
    expect(ownedOne).toBe(ownedTwo);
  });

  it('validates the proposed key document schema', () => {
    expect(
      isLogicalReadoutKeyDocument({
        keyHash: 'sha256:' + 'a'.repeat(64),
        clientReadoutId: 'ro_1',
        competitorId: 'cmp_current',
        currentCompetitorId: 'cmp_current',
        siNumber: 9150186,
        createdAt: new Date(),
        schemaVersion: LOGICAL_READOUT_KEY_SCHEMA_VERSION,
      })
    ).toBe(true);
    expect(
      isLogicalReadoutKeyDocument({
        keyHash: 'invalid',
        clientReadoutId: 'ro_1',
        competitorId: '',
        currentCompetitorId: '',
        siNumber: 9150186,
        createdAt: new Date(),
        schemaVersion: LOGICAL_READOUT_KEY_SCHEMA_VERSION,
      })
    ).toBe(false);
    expect(
      isLogicalReadoutKeyDocument({
        keyHash: 'sha256:' + 'b'.repeat(64),
        clientReadoutId: 'ro_unowned',
        competitorId: '',
        currentCompetitorId: '',
        siNumber: 9150186,
        actorUid: 'actor-1',
        createdAt: new Date(),
        schemaVersion: LOGICAL_READOUT_KEY_SCHEMA_VERSION,
      })
    ).toBe(true);
    expect(
      isLogicalReadoutKeyDocument({
        keyHash: 'sha256:' + 'c'.repeat(64),
        clientReadoutId: 'ro_unowned',
        competitorId: '',
        currentCompetitorId: '',
        siNumber: 9150186,
        createdAt: new Date(),
        schemaVersion: LOGICAL_READOUT_KEY_SCHEMA_VERSION,
      })
    ).toBe(false);
  });
});
