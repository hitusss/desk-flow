import * as Effect from 'effect/Effect';
import * as Result from 'effect/Result';
import { attempt, checkCancelled, withinLimits } from '@desk-flow/core';
import type { DeskLink, Position } from '@desk-flow/core';
import type { DeskController, GattConnection } from './bluetooth';

const limits = { min: 62, max: 127 };

const uuid = (id: string) => `99fa${id}-338a-1024-8a49-009c0215f78a`;
export const IDASEN = {
  advertisement: uuid('0001'),
  command: { service: uuid('0001'), id: uuid('0002') },
  position: { service: uuid('0020'), id: uuid('0021') },
  target: { service: uuid('0030'), id: uuid('0031') },
};

export function decodePosition(bytes: Uint8Array): Position {
  if (bytes.length !== 4) throw new Error('Invalid Bluetooth desk position payload.');
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const heightCm = limits.min + data.getUint16(0, true) / 100;
  if (!withinLimits(heightCm, limits))
    throw new Error('The desk reported a position outside the supported range.');
  return { heightCm, speedCmPerSecond: data.getInt16(2, true) / 100 };
}

export function encodeTarget(heightCm: number): number[] {
  if (!withinLimits(heightCm, limits)) throw new Error('Height must be between 62 and 127 cm.');
  const offset = Math.round((heightCm - limits.min) * 100);
  return [offset & 0xff, offset >> 8];
}

export const linakController: DeskController = {
  advertisements: [IDASEN.advertisement],
  profile: { controller: 'LINAK', limits },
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
  open: createLink,
};

function createLink(gatt: GattConnection): DeskLink {
  const read = gatt
    .read(IDASEN.position)
    .pipe(Effect.flatMap((bytes) => attempt(() => decodePosition(bytes))));
  const stop = Effect.gen(function* () {
    const command = yield* Effect.result(gatt.write(IDASEN.command, [0xff, 0x00], false));
    const target = yield* Effect.result(gatt.write(IDASEN.target, [0x01, 0x80], false));
    if (Result.isFailure(command) || Result.isFailure(target)) {
      return yield* Effect.fail(
        new Error('Bluetooth stop could not be confirmed. Use the desk’s physical control if needed.'),
      );
    }
  });

  return {
    read,
    stop,
    close: gatt.close,
    isConnected: gatt.isConnected,
    moveTo: (height, signal, report) =>
      Effect.gen(function* () {
        const target = yield* attempt(() => encodeTarget(height));
        yield* checkCancelled(signal);
        const initial = yield* read;
        report(initial);
        yield* checkCancelled(signal);
        const arrived = (position: Position) =>
          Math.abs(position.heightCm - height) <= 0.5 && position.speedCmPerSecond === 0;
        if (arrived(initial)) return;
        if (initial.speedCmPerSecond !== 0)
          return yield* Effect.fail(new Error('The desk is already moving. Wait until it stops.'));

        const outcome = yield* Effect.result(
          Effect.gen(function* () {
            yield* gatt.write(IDASEN.command, [0xfe, 0x00], true);
            yield* checkCancelled(signal);
            yield* gatt.write(IDASEN.command, [0xff, 0x00], true);
            const startedAt = performance.now();
            let lastProgressAt = startedAt;
            let bestDistance = Math.abs(initial.heightCm - height);
            let stable = 0;
            let lastWrite = startedAt;
            const direction = Math.sign(height - initial.heightCm);
            let previous = initial.heightCm;
            while (true) {
              yield* checkCancelled(signal);
              const now = performance.now();
              // Never restart a move after losing the keep-alive window or stalling.
              if (now - lastWrite >= 900)
                return yield* Effect.fail(new Error('Desk communication was interrupted. Movement stopped.'));
              if (now - startedAt >= 45_000)
                return yield* Effect.fail(new Error('The desk did not reach its target in time.'));
              lastWrite = now;
              yield* gatt.write(IDASEN.target, target, true);
              yield* checkCancelled(signal);
              yield* Effect.sleep('100 millis');
              yield* checkCancelled(signal);
              const position = yield* read;
              report(position);
              yield* checkCancelled(signal);
              if ((position.heightCm - previous) * direction < -0.15) {
                return yield* Effect.fail(
                  new Error('The desk reversed direction. Check its path before retrying.'),
                );
              }
              previous = position.heightCm;
              const distance = Math.abs(position.heightCm - height);
              if (distance + 0.1 < bestDistance) {
                bestDistance = distance;
                lastProgressAt = performance.now();
              }
              stable = arrived(position) ? stable + 1 : 0;
              if (stable >= 2) return;
              if (performance.now() - lastProgressAt >= 1500) {
                return yield* Effect.fail(
                  new Error(
                    'The desk stalled. Clear its path and check the physical controls before retrying.',
                  ),
                );
              }
            }
          }),
        ).pipe(Effect.onExit(() => stop));
        if (Result.isFailure(outcome)) return yield* Effect.fail(outcome.failure);
      }),
  };
}
