import { describe, expect, it, vi } from 'vitest';
import {
  parseReaderBtCardState,
  parseReaderBtCompleteReadout,
  ReaderBtAssembler,
  SportidentReaderBtManager,
  type BluetoothCharacteristicLike,
  type BluetoothDeviceLike,
  type BluetoothLike,
} from './sportidentReaderBt';

class FakeCharacteristic extends EventTarget implements BluetoothCharacteristicLike {
  value: DataView | null = null;
  readonly writes: Uint8Array[] = [];

  async startNotifications(): Promise<void> {}

  async writeValueWithResponse(data: Uint8Array<ArrayBuffer>): Promise<void> {
    this.writes.push(new Uint8Array(data));
  }

  notify(bytes: Uint8Array): void {
    this.value = new DataView(
      bytes.buffer,
      bytes.byteOffset,
      bytes.byteLength
    );
    this.dispatchEvent(new Event('characteristicvaluechanged'));
  }
}

function createCompleteReadout(
  siNumber: number,
  family: number,
  records: Array<{
    flag?: number;
    kind: number;
    controlCode: number;
    timeMs: number;
  }>
): Uint8Array {
  const body = [
    siNumber & 0xff,
    (siNumber >> 8) & 0xff,
    (siNumber >> 16) & 0xff,
    (siNumber >> 24) & 0xff,
    family,
    records.length & 0xff,
    (records.length >> 8) & 0xff,
  ];

  for (const record of records) {
    body.push(
      record.flag ?? 0,
      record.kind,
      record.controlCode & 0xff,
      (record.controlCode >> 8) & 0xff,
      record.timeMs & 0xff,
      (record.timeMs >> 8) & 0xff,
      (record.timeMs >> 16) & 0xff,
      (record.timeMs >> 24) & 0xff
    );
  }

  return Uint8Array.from([
    0x03,
    0x11,
    body.length & 0xff,
    (body.length >> 8) & 0xff,
    ...body,
  ]);
}

class FakeDevice extends EventTarget implements BluetoothDeviceLike {
  readonly name = 'Reader BT 1000298';
  readonly gatt;

  constructor(
    cardState: FakeCharacteristic,
    cardData: FakeCharacteristic,
    command: FakeCharacteristic
  ) {
    super();
    this.gatt = {
      connected: false,
      connect: async () => this.gatt,
      disconnect: () => {},
      getPrimaryService: async (uuid: string) => ({
        getCharacteristic: async (characteristicUuid: string) => {
          if (
            uuid === 'bd510011-6aec-4628-a146-f3e95bc49e62' &&
            characteristicUuid === 'bd510012-6aec-4628-a146-f3e95bc49e62'
          ) {
            return cardState;
          }
          if (
            uuid === 'bd510011-6aec-4628-a146-f3e95bc49e62' &&
            characteristicUuid === 'bd510013-6aec-4628-a146-f3e95bc49e62'
          ) {
            return cardData;
          }
          if (
            uuid === 'bd510001-6aec-4628-a146-f3e95bc49e62' &&
            characteristicUuid === 'bd510003-6aec-4628-a146-f3e95bc49e62'
          ) {
            return command;
          }
          throw new Error('Unexpected GATT lookup');
        },
      }),
    };
  }
}

describe('SPORTident Reader BT', () => {
  it('parses inserted card state notifications', () => {
    expect(
      parseReaderBtCardState(
        Uint8Array.from([
          0x01,
          0x11,
          0x05,
          0x00,
          0xea,
          0x9e,
          0x8b,
          0x00,
          0x01,
        ])
      )
    ).toEqual({
      cardNumber: 9_150_186,
      inserted: true,
    });
  });

  it('connects and emits a registration card from Card state', async () => {
    const cardState = new FakeCharacteristic();
    const cardData = new FakeCharacteristic();
    const command = new FakeCharacteristic();
    const device = new FakeDevice(cardState, cardData, command);
    const bluetooth: BluetoothLike = {
      requestDevice: vi.fn(async () => device),
    };
    const manager = new SportidentReaderBtManager(bluetooth);
    const registrationCard = vi.fn();
    manager.onRegistrationCard(registrationCard);
    manager.setReaderMode('REGISTRATION');

    await expect(manager.connect()).resolves.toBe(true);
    expect(manager.getStatus()).toMatchObject({
      supported: true,
      connected: true,
      readerLabel: 'Reader BT 1000298',
    });
    expect(command.writes).toEqual([
      Uint8Array.of(0x0f, 0x01, 0x01, 0x00, 0x01),
    ]);

    cardState.notify(
      Uint8Array.from([
        0x01,
        0x11,
        0x05,
        0x00,
        0xea,
        0x9e,
        0x8b,
        0x00,
        0x01,
      ])
    );

    expect(registrationCard).toHaveBeenCalledWith(
      9_150_186,
      'SI-Card 11',
      'REGISTRATION'
    );
  });

  it('emits Start Corral card events in START_CORRAL mode', async () => {
    const cardState = new FakeCharacteristic();
    const cardData = new FakeCharacteristic();
    const command = new FakeCharacteristic();
    const device = new FakeDevice(cardState, cardData, command);
    const bluetooth: BluetoothLike = {
      requestDevice: vi.fn(async () => device),
    };
    const manager = new SportidentReaderBtManager(bluetooth);
    const registrationCard = vi.fn();
    manager.onRegistrationCard(registrationCard);
    manager.setReaderMode('START_CORRAL');

    await manager.connect();
    cardState.notify(
      Uint8Array.from([
        0x01,
        0x11,
        0x05,
        0x00,
        0xea,
        0x9e,
        0x8b,
        0x00,
        0x01,
      ])
    );

    expect(registrationCard).toHaveBeenCalledWith(
      9_150_186,
      'SI-Card 11',
      'START_CORRAL'
    );
  });

  it('does not emit registration events in READOUT mode', async () => {
    const cardState = new FakeCharacteristic();
    const cardData = new FakeCharacteristic();
    const command = new FakeCharacteristic();
    const device = new FakeDevice(cardState, cardData, command);
    const bluetooth: BluetoothLike = {
      requestDevice: vi.fn(async () => device),
    };
    const manager = new SportidentReaderBtManager(bluetooth);
    const registrationCard = vi.fn();
    manager.onRegistrationCard(registrationCard);

    await manager.connect();
    cardState.notify(
      Uint8Array.from([
        0x01,
        0x11,
        0x05,
        0x00,
        0xea,
        0x9e,
        0x8b,
        0x00,
        0x01,
      ])
    );

    expect(registrationCard).not.toHaveBeenCalled();
  });

  it.each([
    ['SI-Card 8', 2_000_001, 2],
    ['SI-Card 9', 1_000_001, 1],
    ['SI-Card 10', 7_000_001, 15],
    ['SI-Card 11', 9_000_001, 15],
    ['SIAC Air+', 8_000_001, 15],
  ])('parses complete %s readouts', (cardSeries, siNumber, family) => {
    const message = createCompleteReadout(siNumber, family, [
      { kind: 2, controlCode: 0, timeMs: 1000 },
      { kind: 3, controlCode: 1, timeMs: 2000 },
      {
        flag: cardSeries === 'SIAC Air+' ? 0x32 : 0,
        kind: 7,
        controlCode: 31,
        timeMs: 3000,
      },
      { kind: 5, controlCode: 2, timeMs: 4000 },
    ]);

    expect(parseReaderBtCompleteReadout(message)).toMatchObject({
      siNumber,
      cardSeries,
      stationCode: 1,
      checkTimeSec: 1,
      startTimeSec: 2,
      finishTimeSec: 4,
      punches: [{ code: 31, timeSec: 3 }],
      source: 'BLE_READER_BT',
    });
  });

  it('assembles segmented complete readout notifications', () => {
    const message = createCompleteReadout(9_000_001, 15, [
      { kind: 7, controlCode: 31, timeMs: 3000 },
    ]);
    const splitAt = 13;
    const firstSegment = message.slice(0, splitAt);
    const secondSegment = message.slice(splitAt);
    const firstNotification = Uint8Array.from([
      0x01,
      0xa1,
      5 + firstSegment.length,
      0,
      1,
      message.length & 0xff,
      (message.length >> 8) & 0xff,
      (message.length >> 16) & 0xff,
      (message.length >> 24) & 0xff,
      ...firstSegment,
    ]);
    const secondNotification = Uint8Array.from([
      0x01,
      0xa1,
      1 + secondSegment.length,
      0,
      2,
      ...secondSegment,
    ]);
    const assembler = new ReaderBtAssembler();

    expect(assembler.push(firstNotification)).toBeUndefined();
    expect(assembler.push(secondNotification)).toEqual(message);
  });

  it('emits a FullCardReadoutPayload from Card data', async () => {
    const cardState = new FakeCharacteristic();
    const cardData = new FakeCharacteristic();
    const command = new FakeCharacteristic();
    const device = new FakeDevice(cardState, cardData, command);
    const bluetooth: BluetoothLike = {
      requestDevice: vi.fn(async () => device),
    };
    const manager = new SportidentReaderBtManager(bluetooth);
    const fullReadout = vi.fn();
    manager.onFullCardReadout(fullReadout);

    await manager.connect();
    cardData.notify(
      createCompleteReadout(9_150_186, 15, [
        { kind: 2, controlCode: 0, timeMs: 1000 },
        { kind: 3, controlCode: 1, timeMs: 2000 },
        { kind: 7, controlCode: 31, timeMs: 3000 },
        { kind: 5, controlCode: 2, timeMs: 4000 },
      ])
    );

    expect(fullReadout).toHaveBeenCalledWith(
      expect.objectContaining({
        siNumber: 9_150_186,
        cardSeries: 'SI-Card 11',
        checkTimeSec: 1,
        startTimeSec: 2,
        finishTimeSec: 4,
        punches: [{ code: 31, timeSec: 3 }],
        source: 'BLE_READER_BT',
      })
    );
    expect(cardData.writes).toEqual([
      Uint8Array.of(0x10, 0x11, 0x01, 0x00, 0x01),
    ]);
  });
});
