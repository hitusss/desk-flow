import { describe, expect, test } from 'bun:test';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import { TestClock } from 'effect/testing';
import { DeskError, MoveCancelled } from '@desk-flow/core';
import { createBluetoothAdapter } from '../src';
import type { DeskController, GattCharacteristic } from '../src';
import { decodePosition, encodeTarget, IDASEN, linakController } from '../src/idasen';

const runTimed = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(effect);
      yield* TestClock.adjust('1 minute');
      return yield* Fiber.join(fiber);
    }).pipe(Effect.provide(TestClock.layer())),
  );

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
    const profile = { controller: 'Other controller', limits: { min: 55, max: 115 } };
    const other: DeskController = {
      advertisements: [otherService],
      matches: (capabilities) => capabilities.some(({ id }) => id === otherCharacteristic.id),
      controller: profile.controller,
      readLimits: (gatt) =>
        gatt.read(otherCharacteristic).pipe(Effect.map(([min, max]) => ({ min, max }))),
      controls: () => ({
        read: Effect.succeed({ heightCm: 70, speedCmPerSecond: 0 }),
        moveTo: () => Effect.void,
        stop: Effect.void,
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
            read: () => Effect.succeed(Uint8Array.of(55, 115)),
            write: () => Effect.void,
            close: Effect.void,
          }),
      },
      [linakController, other],
    );
    const [device] = await Effect.runPromise(adapter.scan);
    expect((await Effect.runPromise(adapter.connect(device.id))).profile).toEqual(profile);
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

describe('LINAK base height calibration', () => {
  const panel = { ...IDASEN.panel, readable: true, writable: true };
  const response = Uint8Array.of(1, 3, 1, 0x5c, 0x18);
  const position = Uint8Array.of(0x3b, 0x03, 0, 0);

  function calibratedDesk(reply: Uint8Array | DeskError, capability = panel) {
    const writes: [string, ReadonlyArray<number>, boolean][] = [];
    const adapter = createBluetoothAdapter({
      scan: () => Effect.succeed([]),
      connect: () =>
        Effect.succeed({
          characteristics: [...inventory, capability],
          read: ({ id }) => {
            if (id === IDASEN.panel.id)
              return reply instanceof DeskError ? Effect.fail(reply) : Effect.succeed(reply);
            return Effect.sync(() => (writes.some(([id]) => id === IDASEN.target.id) ? packet(72) : position));
          },
          write: ({ id }, bytes, preferResponse) =>
            Effect.sync(() => {
              writes.push([id, bytes, preferResponse]);
            }),
          close: Effect.void,
        }),
    });
    return { adapter, writes };
  }

  test('uses the captured offset for the profile, position and movement on this connection only', async () => {
    const { adapter, writes } = calibratedDesk(response);
    const { profile, link } = await Effect.runPromise(adapter.connect('desk'));
    expect(profile.limits).toEqual({ min: 62.36, max: 127.36 });
    expect(await Effect.runPromise(link.read)).toEqual({ heightCm: 70.63, speedCmPerSecond: 0 });
    expect(writes).toEqual([[IDASEN.panel.id, [0x7f, 0x81, 0], true]]);

    const other = await Effect.runPromise(fakeGatt([position]).adapter.connect('other'));
    expect(other.profile.limits).toEqual({ min: 62, max: 127 });
    expect((await Effect.runPromise(other.link.read)).heightCm).toBe(70.27);

    const move = (cm: number) => runTimed(link.moveTo(cm, new AbortController().signal, () => {}));
    await expect(move(62.35)).rejects.toThrow('between 62.36 and 127.36');
    await expect(move(127.37)).rejects.toThrow('between 62.36 and 127.36');
    expect(writes).toHaveLength(1);
    await move(72.36);
    expect(writes[3]).toEqual([IDASEN.target.id, [0xe8, 0x03], true]);
    expect((await Effect.runPromise(link.read)).heightCm).toBe(72.36);
  });

  test('keeps the raw travel endpoints exact with a fractional base', () => {
    const limits = { min: 62.36, max: 127.36 };
    expect(encodeTarget(62.36, limits)).toEqual([0, 0]);
    expect(encodeTarget(127.36, limits)).toEqual([0x64, 0x19]);
    expect(decodePosition(packet(127), limits).heightCm).toBe(127.36);
    expect(() => decodePosition(packet(127.01), limits)).toThrow('range');
  });

  test('falls back for failed, incomplete, unrelated, unset or implausible replies', async () => {
    for (const reply of [
      new DeskError({ operation: 'Test.read', message: 'Bluetooth operation timed out.' }),
      response.slice(0, 4),
      Uint8Array.of(1, 2, 1, 0x5c, 0x18),
      Uint8Array.of(1, 3, 0, 0x5c, 0x18),
      Uint8Array.of(1, 3, 1, 0, 0),
      Uint8Array.of(1, 3, 1, 0xff, 0xff),
    ]) {
      const { adapter } = calibratedDesk(reply);
      const { profile, link } = await Effect.runPromise(adapter.connect('desk'));
      expect(profile.limits).toEqual({ min: 62, max: 127 });
      expect((await Effect.runPromise(link.read)).heightCm).toBe(70.27);
    }
  });

  test('never queries a panel that cannot return a response', async () => {
    const { adapter, writes } = calibratedDesk(response, { ...panel, readable: false });
    const { profile } = await Effect.runPromise(adapter.connect('desk'));
    expect(writes).toEqual([]);
    expect(profile.limits.min).toBe(62);
  });
});

describe('IDÅSEN Bluetooth protocol', () => {
  test('reads little-endian position and signed speed with the desk offset', () => {
    const limits = { min: 62, max: 127 };
    expect(decodePosition(Uint8Array.from([0xe8, 0x03, 0x38, 0xff]), limits)).toEqual({
      heightCm: 72,
      speedCmPerSecond: -2,
    });
    expect(encodeTarget(62, limits)).toEqual([0, 0]);
    expect(encodeTarget(127, limits)).toEqual([0x64, 0x19]);
    expect(encodeTarget(72.5, limits)).toEqual([0x1a, 0x04]);
    expect(() => decodePosition(new Uint8Array(2), limits)).toThrow('payload');
    expect(() => decodePosition(Uint8Array.of(0xff, 0xff, 0, 0), limits)).toThrow('range');
    expect(() => encodeTarget(NaN, limits)).toThrow('between 62 and 127');
  });

  test('does not send writes when already at the target', async () => {
    const { adapter, writes } = fakeGatt([packet(72)]);
    const { link: desk } = await Effect.runPromise(adapter.connect('desk'));
    await runTimed(desk.moveTo(72, new AbortController().signal, () => undefined));
    expect(writes).toEqual([]);
  });

  test('runs wakeup, repeats the same target until stopped in range, then stops explicitly', async () => {
    const { adapter, writes } = fakeGatt([packet(72), packet(79, 3), packet(80, 1), packet(80)]);
    const { link: desk } = await Effect.runPromise(adapter.connect('desk'));
    await runTimed(desk.moveTo(80, new AbortController().signal, () => undefined));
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
    await expect(runTimed(desk.moveTo(80, cancel.signal, () => undefined))).rejects.toBeInstanceOf(
      MoveCancelled,
    );
    expect(writes.slice(2)).toEqual([[IDASEN.target.id, [0x08, 0x07]], ...stopPackets]);
  });

  test('stops on a stall without restarting motion', async () => {
    const { adapter, writes } = fakeGatt([packet(72)]);
    const { link: desk } = await Effect.runPromise(adapter.connect('desk'));
    await expect(
      runTimed(desk.moveTo(80, new AbortController().signal, () => undefined)),
    ).rejects.toThrow('stalled');
    expect(writes.slice(-2)).toEqual(stopPackets);
  });

  test('stops without retrying when the desk reverses direction', async () => {
    const { adapter, writes } = fakeGatt([packet(72), packet(71.5, -1)]);
    const { link: desk } = await Effect.runPromise(adapter.connect('desk'));
    await expect(
      runTimed(desk.moveTo(80, new AbortController().signal, () => undefined)),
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
                id === IDASEN.command.id
                  ? Effect.fail(new DeskError({ operation: 'Test.write', message: 'radio unavailable' }))
                  : Effect.void,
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
