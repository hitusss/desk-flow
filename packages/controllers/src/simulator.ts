import * as Effect from 'effect/Effect';
import { checkCancelled, DeskAdapter, DeskError, withinLimits } from '@desk-flow/core';
import type { DeskLimits, Position } from '@desk-flow/core';

export function createSimulator(): DeskAdapter {
  let position = 72;
  const scan = Effect.succeed([{ id: 'sim', name: 'Virtual desk' }]);
  const moveTo = (limits: DeskLimits) =>
    Effect.fn('Simulator.moveTo')(function* (
      target: number,
      signal: AbortSignal,
      report: (position: Position) => void,
    ) {
      if (!withinLimits(target, limits))
        return yield* new DeskError({ operation: 'Simulator.moveTo', message: 'Height is outside the desk range.' });
      const reached = () => Math.abs(position - target) <= 0.001;
      if (reached()) return;
      const step = checkCancelled(signal).pipe(
        Effect.andThen(
          Effect.sync(() => {
            const delta = target - position;
            position += Math.sign(delta) * Math.min(Math.abs(delta), 2);
            report({ heightCm: position, speedCmPerSecond: position === target ? 0 : Math.sign(delta) * 25 });
          }),
        ),
      );
      yield* step.pipe(Effect.delay('80 millis'), Effect.repeat({ until: reached }));
    });
  return new DeskAdapter(scan, () =>
    Effect.succeed({
      controller: 'Simulator',
      readLimits: Effect.succeed({ min: 62, max: 127 }),
      close: Effect.void,
      controls: (limits) => ({
        read: Effect.sync(() => ({ heightCm: position, speedCmPerSecond: 0 })),
        moveTo: moveTo(limits),
        stop: Effect.void,
      }),
    }),
  );
}
