import { describe, expect, it } from 'vitest';
import type { CompetitionMeta, Competitor } from '../types/sportident';
import {
  getCompetitionClockTimestamp,
  getCurrentCompetitionClockTimestamp,
  getEffectiveRunnerStatus,
  getScheduledStartTimestamp,
  transitionStartCorralStatus,
  withEffectiveStatus,
} from './effectiveRunnerStatus';

const competition: Pick<CompetitionMeta, 'date' | 'status'> = {
  date: '2026-01-15',
  status: 'LIVE',
};

function makeCompetitor(status: Competitor['status'] = 'CHECKED'): Competitor {
  return {
    id: 'runner-1',
    bib: 1,
    fullName: 'Test Runner',
    club: 'Klubb',
    classId: 'class-1',
    siNumber: 12345,
    cardSeries: 'SI-Card 10',
    isRentalCard: false,
    rentalReturned: false,
    status,
    allocatedStartSec: 10 * 3600,
    checkTimeSec: null,
    startTimeSec: null,
    finishTimeSec: null,
    runningTimeSec: null,
    lastSeenControl: null,
    lastSeenTimeSec: null,
    readoutAt: null,
    radioSplits: [],
    cardPunches: [],
    validation: null,
  };
}

describe('effective runner status', () => {
  const scheduledStart = getScheduledStartTimestamp(
    competition.date,
    10 * 3600
  )!;

  it('resolves allocated starts using Stockholm summer time', () => {
    expect(getScheduledStartTimestamp('2026-07-15', 10 * 3600)).toBe(
      Date.parse('2026-07-15T08:00:00Z')
    );
  });

  it('uses the Start clock on the competition date when the host date is later', () => {
    const competitionDate = '2026-11-26';
    const startSec = 17 * 3600 + 34 * 60;
    const activeClockSec = 17 * 3600 + 32 * 60 + 28;
    const hostNowMs = Date.parse('2026-11-28T16:32:28Z');
    const competitionClockNowMs = getCompetitionClockTimestamp(
      competitionDate,
      activeClockSec,
      hostNowMs
    );

    expect(hostNowMs).toBeGreaterThan(
      getScheduledStartTimestamp(competitionDate, startSec)!
    );
    expect(
      getEffectiveRunnerStatus(
        { ...makeCompetitor(), allocatedStartSec: startSec },
        { ...competition, date: competitionDate },
        competitionClockNowMs
      )
    ).toBe('CHECKED');
  });

  it('uses the current Stockholm clock on the competition date', () => {
    const hostNowMs = Date.parse('2026-01-17T08:59:59Z');
    const competitionClockNowMs = getCurrentCompetitionClockTimestamp(
      competition.date,
      hostNowMs
    );

    expect(competitionClockNowMs).toBe(Date.parse('2026-01-15T08:59:59Z'));
    expect(
      getEffectiveRunnerStatus(
        makeCompetitor(),
        competition,
        competitionClockNowMs
      )
    ).toBe('CHECKED');
    expect(
      getEffectiveRunnerStatus(
        makeCompetitor(),
        competition,
        getCurrentCompetitionClockTimestamp(
          competition.date,
          Date.parse('2026-01-17T09:00:00Z')
        )
      )
    ).toBe('IN_FOREST');
  });

  it('keeps a checked runner checked before the allocated start', () => {
    expect(
      getEffectiveRunnerStatus(makeCompetitor(), competition, scheduledStart - 1000)
    ).toBe('CHECKED');
  });

  it('moves a runner to checked for a check action, not directly to in-forest', () => {
    expect(transitionStartCorralStatus('REGISTERED', 'CHECK')).toBe('CHECKED');
    expect(transitionStartCorralStatus('CHECKED', 'CHECK')).toBe('CHECKED');
  });

  it('derives in-forest status at the allocated start boundary', () => {
    expect(
      getEffectiveRunnerStatus(makeCompetitor(), competition, scheduledStart)
    ).toBe('IN_FOREST');
  });

  it('immediately derives in-forest status for a check after the allocated start', () => {
    const checkedRunner = makeCompetitor('CHECKED');
    expect(
      getEffectiveRunnerStatus(checkedRunner, competition, scheduledStart + 1000)
    ).toBe('IN_FOREST');
  });

  it('leaves a registered runner unchanged after its allocated start', () => {
    expect(
      getEffectiveRunnerStatus(
        makeCompetitor('REGISTERED'),
        competition,
        scheduledStart + 1000
      )
    ).toBe('REGISTERED');
  });

  it('does not transition an unchecked runner when another runner is checked', () => {
    const checked = withEffectiveStatus(
      makeCompetitor('CHECKED'),
      competition,
      scheduledStart + 1000
    );
    const unchecked = withEffectiveStatus(
      { ...makeCompetitor('REGISTERED'), id: 'runner-2' },
      competition,
      scheduledStart + 1000
    );

    expect(checked.effectiveStatus).toBe('IN_FOREST');
    expect(unchecked.effectiveStatus).toBe('REGISTERED');
  });

  it('moves a checked runner to in-forest on a start punch', () => {
    expect(transitionStartCorralStatus('CHECKED', 'START_PUNCH')).toBe('IN_FOREST');
    expect(transitionStartCorralStatus('REGISTERED', 'START_PUNCH')).toBe('IN_FOREST');
  });

  it('uses the stored status for completed competitions', () => {
    expect(
      getEffectiveRunnerStatus(
        makeCompetitor(),
        { ...competition, status: 'COMPLETED' },
        scheduledStart + 1000
      )
    ).toBe('CHECKED');
  });

  it('does not transition a checked runner without an allocated start', () => {
    const competitor = { ...makeCompetitor(), allocatedStartSec: null };
    expect(
      getEffectiveRunnerStatus(competitor, competition, scheduledStart + 1000)
    ).toBe('CHECKED');
  });

  it('does not mutate the competitor or persist the derived status', () => {
    const competitor = makeCompetitor();
    const original = { ...competitor };
    const projected = withEffectiveStatus(
      competitor,
      competition,
      scheduledStart + 1000
    );

    expect(projected.effectiveStatus).toBe('IN_FOREST');
    expect(projected.status).toBe('CHECKED');
    expect(competitor).toEqual(original);
  });
});
