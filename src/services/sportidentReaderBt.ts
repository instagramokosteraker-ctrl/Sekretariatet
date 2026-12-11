import { inferCardSeries } from './sportidentProtocol';
import type { SICardSeries } from '../types/sportident';

export interface ReaderBtConnectionStatus {
  supported: boolean;
  connected: boolean;
  connecting: boolean;
  readerLabel: string | null;
  error: string | null;
}

export interface BluetoothCharacteristicLike extends EventTarget {
  readonly value?: DataView | null;
  startNotifications(): Promise<unknown>;
  writeValueWithResponse(data: Uint8Array<ArrayBuffer>): Promise<void>;
}

interface BluetoothServiceLike {
  getCharacteristic(uuid: string): Promise<BluetoothCharacteristicLike>;
}

interface BluetoothServerLike {
  readonly connected: boolean;
  connect(): Promise<BluetoothServerLike>;
  disconnect(): void;
  getPrimaryService(uuid: string): Promise<BluetoothServiceLike>;
}

export interface BluetoothDeviceLike extends EventTarget {
  readonly name?: string;
  readonly gatt?: BluetoothServerLike;
}

export interface BluetoothLike {
  requestDevice(options: {
    filters: readonly {
      readonly namePrefix?: string;
      readonly services?: readonly string[];
    }[];
    optionalServices: readonly string[];
  }): Promise<BluetoothDeviceLike>;
}

type StatusCallback = (status: ReaderBtConnectionStatus) => void;
type RegistrationCardCallback = (siNumber: number, cardSeries: SICardSeries) => void;

const READER_BT_NAME_PREFIX = 'Reader BT';
const READER_BT_SERVICE_MAIN = 'bd510001-6aec-4628-a146-f3e95bc49e62';
const READER_BT_COMMAND = 'bd510003-6aec-4628-a146-f3e95bc49e62';
const READER_BT_SERVICE_CARDS = 'bd510011-6aec-4628-a146-f3e95bc49e62';
const READER_BT_EVENTS = 'bd510012-6aec-4628-a146-f3e95bc49e62';
const READER_BT_START_READOUT = Uint8Array.of(0x0f, 0x01, 0x01, 0x00, 0x01);

const MESSAGE_HEADER_LENGTH = 4;

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>> 0
  );
}

export function parseReaderBtCardState(
  bytes: Uint8Array
): { cardNumber: number; inserted: boolean } | null {
  if (
    bytes.length < MESSAGE_HEADER_LENGTH + 5 ||
    bytes[0] !== 0x01 ||
    bytes[1] !== 0x11
  ) {
    return null;
  }

  const payloadLength =
    bytes[2] | (bytes[3] << 8);
  if (payloadLength < 5 || bytes.length < MESSAGE_HEADER_LENGTH + payloadLength) {
    return null;
  }

  return {
    cardNumber: readUint32LE(bytes, MESSAGE_HEADER_LENGTH),
    inserted: bytes[MESSAGE_HEADER_LENGTH + 4] === 1,
  };
}

function getNavigatorBluetooth(): BluetoothLike | null {
  if (typeof navigator === 'undefined') return null;
  return (
    (navigator as Navigator & { bluetooth?: BluetoothLike }).bluetooth ?? null
  );
}

export class SportidentReaderBtManager {
  private status: ReaderBtConnectionStatus;
  private device: BluetoothDeviceLike | null = null;
  private server: BluetoothServerLike | null = null;
  private cardStateCharacteristic: BluetoothCharacteristicLike | null = null;
  private statusListeners = new Set<StatusCallback>();
  private registrationCardListeners = new Set<RegistrationCardCallback>();

  constructor(private readonly bluetooth: BluetoothLike | null) {
    this.status = {
      supported: bluetooth !== null,
      connected: false,
      connecting: false,
      readerLabel: null,
      error: null,
    };
  }

  public getStatus(): ReaderBtConnectionStatus {
    return { ...this.status };
  }

  public onStatusChange(callback: StatusCallback): () => void {
    this.statusListeners.add(callback);
    callback(this.getStatus());
    return () => this.statusListeners.delete(callback);
  }

  public onRegistrationCard(callback: RegistrationCardCallback): () => void {
    this.registrationCardListeners.add(callback);
    return () => this.registrationCardListeners.delete(callback);
  }

  public clearError(): void {
    if (this.status.error !== null) {
      this.updateStatus({ error: null });
    }
  }

  private updateStatus(patch: Partial<ReaderBtConnectionStatus>): void {
    this.status = { ...this.status, ...patch };
    const snapshot = this.getStatus();
    this.statusListeners.forEach((callback) => callback(snapshot));
  }

  public async connect(): Promise<boolean> {
    if (this.status.connected) return true;
    if (this.status.connecting) return false;
    if (!this.bluetooth) {
      this.updateStatus({
        supported: false,
        error: 'Web Bluetooth stöds inte i denna webbläsare.',
      });
      return false;
    }

    this.updateStatus({ connecting: true, error: null });

    try {
      const device = await this.bluetooth.requestDevice({
        filters: [{ namePrefix: READER_BT_NAME_PREFIX }],
        optionalServices: [READER_BT_SERVICE_MAIN, READER_BT_SERVICE_CARDS],
      });
      const gatt = device.gatt;
      if (!gatt) {
        throw new Error('Reader BT saknar GATT-server.');
      }

      const server = await gatt.connect();
      this.device = device;
      this.server = server;
      const cardService = await server.getPrimaryService(READER_BT_SERVICE_CARDS);
      const cardState = await cardService.getCharacteristic(READER_BT_EVENTS);
      const mainService = await server.getPrimaryService(READER_BT_SERVICE_MAIN);
      const command = await mainService.getCharacteristic(READER_BT_COMMAND);

      this.cardStateCharacteristic = cardState;
      device.addEventListener('gattserverdisconnected', this.handleDisconnected);
      cardState.addEventListener(
        'characteristicvaluechanged',
        this.handleCardState
      );
      await cardState.startNotifications();
      await command.writeValueWithResponse(READER_BT_START_READOUT);

      this.updateStatus({
        connected: true,
        connecting: false,
        readerLabel: device.name ?? 'SPORTident Reader BT',
        error: null,
      });
      return true;
    } catch (error) {
      await this.disconnect();
      const message = error instanceof Error ? error.message : String(error);
      const cancelled =
        error instanceof Error &&
        (error.name === 'NotFoundError' || error.name === 'AbortError');
      this.updateStatus({
        error: cancelled
          ? null
          : `Kunde inte ansluta Reader BT: ${message}`,
      });
      return false;
    }
  }

  public async disconnect(): Promise<void> {
    this.detach();
    this.server?.disconnect();
    this.server = null;
    this.device = null;
    this.updateStatus({
      connected: false,
      connecting: false,
      readerLabel: null,
    });
  }

  private detach(): void {
    if (this.cardStateCharacteristic) {
      this.cardStateCharacteristic.removeEventListener(
        'characteristicvaluechanged',
        this.handleCardState
      );
    }
    if (this.device) {
      this.device.removeEventListener(
        'gattserverdisconnected',
        this.handleDisconnected
      );
    }
    this.cardStateCharacteristic = null;
  }

  private readonly handleDisconnected = (): void => {
    if (!this.status.connected) return;
    this.detach();
    this.server = null;
    this.device = null;
    this.updateStatus({
      connected: false,
      connecting: false,
      readerLabel: null,
      error: 'Reader BT kopplades från.',
    });
  };

  private readonly handleCardState = (event: Event): void => {
    const value = (
      event.target as BluetoothCharacteristicLike | null
    )?.value;
    if (!value) return;

    const bytes = new Uint8Array(
      value.buffer,
      value.byteOffset,
      value.byteLength
    );
    const cardState = parseReaderBtCardState(bytes);
    if (!cardState?.inserted || cardState.cardNumber <= 0) return;

    const cardSeries = inferCardSeries(cardState.cardNumber);
    this.registrationCardListeners.forEach((callback) =>
      callback(cardState.cardNumber, cardSeries)
    );
  };
}

export const sportidentReaderBt = new SportidentReaderBtManager(
  getNavigatorBluetooth()
);
