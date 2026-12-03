import { describe, expect, it } from 'vitest';
import type { CompetitionMeta } from '../types/sportident';
import {
  getCompetitionStartTimestamp,
  getEffectiveCompetitionStatus,
} from './competitionLifecycle';

const competition: CompetitionMeta = {
  id: 'event-1',
  name: 'Testtävling',
  organizer: 'Testklubb',
  status: 'UPCOMING',
  statusOverride: false,
  date: '2026-12-03',
  zeroTimeStr: '18:30:00',
  zeroTimeSec: 18 * 3600 + 30 * 60,
};

describe('competition lifecycle status', () => {
  it('switches from upcoming to live at nolltid in Stockholm time', () => {
    const start = getCompetitionStartTimestamp(competition);
    expect(start).not.toBeNull();
    expect(getEffectiveCompetitionStatus(competition, start! - 1)).toBe(
      'UPCOMING'
    );
    expect(getEffectiveCompetitionStatus(competition, start!)).toBe('LIVE');
  });

  it('keeps an administrator override and completed status unchanged', () => {
    const start = getCompetitionStartTimestamp(competition)!;
    expect(
      getEffectiveCompetitionStatus(
        { ...competition, statusOverride: true },
        start
      )
    ).toBe('UPCOMING');
    expect(
      getEffectiveCompetitionStatus(
        { ...competition, status: 'COMPLETED', statusOverride: false },
        start - 1
      )
    ).toBe('COMPLETED');
  });

  it('does not revert an already live event before nolltid', () => {
    expect(
      getEffectiveCompetitionStatus(
        { ...competition, status: 'LIVE' },
        getCompetitionStartTimestamp(competition)! - 1
      )
    ).toBe('LIVE');
  });

  it('falls back to the stored status when the scheduled time is invalid', () => {
    expect(
      getEffectiveCompetitionStatus(
        { ...competition, date: 'not-a-date', zeroTimeStr: '18:30' },
        Date.now()
      )
    ).toBe('UPCOMING');
  });
});
