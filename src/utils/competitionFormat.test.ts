import { describe, expect, it } from 'vitest';
import { decodeCompetitionFormat } from './competitionFormat';

describe('decodeCompetitionFormat', () => {
  it('preserves each supported competition format', () => {
    expect(decodeCompetitionFormat('ORIENTEERING')).toBe('ORIENTEERING');
    expect(decodeCompetitionFormat('ROGAINING')).toBe('ROGAINING');
    expect(decodeCompetitionFormat('SKINKLOPPET')).toBe('SKINKLOPPET');
  });

  it('defaults unknown values to orienteering', () => {
    expect(decodeCompetitionFormat('UNKNOWN')).toBe('ORIENTEERING');
    expect(decodeCompetitionFormat(null)).toBe('ORIENTEERING');
  });
});
