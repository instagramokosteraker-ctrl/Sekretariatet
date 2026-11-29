import { describe, expect, it } from 'vitest';
import { getForestSafetyStartCheckLabel } from './ForestSafetyView';

describe('getForestSafetyStartCheckLabel', () => {
  it('uses allocated start instead of check time for an in-forest runner without a punch start', () => {
    expect(
      getForestSafetyStartCheckLabel({
        effectiveStatus: 'IN_FOREST',
        startTimeSec: null,
        allocatedStartSec: 17 * 3600 + 34 * 60,
        checkTimeSec: 15 * 3600 + 51 * 60 + 3,
      })
    ).toBe('Start 17:34:00');
  });

  it('shows check time for a runner who has not started yet', () => {
    expect(
      getForestSafetyStartCheckLabel({
        effectiveStatus: 'CHECKED',
        startTimeSec: null,
        allocatedStartSec: 17 * 3600 + 34 * 60,
        checkTimeSec: 15 * 3600 + 51 * 60 + 3,
      })
    ).toBe('Check 15:51:03');
  });
});
