import { describe, expect, it } from 'vitest';
import {
  calculateSkinkloppetDiff,
  sortSkinkloppetResults,
} from './skinkloppetScoring';
import {
  formatDurationMmSs,
  parseDurationToSeconds,
} from '../services/sportidentProtocol';

describe('Skinkloppet scoring', () => {
  it('parses and formats entered guessed durations', () => {
    expect(parseDurationToSeconds('51:30')).toBe(3090);
    expect(parseDurationToSeconds('1:51:30')).toBe(6690);
    expect(formatDurationMmSs(3090)).toBe('51:30');
  });
  it('uses absolute difference regardless of whether the guess is too high or too low', () => {
    expect(calculateSkinkloppetDiff(3090, 3280)).toBe(190);
    expect(calculateSkinkloppetDiff(2700, 2220)).toBe(480);
  });

  it('ranks the smallest difference first', () => {
    const runners = [
      { id: 'runner-b', guessed: 2700, actual: 2220 },
      { id: 'runner-a', guessed: 3090, actual: 3280 },
    ];

    expect(
      sortSkinkloppetResults(
        runners,
        (runner) => runner.guessed,
        (runner) => runner.actual
      ).map((runner) => runner.id)
    ).toEqual(['runner-a', 'runner-b']);
  });

  it('places missing guesses or results after complete entries', () => {
    expect(
      sortSkinkloppetResults(
        [
          { id: 'missing', guessed: null, actual: 3000 },
          { id: 'winner', guessed: 3000, actual: 3000 },
        ],
        (runner) => runner.guessed,
        (runner) => runner.actual
      ).map((runner) => runner.id)
    ).toEqual(['winner', 'missing']);
  });
});
