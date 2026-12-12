import { expect, test } from 'bun:test';
import * as Effect from 'effect/Effect';
import { createSimulator } from '../src/simulator';

test('scans, connects and moves a virtual desk without hardware', async () => {
  const simulator = createSimulator();
  const [device] = await Effect.runPromise(simulator.scan);
  expect(device.name).toBe('Virtual desk');
  const { link, profile } = await Effect.runPromise(simulator.connect(device.id));
  expect(profile.controller).toBe('Simulator');
  expect(await Effect.runPromise(link.read)).toMatchObject({ heightCm: 72 });
  await Effect.runPromise(link.moveTo(74, new AbortController().signal, () => undefined));
  expect(await Effect.runPromise(link.read)).toEqual({ heightCm: 74, speedCmPerSecond: 0 });
  await Effect.runPromise(link.close);
});
