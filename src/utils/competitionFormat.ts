import type { CompetitionFormat } from '../types/sportident';

export function decodeCompetitionFormat(value: unknown): CompetitionFormat {
  if (value === 'ROGAINING' || value === 'SKINKLOPPET') return value;
  return 'ORIENTEERING';
}
