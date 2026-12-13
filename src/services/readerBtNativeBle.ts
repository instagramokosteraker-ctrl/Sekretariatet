import type { PluginListenerHandle } from '@capacitor/core';

export interface ReaderBtNativeBleDevice {
  deviceId: string;
  name: string | null;
}

export interface ReaderBtNativeBleNotification {
  deviceId: string;
  serviceUuid: string;
  characteristicUuid: string;
  value: number[];
}

export interface ReaderBtNativeBlePlugin {
  isAvailable(): Promise<{ available: boolean }>;
  connect(options: {
    namePrefix: string;
    serviceUuids: string[];
  }): Promise<ReaderBtNativeBleDevice>;
  startNotifications(options: {
    deviceId: string;
    serviceUuid: string;
    characteristicUuid: string;
  }): Promise<void>;
  write(options: {
    deviceId: string;
    serviceUuid: string;
    characteristicUuid: string;
    value: number[];
    withResponse: boolean;
  }): Promise<void>;
  disconnect(options: { deviceId: string }): Promise<void>;
  addListener(
    eventName: 'notification',
    listener: (notification: ReaderBtNativeBleNotification) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'disconnected',
    listener: (event: { deviceId: string }) => void
  ): Promise<PluginListenerHandle>;
}
