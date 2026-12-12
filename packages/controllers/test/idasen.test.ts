import { describe, expect, test } from 'bun:test';
import * as Effect from 'effect/Effect';
import { MoveCancelled } from '@desk-flow/core';
import { createBluetoothAdapter } from '../src';
import type { DeskController, GattCharacteristic } from '../src';
import { decodePosition, encodeTarget, IDASEN, linakController } from '../src/idasen';

const inventory = [
  { ...IDASEN.position, readable: true, writable: false },
  { ...IDASEN.command, readable: false, writable: true },
  { ...IDASEN.target, readable: false, writable: true },
];

const packet = (heightCm: number, speed = 0) => {
  const bytes = new Uint8Array(4);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, Math.round((heightCm - 62) * 100), true);
  view.setInt16(2, Math.round(speed * 100), true);
  return bytes;
};

function fakeGatt(
  positions: Uint8Array[],
  onWrite?: (characteristic: GattCharacteristic, bytes: ReadonlyArray<number>) => void,
) {
  const writes: [string, ReadonlyArray<number>][] = [];
  let index = 0;
  const adapter = createBluetoothAdapter({
    scan: () => Effect.succeed([{ id: 'desk', name: 'Desk nearby' }]),
    connect: () =>
      Effect.succeed({
        characteristics: inventory,
        read: () => Effect.sync(() => positions[Math.min(index++, positions.length - 1)]),
        write: (characteristic, bytes) =>
          Effect.sync(() => {
            writes.push([characteristic.id, bytes]);
            onWrite?.(characteristic, bytes);
          }),
        close: Effect.void,
      }),
  });
  return { adapter, writes };
}

const stopPackets: [string, ReadonlyArray<number>][] = [
  [IDASEN.command.id, [0xff, 0x00]],
  [IDASEN.target.id, [0x01, 0x80]],
];

describe('Bluetooth controller detection', () => {
  test('matches GATT capabilities without relying on the advertised name', async () => {
    const { adapter } = fakeGatt([packet(72)]);
    expect(await Effect.runPromise(adapter.scan)).toEqual([{ id: 'desk', name: 'Desk nearby' }]);
    const { profile } = await Effect.runPromise(adapter.connect('desk'));
    expect(profile).toEqual({ controller: 'LINAK', limits: { min: 62, max: 127 } });
  });

  test('scans for all registered controller families and applies the matching profile', async () => {
    const otherService = '10000000-0000-0000-0000-000000000001';
    const otherCharacteristic = {
      service: otherService,
      id: '10000000-0000-0000-0000-000000000002',
      readable: true,
      writable: true,
    };
    const other: DeskController = {
      advertisements: [otherService],
      profile: { controller: 'Other controller', limits: { min: 55, max: 115 } },
      matches: (capabilities) => capabilities.some(({ id }) => id === otherCharacteristic.id),
      open: (gatt) => ({
        read: Effect.succeed({ heightCm: 70, speedCmPerSecond: 0 }),
        moveTo: () => Effect.void,
        stop: Effect.void,
        close: gatt.close,
      }),
    };
    const adapter = createBluetoothAdapter(
      {
        scan: (services) =>
          Effect.sync(() => {
            expect(services).toEqual([IDASEN.advertisement, otherService]);
            return [{ id: 'desk', name: 'Shared device name' }];
          }),
        connect: () =>
          Effect.succeed({
            characteristics: [otherCharacteristic],
            read: () => Effect.fail(new Error('Unexpected read')),
            write: () => Effect.void,
            close: Effect.void,
          }),
      },
      [linakController, other],
    );
    const [device] = await Effect.runPromise(adapter.scan);
    expect((await Effect.runPromise(adapter.connect(device.id))).profile).toEqual(other.profile);
  });

  test('uses the controller-reported model number, if available', async () => {
    const model = {
      service: '0000180a-0000-1000-8000-00805f9b34fb',
      id: '00002a24-0000-1000-8000-00805f9b34fb',
      readable: true,
      writable: false,
    };
    const adapter = createBluetoothAdapter({
      scan: () => Effect.succeed([]),
      connect: () =>
        Effect.succeed({
          characteristics: [...inventory, model],
          read: () => Effect.succeed(new TextEncoder().encode('Model Å 12\0')),
          write: () => Effect.void,
          close: Effect.void,
        }),
    });
    expect((await Effect.runPromise(adapter.connect('desk'))).profile.model).toBe('Model Å 12');
  });

  test('closes an unsupported connection without writing to it', async () => {
    const operations: string[] = [];
    const adapter = createBluetoothAdapter({
      scan: (services) =>
        Effect.sync(() => {
          operations.push(...services);
          return [];
        }),
      connect: () =>
        Effect.succeed({
          characteristics: inventory.slice(0, 2),
          read: () =>
            Effect.sync(() => {
              operations.push('read');
              return packet(72);
            }),
          write: () =>
            Effect.sync(() => {
              operations.push('write');
            }),
          close: Effect.sync(() => {
            operations.push('close');
          }),
        }),
    });
    await Effect.runPromise(adapter.scan);
    await expect(Effect.runPromise(adapter.connect('desk'))).rejects.toThrow(
      'supported Bluetooth controller',
    );
    expect(operations).toEqual([IDASEN.advertisement, 'close']);
  });
});

describe('IDÅSEN Bluetooth protocol', () => {
  test('reads little-endian position and signed speed with the desk offset', () => {
    expect(decodePosition(Uint8Array.from([0xe8, 0x03, 0x38, 0xff]))).toEqual({
      heightCm: 72,
      speedCmPerSecond: -2,
    });
    expect(encodeTarget(62)).toEqual([0, 0]);
    expect(encodeTarget(127)).toEqual([0x64, 0x19]);
    expect(encodeTarget(72.5)).toEqual([0x1a, 0x04]);
    expect(() => decodePosition(new Uint8Array(2))).toThrow('payload');
    expect(() => decodePosition(Uint8Array.of(0xff, 0xff, 0, 0))).toThrow('range');
    expect(() => encodeTarget(NaN)).toThrow('between 62 and 127');
  });

  test('does not send writes when already at the target', async () => {
    const { adapter, writes } = fakeGatt([packet(72)]);
    const { link: desk } = await Effect.runPromise(adapter.connect('desk'));
    await Effect.runPromise(desk.moveTo(72, new AbortController().signal, () => undefined));
    expect(writes).toEqual([]);
  });

  test('runs wakeup, repeats the same target until stopped in range, then stops explicitly', async () => {
    const { adapter, writes } = fakeGatt([packet(72), packet(79, 3), packet(80, 1), packet(80)]);
    const { link: desk } = await Effect.runPromise(adapter.connect('desk'));
    await Effect.runPromise(desk.moveTo(80, new AbortController().signal, () => undefined));
    expect(writes.slice(0, 2)).toEqual([
      [IDASEN.command.id, [0xfe, 0]],
      [IDASEN.command.id, [0xff, 0]],
    ]);
    expect(writes.slice(2, -2)).toEqual(
      Array.from({ length: 4 }, (): [string, number[]] => [IDASEN.target.id, [0x08, 0x07]]),
    );
    expect(writes.slice(-2)).toEqual(stopPackets);
  });

  test('cancellation sends Stop and never repeats a movement target', async () => {
    const cancel = new AbortController();
    const { adapter, writes } = fakeGatt([packet(72)], ({ id }) => {
      if (id === IDASEN.target.id) cancel.abort();
    });
    const { link: desk } = await Effect.runPromise(adapter.connect('desk'));
    await expect(Effect.runPromise(desk.moveTo(80, cancel.signal, () => undefined))).rejects.toBeInstanceOf(
      MoveCancelled,
    );
    expect(writes.slice(2)).toEqual([[IDASEN.target.id, [0x08, 0x07]], ...stopPackets]);
  });

  test('stops on a stall without restarting motion', async () => {
    const { adapter, writes } = fakeGatt([packet(72)]);
    const { link: desk } = await Effect.runPromise(adapter.connect('desk'));
    await expect(
      Effect.runPromise(desk.moveTo(80, new AbortController().signal, () => undefined)),
    ).rejects.toThrow('stalled');
    expect(writes.slice(-2)).toEqual(stopPackets);
  });

  test('stops without retrying when the desk reverses direction', async () => {
    const { adapter, writes } = fakeGatt([packet(72), packet(71.5, -1)]);
    const { link: desk } = await Effect.runPromise(adapter.connect('desk'));
    await expect(
      Effect.runPromise(desk.moveTo(80, new AbortController().signal, () => undefined)),
    ).rejects.toThrow('reversed direction');
    expect(writes.slice(2)).toEqual([[IDASEN.target.id, [0x08, 0x07]], ...stopPackets]);
  });

  test('attempts both stop writes even when one fails', async () => {
    const attempted: string[] = [];
    const adapter = createBluetoothAdapter({
      scan: () => Effect.succeed([]),
      connect: () =>
        Effect.succeed({
          characteristics: inventory,
          read: () => Effect.succeed(packet(72)),
          write: ({ id }) =>
            Effect.sync(() => {
              attempted.push(id);
            }).pipe(
              Effect.flatMap(() =>
                id === IDASEN.command.id ? Effect.fail(new Error('radio unavailable')) : Effect.void,
              ),
            ),
          close: Effect.void,
        }),
    });
    const { link: desk } = await Effect.runPromise(adapter.connect('desk'));
    await expect(Effect.runPromise(desk.stop)).rejects.toThrow('could not be confirmed');
    expect(attempted).toEqual([IDASEN.command.id, IDASEN.target.id]);
  });
});
