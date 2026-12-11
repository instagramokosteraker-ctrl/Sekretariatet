import { describe, expect, it, vi } from 'vitest';
import {
  parseReaderBtCardState,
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

class FakeDevice extends EventTarget implements BluetoothDeviceLike {
  readonly name = 'Reader BT 1000298';
  readonly gatt;

  constructor(
    cardState: FakeCharacteristic,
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
    const command = new FakeCharacteristic();
    const device = new FakeDevice(cardState, command);
    const bluetooth: BluetoothLike = {
      requestDevice: vi.fn(async () => device),
    };
    const manager = new SportidentReaderBtManager(bluetooth);
    const registrationCard = vi.fn();
    manager.onRegistrationCard(registrationCard);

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

    expect(registrationCard).toHaveBeenCalledWith(9_150_186, 'SI-Card 11');
  });
});
