import * as Effect from 'effect/Effect';
import * as Result from 'effect/Result';
import { attempt, checkCancelled, DeskError, monotonicMillis, withinLimits } from '@desk-flow/core';
import type { DeskControls, DeskLimits, Position } from '@desk-flow/core';
import type { DeskController, GattConnection } from './bluetooth';

const defaultBase = 6200;
const travel = 6500;
const supportedBaseCm = { min: 50, max: 80 };
const limitsFor = (base: number) => ({ min: base / 100, max: (base + travel) / 100 });

const uuid = (id: string) => `99fa${id}-338a-1024-8a49-009c0215f78a`;
export const IDASEN = {
  advertisement: uuid('0001'),
  command: { service: uuid('0001'), id: uuid('0002') },
  panel: { service: uuid('0010'), id: uuid('0011') },
  position: { service: uuid('0020'), id: uuid('0021') },
  target: { service: uuid('0030'), id: uuid('0031') },
};

const linakError = (operation: string, message: string) =>
  new DeskError({ operation: `Linak.${operation}`, message });

const readLimits = Effect.fn('Linak.readLimits')(function* (gatt: GattConnection) {
  const available = gatt.characteristics.some(
    ({ service, id, readable, writable }) =>
      service.toLowerCase() === IDASEN.panel.service &&
      id.toLowerCase() === IDASEN.panel.id &&
      readable &&
      writable,
  );
  if (!available) return yield* linakError('readLimits', 'Desk calibration is unavailable.');
  yield* gatt.write(IDASEN.panel, [0x7f, 0x81, 0x00], true);
  const bytes = yield* gatt.read(IDASEN.panel);
  if (bytes.length !== 5 || bytes[0] !== 1 || bytes[1] !== 3 || bytes[2] !== 1)
    return yield* linakError('readLimits', 'Invalid desk calibration response.');
  const base = bytes[3] | (bytes[4] << 8);
  if (!withinLimits(base / 100, supportedBaseCm))
    return yield* linakError('readLimits', 'Unsupported desk base height.');
  return limitsFor(base);
});

export function decodePosition(bytes: Uint8Array, limits: DeskLimits): Position {
  if (bytes.length !== 4) throw new Error('Invalid Bluetooth desk position payload.');
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const extension = data.getUint16(0, true);
  const heightCm = (Math.round(limits.min * 100) + extension) / 100;
  if (!withinLimits(heightCm, limits)) throw new Error('The desk reported a position outside the supported range.');
  return { heightCm, speedCmPerSecond: data.getInt16(2, true) / 100 };
}

export function encodeTarget(heightCm: number, limits: DeskLimits): number[] {
  if (!withinLimits(heightCm, limits))
    throw new Error(`Height must be between ${limits.min} and ${limits.max} cm.`);
  const offset = Math.round(heightCm * 100) - Math.round(limits.min * 100);
  return [offset & 0xff, offset >> 8];
}

export const linakController: DeskController = {
  advertisements: [IDASEN.advertisement],
  matches: (characteristics) =>
    (
      [
        ['position', 'readable'],
        ['command', 'writable'],
        ['target', 'writable'],
      ] as const
    ).every(([channel, capability]) =>
      characteristics.some(
        (entry) =>
          entry.service.toLowerCase() === IDASEN[channel].service &&
          entry.id.toLowerCase() === IDASEN[channel].id &&
          entry[capability],
      ),
    ),
  controller: 'LINAK',
  readLimits,
  defaultLimits: limitsFor(defaultBase),
  controls,
};

function controls(gatt: GattConnection, limits: DeskLimits): DeskControls {
  const read = gatt
    .read(IDASEN.position)
    .pipe(Effect.flatMap((bytes) => attempt('Linak.decodePosition', () => decodePosition(bytes, limits))));
  const stop = Effect.gen(function* () {
    const command = yield* Effect.result(gatt.write(IDASEN.command, [0xff, 0x00], false));
    const target = yield* Effect.result(gatt.write(IDASEN.target, [0x01, 0x80], false));
    if (Result.isFailure(command) || Result.isFailure(target)) {
      return yield* linakError(
        'stop',
        'Bluetooth stop could not be confirmed. Use the desk’s physical control if needed.',
      );
    }
  });

  const drive = Effect.fn('Linak.drive')(function* (
    target: ReadonlyArray<number>,
    height: number,
    initial: Position,
    signal: AbortSignal,
    report: (position: Position) => void,
  ) {
    yield* gatt.write(IDASEN.command, [0xfe, 0x00], true);
    yield* checkCancelled(signal);
    yield* gatt.write(IDASEN.command, [0xff, 0x00], true);
    const startedAt = yield* monotonicMillis;
    let lastProgressAt = startedAt;
    let bestDistance = Math.abs(initial.heightCm - height);
    let stable = 0;
    let lastWrite = startedAt;
    const direction = Math.sign(height - initial.heightCm);
    let previous = initial.heightCm;
    const pass = Effect.gen(function* () {
      yield* checkCancelled(signal);
      const now = yield* monotonicMillis;
      // Never restart a move after losing the keep-alive window or stalling.
      if (now - lastWrite >= 900)
        return yield* linakError('drive', 'Desk communication was interrupted. Movement stopped.');
      if (now - startedAt >= 45_000)
        return yield* linakError('drive', 'The desk did not reach its target in time.');
      lastWrite = now;
      yield* gatt.write(IDASEN.target, target, true);
      yield* checkCancelled(signal);
      const position = yield* checkCancelled(signal).pipe(Effect.andThen(read), Effect.delay('100 millis'));
      report(position);
      yield* checkCancelled(signal);
      if ((position.heightCm - previous) * direction < -0.15)
        return yield* linakError('drive', 'The desk reversed direction. Check its path before retrying.');
      previous = position.heightCm;
      const distance = Math.abs(position.heightCm - height);
      const readAt = yield* monotonicMillis;
      if (distance + 0.1 < bestDistance) {
        bestDistance = distance;
        lastProgressAt = readAt;
      }
      stable = arrived(position, height) ? stable + 1 : 0;
      if (stable >= 2) return true;
      if (readAt - lastProgressAt >= 1500) {
        return yield* linakError(
          'drive',
          'The desk stalled. Clear its path and check the physical controls before retrying.',
        );
      }
      return false;
    });
    yield* pass.pipe(Effect.repeat({ until: (done) => done }));
  });

  const moveTo = Effect.fn('Linak.moveTo')(function* (
    height: number,
    signal: AbortSignal,
    report: (position: Position) => void,
  ) {
    const target = yield* attempt('Linak.encodeTarget', () => encodeTarget(height, limits));
    yield* checkCancelled(signal);
    const initial = yield* read;
    report(initial);
    yield* checkCancelled(signal);
    if (arrived(initial, height)) return;
    if (initial.speedCmPerSecond !== 0)
      return yield* linakError('moveTo', 'The desk is already moving. Wait until it stops.');
    const outcome = yield* Effect.result(drive(target, height, initial, signal, report)).pipe(
      Effect.onExit(() => stop),
    );
    if (Result.isFailure(outcome)) return yield* Effect.fail(outcome.failure);
  });

  return { read, stop, isConnected: gatt.isConnected, moveTo };
}

const arrived = (position: Position, height: number) =>
  Math.abs(position.heightCm - height) <= 0.5 && position.speedCmPerSecond === 0;
