import * as Effect from 'effect/Effect';
import { checkCancelled, DeskAdapter, withinLimits } from '@desk-flow/core';

export function createSimulator(): DeskAdapter {
  let position = 72;
  const scan = Effect.succeed([{ id: 'sim', name: 'Virtual desk' }]);
  return new DeskAdapter(scan, () =>
    Effect.succeed({
      controller: 'Simulator',
      readLimits: Effect.succeed({ min: 62, max: 127 }),
      close: Effect.void,
      controls: (limits) => ({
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
      }),
    }),
  );
}
