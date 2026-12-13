import { describe, expect, it } from 'vitest';
import { detectAppPlatform } from './appPlatform';

describe('app platform detection', () => {
  it('identifies web runtimes as browser', () => {
    expect(detectAppPlatform('web', false)).toBe('browser');
    expect(detectAppPlatform('ios', false)).toBe('browser');
  });

  it('identifies native iOS and Android runtimes', () => {
    expect(detectAppPlatform('ios', true)).toBe('ios-native');
    expect(detectAppPlatform('android', true)).toBe('android');
  });

  it('falls back to browser for unknown platforms', () => {
    expect(detectAppPlatform('custom', true)).toBe('browser');
  });
});
