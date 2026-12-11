import { inferCardSeries } from './sportidentProtocol';
import type {
  CardPunch,
  FullCardReadoutPayload,
  SICardSeries,
} from '../types/sportident';

export interface ReaderBtConnectionStatus {
  supported: boolean;
  connected: boolean;
  connecting: boolean;
  readerLabel: string | null;
  readerMode: ReaderBtOperatingMode;
  error: string | null;
}

export type ReaderBtOperatingMode =
  | 'REGISTRATION'
  | 'START_CORRAL'
  | 'READOUT';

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
type RegistrationCardCallback = (
  siNumber: number,
  cardSeries: SICardSeries,
  mode: ReaderBtOperatingMode
) => void;
type FullReadoutCallback = (readout: FullCardReadoutPayload) => void;

const READER_BT_NAME_PREFIX = 'Reader BT';
const READER_BT_SERVICE_MAIN = 'bd510001-6aec-4628-a146-f3e95bc49e62';
const READER_BT_COMMAND = 'bd510003-6aec-4628-a146-f3e95bc49e62';
const READER_BT_SERVICE_CARDS = 'bd510011-6aec-4628-a146-f3e95bc49e62';
const READER_BT_EVENTS = 'bd510012-6aec-4628-a146-f3e95bc49e62';
const READER_BT_CARD_DATA = 'bd510013-6aec-4628-a146-f3e95bc49e62';
const READER_BT_START_READOUT = Uint8Array.of(0x0f, 0x01, 0x01, 0x00, 0x01);
const READER_BT_ACK_CARD = Uint8Array.of(0x10, 0x11, 0x01, 0x00, 0x01);

const MESSAGE_HEADER_LENGTH = 4;
const CARD_HEAD_LENGTH = 7;
const PUNCH_RECORD_LENGTH = 8;
const MAX_MESSAGE_LENGTH = 8192;
const MS_PER_DAY = 86_400_000;
const MS_PER_WEEK = 604_800_000;

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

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

function isCardReadoutMessage(bytes: Uint8Array): boolean {
  return bytes[0] === 0x03 && bytes[1] === 0x11;
}

function isSegmentMessage(bytes: Uint8Array): boolean {
  return bytes[0] === 0x01 && bytes[1] === 0xa1;
}

export class ReaderBtAssembler {
  private parts: Uint8Array[] = [];
  private notificationFrames: Uint8Array[] = [];
  private expectedLength = 0;
  private nextSegmentIndex = 1;

  public frames: readonly Uint8Array[] = [];

  public push(notification: Uint8Array): Uint8Array | undefined {
    const bytes = notification.slice();

    if (isCardReadoutMessage(bytes)) {
      this.reset();
      const messageLength =
        MESSAGE_HEADER_LENGTH + readUint16LE(bytes, 2);
      if (bytes.length < messageLength) {
        throw new Error(
          `Reader BT-avläsningen är avkortad: ${bytes.length} av ${messageLength} byte.`
        );
      }
      this.frames = [bytes];
      return bytes.slice(0, messageLength);
    }

    if (!isSegmentMessage(bytes) || bytes.length < MESSAGE_HEADER_LENGTH + 1) {
      return undefined;
    }

    const messageLength =
      MESSAGE_HEADER_LENGTH + readUint16LE(bytes, 2);
    const segmentIndex = bytes[4];
    if (bytes.length < messageLength) {
      this.reset();
      throw new Error(
        `Reader BT-bit ${segmentIndex} är avkortad: ${bytes.length} av ${messageLength} byte.`
      );
    }

    if (segmentIndex === 1) {
      this.reset();
      if (messageLength < 9) {
        throw new Error('Reader BT-första bit saknar total längd.');
      }
      this.expectedLength = readUint32LE(bytes, 5);
      if (this.expectedLength > MAX_MESSAGE_LENGTH) {
        throw new Error(
          `Reader BT-meddelandet är för stort: ${this.expectedLength} byte.`
        );
      }
      this.parts.push(bytes.slice(9, messageLength));
    } else {
      if (segmentIndex !== this.nextSegmentIndex) {
        const expected = this.nextSegmentIndex;
        this.reset();
        throw new Error(
          `Reader BT-bit ${segmentIndex} kom när bit ${expected} väntades.`
        );
      }
      this.parts.push(bytes.slice(5, messageLength));
    }

    this.notificationFrames.push(bytes);
    this.nextSegmentIndex = segmentIndex + 1;
    const joined = concatenate(this.parts);
    if (joined.length < this.expectedLength) return undefined;

    this.frames = this.notificationFrames;
    const expectedLength = this.expectedLength;
    this.reset();
    return joined.slice(0, expectedLength);
  }

  private reset(): void {
    this.parts = [];
    this.notificationFrames = [];
    this.expectedLength = 0;
    this.nextSegmentIndex = 1;
  }
}

function concatenate(parts: readonly Uint8Array[]): Uint8Array {
  const result = new Uint8Array(
    parts.reduce((sum, part) => sum + part.length, 0)
  );
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function readerBtTimeToSeconds(timeMs: number): number | null {
  if (
    !Number.isFinite(timeMs) ||
    timeMs < 0 ||
    timeMs >= MS_PER_WEEK
  ) {
    return null;
  }
  return Math.floor((timeMs % MS_PER_DAY) / 1000);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((byte) => byte.toString(16).toUpperCase().padStart(2, '0'))
    .join(' ');
}

export function parseReaderBtCompleteReadout(
  message: Uint8Array
): FullCardReadoutPayload | null {
  if (!isCardReadoutMessage(message)) return null;

  const payloadLength = readUint16LE(message, 2);
  const body = message.subarray(
    MESSAGE_HEADER_LENGTH,
    MESSAGE_HEADER_LENGTH + payloadLength
  );
  if (
    body.length < payloadLength ||
    body.length < CARD_HEAD_LENGTH
  ) {
    return null;
  }

  const siNumber = readUint32LE(body, 0);
  const cardSeries = inferCardSeries(siNumber);
  const punchCount = readUint16LE(body, 5);
  if (
    siNumber <= 0 ||
    body.length < CARD_HEAD_LENGTH + punchCount * PUNCH_RECORD_LENGTH
  ) {
    return null;
  }

  let checkTimeSec: number | null = null;
  let startTimeSec: number | null = null;
  let finishTimeSec: number | null = null;
  let hasCheck = false;
  let hasStart = false;
  let hasFinish = false;
  const punches: CardPunch[] = [];

  for (let index = 0; index < punchCount; index += 1) {
    const offset =
      CARD_HEAD_LENGTH + index * PUNCH_RECORD_LENGTH;
    const flag = body[offset];
    const kind = body[offset + 1];
    const controlCode = readUint16LE(body, offset + 2);
    const timeSec = readerBtTimeToSeconds(
      readUint32LE(body, offset + 4)
    );

    if (flag !== 0 && cardSeries !== 'SIAC Air+') {
      throw new Error(
        `Reader BT-post ${index + 1} har en okänd flagga 0x${flag.toString(16)}.`
      );
    }

    if (kind === 7) {
      if (timeSec !== null) {
        punches.push({ code: controlCode, timeSec });
      }
      continue;
    }
    if (kind === 6) continue;

    let target:
      | 'check'
      | 'start'
      | 'finish'
      | null = null;
    if (kind === 1) continue;
    if (kind === 2) target = 'check';
    if (kind === 3) target = 'start';
    if (kind === 5) target = 'finish';
    if (!target) {
      throw new Error(
        `Reader BT-post ${index + 1} har en okänd typ ${kind}.`
      );
    }

    if (target === 'check') {
      if (hasCheck) {
        throw new Error('Reader BT-brickan har två checkstämplingar.');
      }
      hasCheck = true;
      checkTimeSec = timeSec;
    } else if (target === 'start') {
      if (hasStart) {
        throw new Error('Reader BT-brickan har två startstämplingar.');
      }
      hasStart = true;
      startTimeSec = timeSec;
    } else {
      if (hasFinish) {
        throw new Error('Reader BT-brickan har två målstämplingar.');
      }
      hasFinish = true;
      finishTimeSec = timeSec;
    }
  }

  return {
    siNumber,
    cardSeries,
    stationCode: 1,
    checkTimeSec,
    startTimeSec,
    finishTimeSec,
    punches,
    rawHex: bytesToHex(message.slice(0, MESSAGE_HEADER_LENGTH + payloadLength)),
    source: 'BLE_READER_BT',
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
  private cardDataCharacteristic: BluetoothCharacteristicLike | null = null;
  private assembler = new ReaderBtAssembler();
  private statusListeners = new Set<StatusCallback>();
  private registrationCardListeners = new Set<RegistrationCardCallback>();
  private fullReadoutListeners = new Set<FullReadoutCallback>();

  constructor(private readonly bluetooth: BluetoothLike | null) {
    this.status = {
      supported: bluetooth !== null,
      connected: false,
      connecting: false,
      readerLabel: null,
      readerMode: 'READOUT',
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

  public onFullCardReadout(callback: FullReadoutCallback): () => void {
    this.fullReadoutListeners.add(callback);
    return () => this.fullReadoutListeners.delete(callback);
  }

  public clearError(): void {
    if (this.status.error !== null) {
      this.updateStatus({ error: null });
    }
  }

  public setReaderMode(readerMode: ReaderBtOperatingMode): void {
    this.updateStatus({ readerMode });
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
      const cardData = await cardService.getCharacteristic(READER_BT_CARD_DATA);
      const mainService = await server.getPrimaryService(READER_BT_SERVICE_MAIN);
      const command = await mainService.getCharacteristic(READER_BT_COMMAND);

      this.cardStateCharacteristic = cardState;
      this.cardDataCharacteristic = cardData;
      this.assembler = new ReaderBtAssembler();
      device.addEventListener('gattserverdisconnected', this.handleDisconnected);
      cardState.addEventListener(
        'characteristicvaluechanged',
        this.handleCardState
      );
      cardData.addEventListener(
        'characteristicvaluechanged',
        this.handleCardData
      );
      await cardState.startNotifications();
      await cardData.startNotifications();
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
    if (this.cardDataCharacteristic) {
      this.cardDataCharacteristic.removeEventListener(
        'characteristicvaluechanged',
        this.handleCardData
      );
    }
    if (this.device) {
      this.device.removeEventListener(
        'gattserverdisconnected',
        this.handleDisconnected
      );
    }
    this.cardStateCharacteristic = null;
    this.cardDataCharacteristic = null;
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
    if (
      !cardState?.inserted ||
      cardState.cardNumber <= 0 ||
      (this.status.readerMode !== 'REGISTRATION' &&
        this.status.readerMode !== 'START_CORRAL')
    ) {
      return;
    }

    const cardSeries = inferCardSeries(cardState.cardNumber);
    this.registrationCardListeners.forEach((callback) =>
      callback(cardState.cardNumber, cardSeries, this.status.readerMode)
    );
  };

  private readonly handleCardData = (event: Event): void => {
    const value = (
      event.target as BluetoothCharacteristicLike | null
    )?.value;
    if (!value) return;

    const bytes = new Uint8Array(
      value.buffer,
      value.byteOffset,
      value.byteLength
    );

    try {
      const complete = this.assembler.push(bytes);
      if (!complete) return;

      if (this.cardDataCharacteristic) {
        void this.cardDataCharacteristic
          .writeValueWithResponse(READER_BT_ACK_CARD)
          .catch((error: unknown) => {
            const message =
              error instanceof Error ? error.message : String(error);
            this.updateStatus({
              error: `Reader BT-kvittens gick inte fram: ${message}`,
            });
          });
      }

      const readout = parseReaderBtCompleteReadout(complete);
      if (!readout) {
        this.updateStatus({
          error: 'Reader BT skickade ett okänt brickavläsningsmeddelande.',
        });
        return;
      }
      this.fullReadoutListeners.forEach((callback) => callback(readout));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.updateStatus({
        error: `Reader BT-avläsningen kunde inte tolka: ${message}`,
      });
    }
  };
}

export const sportidentReaderBt = new SportidentReaderBtManager(
  getNavigatorBluetooth()
);
