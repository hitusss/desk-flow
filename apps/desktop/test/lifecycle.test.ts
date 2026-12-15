import { expect, test } from 'bun:test';
import { createController, nativeSleepClock } from '@desk-flow/core';
import { createSimulator } from '@desk-flow/controllers/simulator';
import { desktopLifecycle } from '../src/lifecycle';

async function fixture() {
  const delays: number[] = [];
  const controller = createController(
    { real: createSimulator() },
    { read: async () => null, write: async () => {} },
    undefined,
    nativeSleepClock(async (ms) => {
      delays.push(ms);
      await Bun.sleep(ms);
    }),
  );
  await controller.scan();
  await controller.connect('sim');
  return { controller, state: controller.getSnapshot, delays };
}

test('a flow continues in the tray using native delays for both positioning and countdown', async () => {
  const { controller, delays, state } = await fixture();
  const lifecycle = desktopLifecycle(controller, async () => true);
  const run = controller.startFlow({
    id: 'test',
    name: 'Test',
    steps: [{ id: 'sit', name: 'Sit', durationSeconds: 1, heightCm: 74 }],
  });
  lifecycle.visibility(false);
  await run;
  expect(state().session?.phase).toBe('complete');
  expect(state().position?.heightCm).toBe(74);
  expect(delays).toContain(80);
  expect(delays).toContain(200);
  await controller.moveTo(72);
  expect(state().position?.heightCm).toBe(72);
});

test('browser tabs and minimized windows still pause; late visibility checks cannot undo an unload', async () => {
  const { controller, state } = await fixture();
  desktopLifecycle(controller).visibility(false);
  expect(state().foreground).toBe(false);
  const minimized = desktopLifecycle(controller, async () => false);
  minimized.visibility(true);
  minimized.visibility(false);
  await Bun.sleep(0);
  expect(state().foreground).toBe(false);
  const tray = desktopLifecycle(controller, async () => true);
  tray.visibility(true);
  tray.visibility(false);
  tray.unload();
  await Bun.sleep(0);
  expect(state().foreground).toBe(false);
});

test('tray quit cancels a move and waits for it to settle before the native app exits', async () => {
  const { controller, state } = await fixture();
  const lifecycle = desktopLifecycle(controller, async () => true);
  const move = controller.moveTo(115);
  expect(state().busy).toBe('moving');
  const quitting = lifecycle.quit();
  lifecycle.visibility(true);
  await quitting;
  expect(state().busy).toBeNull();
  expect(state().foreground).toBe(false);
  expect(state().position?.heightCm).toBe(72);
  await move;
});
