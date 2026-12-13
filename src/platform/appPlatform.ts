import { Capacitor } from '@capacitor/core';

export type AppPlatform = 'browser' | 'android' | 'ios-native';

export function detectAppPlatform(
  platform: string,
  isNativePlatform: boolean
): AppPlatform {
  if (!isNativePlatform) return 'browser';
  if (platform === 'ios') return 'ios-native';
  if (platform === 'android') return 'android';
  return 'browser';
}

export const appPlatform = detectAppPlatform(
  Capacitor.getPlatform(),
  Capacitor.isNativePlatform()
);
