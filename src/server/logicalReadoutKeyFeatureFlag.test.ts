import { describe, expect, it } from 'vitest';
import { isAtomicLogicalReadoutKeysEnabled } from './logicalReadoutKeyFeatureFlag';

describe('atomic logical readout key feature flag', () => {
  it('remains disabled when unset or set to false', () => {
    expect(isAtomicLogicalReadoutKeysEnabled({})).toBe(false);
    expect(
      isAtomicLogicalReadoutKeysEnabled({
        ENABLE_ATOMIC_LOGICAL_READOUT_KEYS: 'false',
      } as NodeJS.ProcessEnv)
    ).toBe(false);
  });

  it('enables only for the explicit true value', () => {
    expect(
      isAtomicLogicalReadoutKeysEnabled({
        ENABLE_ATOMIC_LOGICAL_READOUT_KEYS: 'true',
      } as NodeJS.ProcessEnv)
    ).toBe(true);
    expect(
      isAtomicLogicalReadoutKeysEnabled({
        ENABLE_ATOMIC_LOGICAL_READOUT_KEYS: '1',
      } as NodeJS.ProcessEnv)
    ).toBe(false);
  });
});
