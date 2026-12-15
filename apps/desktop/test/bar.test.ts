import { expect, test } from 'bun:test';
import { createController } from '@desk-flow/core';
import { createSimulator } from '@desk-flow/controllers/simulator';
import { createBar } from '../src/bar';
import { buttonLabel, decode } from '../../omarchy/hitusss.desk-flow/Model.mjs';

const markup = '<img src="https://example.invalid/tracker">';

async function fixture(library: string | null = null) {
  const controller = createController(
    { real: createSimulator(), simulator: createSimulator() },
    { read: async () => library, write: async () => {} },
  );
  const bar = createBar(controller);
  const state = () => decode(JSON.stringify(bar.state()));
  const send = (action: string, args = {}) =>
    bar.dispatch(JSON.stringify({ desk: state().desk, action, at: Date.now(), ...args }));
  await controller.load();
  controller.setSimulated(true);
  await controller.scan();
  await controller.connect('sim');
  await controller.savePosition(markup);
  await controller.saveFlow({
    id: 'work',
    name: markup,
    steps: [{ id: 'sit', name: 'Sit', durationSeconds: 30 }],
  });
  return { bar, controller, send, state };
}

test('publishes the widget model without device keys or flow definitions; labels cannot load markup', async () => {
  const { state } = await fixture();
  const s = state();
  expect(s.simulated).toBe(true);
  expect(s.presets[0]).not.toHaveProperty('deskKey');
  expect(s.flows).toEqual([{ id: 'work', name: markup }]);
  for (const item of [...s.presets, ...s.flows]) expect(buttonLabel(item.name)).not.toContain('<');
  expect(decode('{')).toBeNull();
  expect(decode(JSON.stringify({ ...s, flows: Array(101).fill(s.flows[0]) }))).toBeNull();
  expect(decode(JSON.stringify({ ...s, height: 900 }))).toBeNull();
});

test('a saved height outside the current calibration does not invalidate the widget', async () => {
  const { controller, state } = await fixture(
    JSON.stringify({
      version: 3,
      flows: [],
      presets: [{ id: 'old', deskKey: 'simulator:sim', name: 'Old minimum', heightCm: 61.64 }],
    }),
  );
  expect(controller.getSnapshot().presets).toHaveLength(2);
  expect(state().presets).toEqual([expect.objectContaining({ heightCm: 72 })]);
});

test('moves, recalls saved positions and interrupts a move through the same controller', async () => {
  const { state, send } = await fixture();
  await send('move', { height: 74 });
  expect(state().height).toBe(74);
  await send('preset', { id: state().presets[0].id, height: 110 });
  expect(state().height).toBe(72);
  const move = send('move', { height: 120 });
  expect(state().busy).toBe('moving');
  await send('stop');
  await move;
  expect(state().height).toBe(72);
  expect(state().busy).toBeNull();
});

test('controls an existing flow and preserves the foreground and manual movement guards', async () => {
  const { state, controller, send } = await fixture();
  const run = send('start', { id: 'work', loop: true });
  expect(state().session).toMatchObject({ step: 'Sit', phase: 'running', seconds: 30, loop: true });
  await send('pause');
  await run;
  await send('move', { height: 80 });
  expect(state().height).toBe(72);
  controller.setForeground(false);
  await send('resume');
  expect(state().session.phase).toBe('paused');
  controller.setForeground(true);
  const resumed = send('resume');
  expect(state().session.phase).toBe('running');
  await send('stop');
  await resumed;
  expect(state().session.phase).toBe('paused');
  await send('end');
  expect(state().session).toBeNull();
});

test('ignores malformed, delayed and stale commands, including across reconnections', async () => {
  const { state, controller, send, bar } = await fixture();
  const desk = state().desk;
  bar.dispatch('!');
  await send('move', { at: Date.now() - 3000, height: 73 });
  await send('move', { height: 128 });
  await send('move', { height: '75' });
  await send('start', { id: 'unknown', flow: { steps: [] } });
  expect(state()).toMatchObject({ height: 72, error: null, session: null });
  await controller.disconnect();
  expect(state().desk).toBeNull();
  await controller.scan();
  await controller.connect('sim');
  expect(state().desk).not.toBe(desk);
  await send('move', { desk, height: 74 });
  expect(state().height).toBe(72);
});
