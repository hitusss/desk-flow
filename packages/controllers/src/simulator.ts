import * as Effect from 'effect/Effect';
import { checkCancelled, withinLimits } from '@desk-flow/core';
import type { DeskAdapter } from '@desk-flow/core';

export function createSimulator(): DeskAdapter {
  const limits = { min: 62, max: 127 };
  let position = 72;
  return {
    scan: Effect.succeed([{ id: 'sim', name: 'Virtual desk' }]),
    connect: () =>
      Effect.sync(() => ({
        profile: { controller: 'Simulator', limits },
        link: {
          read: Effect.sync(() => ({ heightCm: position, speedCmPerSecond: 0 })),
          moveTo: (target, signal, report) =>
            Effect.gen(function* () {
              if (!withinLimits(target, limits))
                return yield* Effect.fail(new Error('Height is outside the desk range.'));
              while (Math.abs(position - target) > 0.001) {
                yield* Effect.sleep('80 millis');
                yield* checkCancelled(signal);
                const delta = target - position;
                position += Math.sign(delta) * Math.min(Math.abs(delta), 2);
                report({
                  heightCm: position,
                  speedCmPerSecond: position === target ? 0 : Math.sign(delta) * 25,
                });
              }
            }),
          stop: Effect.void,
          close: Effect.void,
        },
      })),
  };
}
