import { expect, test } from 'bun:test';
import * as Effect from 'effect/Effect';
import { DeskAdapter, DeskError } from '../src';
import type { DeskLimits } from '../src';

function fixture(readLimits: Effect.Effect<DeskLimits, DeskError>, defaultLimits?: DeskLimits) {
  const events: string[] = [];
  const adapter = new DeskAdapter(Effect.succeed([]), () =>
    Effect.succeed({
      controller: 'Test desk',
      readLimits: Effect.sync(() => events.push('read limits')).pipe(Effect.flatMap(() => readLimits)),
      defaultLimits,
      controls: (limits) => {
        events.push('controls');
        return {
          read: Effect.succeed({ heightCm: limits.min, speedCmPerSecond: 0 }),
          moveTo: () => Effect.void,
          stop: Effect.void,
        };
      },
      close: Effect.sync(() => {
        events.push('close');
      }),
    }),
  );
  return { connect: () => Effect.runPromise(adapter.connect('desk')), events };
}

test('reads fresh limits before creating controls on every connection, even with defaults', async () => {
  let reported = { min: 62.36, max: 127.36 };
  const { connect, events } = fixture(Effect.sync(() => reported), { min: 62, max: 127 });
  for (const min of [62.36, 63]) {
    reported = { min, max: min + 65 };
    const { profile, link } = await connect();
    expect(profile.limits).toEqual(reported);
    expect((await Effect.runPromise(link.read)).heightCm).toBe(min);
    await Effect.runPromise(link.close);
  }
  expect(events).toEqual(['read limits', 'controls', 'close', 'read limits', 'controls', 'close']);
});

test('invalid readings use the same validated fallback for the profile and controls', async () => {
  const fallback = { min: 60, max: 120 };
  for (const limits of [
    { min: 60, max: 60 },
    { min: 70, max: 60 },
    { min: 0, max: 120 },
    { min: NaN, max: 120 },
    { min: 60, max: Infinity },
  ]) {
    const { connect } = fixture(Effect.succeed(limits), fallback);
    const { profile, link } = await connect();
    expect(profile.limits).toEqual(fallback);
    expect((await Effect.runPromise(link.read)).heightCm).toBe(fallback.min);
  }
});

test('without valid defaults a failed read closes the desk before controls become available', async () => {
  for (const fallback of [undefined, { min: 120, max: 60 }]) {
    const failure = new DeskError({ operation: 'Test.readLimits', message: 'Cannot read limits' });
    const { connect, events } = fixture(Effect.fail(failure), fallback);
    await expect(connect()).rejects.toThrow('Cannot read limits');
    expect(events).toEqual(['read limits', 'close']);
  }
});
