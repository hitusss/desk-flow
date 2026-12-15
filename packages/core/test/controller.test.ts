import { describe, expect, test } from 'bun:test';
import * as Effect from 'effect/Effect';
import * as Scope from 'effect/Scope';
import { TestClock } from 'effect/testing';
import { checkCancelled, createController, DeskAdapter, DeskError, fromDraft, toDraft } from '../src';
import type { Controller, Flow, FlowEvent, Storage } from '../src';

const flow: Flow = {
  id: 'my-flow',
  name: 'Two steps',
  steps: [
    { id: 'sit', name: 'Sit and focus', heightCm: 75, durationSeconds: 1 },
    { id: 'stand', name: 'Stand and stretch', heightCm: 102, durationSeconds: 1 },
  ],
};

function memoryStorage(initial: string | null = null) {
  let value = initial;
  return {
    read: async () => value,
    write: async (next: string) => {
      value = next;
    },
  };
}

function testClock() {
  return Effect.runSync(TestClock.make().pipe(Effect.provideService(Scope.Scope, Scope.makeUnsafe())));
}

function fixture(storage: Storage = memoryStorage(), withSimulator = true) {
  const clock = testClock();
  const moves: number[] = [];
  const events: FlowEvent[] = [];
  let heightCm = 72;
  let speedCmPerSecond = 0;
  let connected = false;
  let failInitialRead = false;
  let release: (() => void) | null = null;
  let blocked: Promise<void> | null = null;
  let error: DeskError | null = null;
  const real = new DeskAdapter(
    Effect.succeed([
      { id: 'desk', name: 'Desk nearby' },
      { id: 'another', name: 'Other desk' },
    ]),
    () =>
      Effect.sync(() => {
        connected = true;
      }).pipe(
        Effect.map(() => ({
          controller: 'Test controller',
          readLimits: Effect.succeed({ min: 62, max: 120 }),
          close: Effect.sync(() => {
            connected = false;
          }),
          controls: () => ({
            read: Effect.suspend(() =>
              failInitialRead
                ? Effect.fail(new DeskError({ operation: 'Test.read', message: 'Cannot read desk height' }))
                : Effect.succeed({ heightCm, speedCmPerSecond }),
            ),
            isConnected: Effect.sync(() => connected),
            moveTo: (target, signal, report) =>
              Effect.gen(function* () {
                yield* checkCancelled(signal);
                moves.push(target);
                const gate = blocked;
                if (gate) yield* Effect.promise(() => gate);
                yield* checkCancelled(signal);
                if (error) return yield* Effect.fail(error);
                heightCm = target;
                report({ heightCm, speedCmPerSecond: 0 });
              }),
            stop: Effect.void,
          }),
        })),
      ),
  );
  return {
    controller: createController(
      withSimulator ? { real, simulator: real } : { real },
      storage,
      (event) => {
        events.push(event);
      },
      clock,
    ),
    clock,
    moves,
    events,
    loseConnection: () => {
      connected = false;
    },
    failRead: () => {
      failInitialRead = true;
    },
    physicallyMove: (height: number, speed = 0) => {
      heightCm = height;
      speedCmPerSecond = speed;
    },
    blockMotion: () => {
      blocked = new Promise<void>((resolve) => {
        release = resolve;
      });
    },
    releaseMotion: () => {
      release?.();
      blocked = null;
    },
    failMotion: (message: string) => {
      error = new DeskError({ operation: 'Test.moveTo', message });
    },
  };
}

async function passTime<A>(clock: TestClock.TestClock, pending: Promise<A> | undefined) {
  let settled = false;
  pending?.then(
    () => (settled = true),
    () => (settled = true),
  );
  while (pending && !settled) await Effect.runPromise(clock.adjust('100 millis'));
  return pending;
}

async function connect(controller: Controller) {
  await controller.scan();
  await controller.connect('desk');
  expect(controller.getSnapshot().device?.id).toBe('desk');
}

function waitForRunning(controller: Controller) {
  return new Promise<void>((resolve) => {
    const test = () => {
      if (controller.getSnapshot().session?.phase === 'running') {
        unsubscribe();
        resolve();
      }
    };
    const unsubscribe = controller.subscribe(test);
    test();
  });
}

describe('automatic connection', () => {
  test('remembers the last real desk without saved items and respects disconnect', async () => {
    const storage = memoryStorage();
    const first = fixture(storage).controller;
    await first.startup();
    expect(first.getSnapshot().found).toBeNull();
    await connect(first);
    await first.saveFlow(flow);
    await first.disconnect();
    await first.scan();
    await first.connect('another');
    await first.disconnect();
    first.setSimulated(true);
    await connect(first);

    const { controller, moves } = fixture(storage);
    await controller.startup();
    expect(controller.getSnapshot()).toMatchObject({ device: { id: 'another' }, flows: [], session: null });
    expect(moves).toEqual([]);
    await controller.disconnect();
    await controller.startup();
    expect(controller.getSnapshot().device).toBeNull();
  });

  test('uses a single existing Bluetooth library and forgets it on deletion', async () => {
    const storage = memoryStorage(JSON.stringify({
      version: 3, flows: [{ deskKey: 'bluetooth:desk', flow }], presets: [],
    }));
    const { controller } = fixture(storage);
    await controller.startup();
    expect(controller.getSnapshot().flows).toEqual([flow]);
    await controller.deleteSavedData({ deskKey: 'bluetooth:desk' });
    const next = fixture(storage).controller;
    await next.startup();
    expect(next.getSnapshot()).toMatchObject({ found: null, device: null });
  });

  test('leaves nearby desks available for manual selection when the remembered desk is absent', async () => {
    const storage = memoryStorage(JSON.stringify({ version: 3, flows: [], presets: [], lastBluetoothId: 'away' }));
    const { controller } = fixture(storage);
    await controller.startup();
    expect(controller.getSnapshot()).toMatchObject({ device: null, busy: null, error: null });
    await controller.connect('desk');
    expect(controller.getSnapshot().device?.id).toBe('desk');
  });
});

describe('flow library', () => {
  test('starts empty and requires a connected desk to save a flow', async () => {
    const { controller } = fixture();
    await controller.load();
    await expect(controller.saveFlow(flow)).rejects.toThrow('Connect a desk');
    await connect(controller);
    expect(controller.getSnapshot().flows).toEqual([]);
  });

  test('edits durations in minutes without changing precision of saved seconds', () => {
    const draft = toDraft({ ...flow, steps: [{ ...flow.steps[0], durationSeconds: 91 }] });
    expect(draft.steps[0].minutes).toBe('1.517');
    expect(fromDraft(draft, undefined).steps[0].durationSeconds).toBe(91);
    draft.steps[0].minutes = '2,5';
    expect(fromDraft(draft, undefined).steps[0].durationSeconds).toBe(150);
    draft.steps[0].minutes = '1440.1';
    expect(() => fromDraft(draft, undefined)).toThrow('enter a duration in minutes');
  });

  test('keeps a selected preset visible on edit but preserves its height if the preset is gone', () => {
    const preset = { id: 'sitting', deskKey: 'desk', name: 'Sitting', heightCm: 73.69 };
    const draft = toDraft(flow);
    draft.steps[0].height = { kind: 'preset', id: preset.id, heightCm: preset.heightCm };
    const saved = fromDraft(draft, { min: 62, max: 120 });
    expect(saved.steps[0]).toMatchObject({ heightCm: 73.69, presetId: 'sitting' });
    expect(toDraft(saved, [preset]).steps[0].height).toEqual(draft.steps[0].height);
    expect(toDraft(saved).steps[0].height).toEqual({ kind: 'custom', text: '73.69' });
  });

  test('saves and reloads a step without a height and still rejects invalid supplied heights', async () => {
    const storage = memoryStorage();
    const { controller } = fixture(storage);
    const limits = { min: 62, max: 120 };
    const draft = toDraft(flow);
    draft.steps[0].height = { kind: 'none' };
    const timerFlow = fromDraft(draft, limits);
    expect(timerFlow.steps[0]).not.toHaveProperty('heightCm');
    await controller.load();
    await connect(controller);
    await controller.saveFlow(timerFlow);
    const reloaded = fixture(storage).controller;
    await reloaded.load();
    await connect(reloaded);
    expect(toDraft(reloaded.getSnapshot().flows[0]).steps.map(({ height }) => height)).toEqual([
      { kind: 'none' },
      { kind: 'custom', text: '102' },
    ]);
    draft.steps[0].height = { kind: 'custom', text: '' };
    expect(() => fromDraft(draft, limits)).toThrow('enter a custom height or choose No change');
    draft.steps[0].height = { kind: 'custom', text: '50' };
    expect(() => fromDraft(draft, limits)).toThrow('set a height from 62 to 120');
  });
  test('saves, reloads, edits and deletes a named sequence', async () => {
    const storage = memoryStorage();
    const first = fixture(storage).controller;
    await first.load();
    await connect(first);
    await first.saveFlow({ ...flow, name: '   Morning flow  ' });
    const second = fixture(storage).controller;
    await second.load();
    await connect(second);
    expect(second.getSnapshot().flows.find(({ id }) => id === flow.id)).toEqual({
      ...flow,
      name: 'Morning flow',
    });
    await second.saveFlow({ ...flow, steps: [...flow.steps].reverse() });
    expect(second.getSnapshot().flows.find(({ id }) => id === flow.id)?.steps[0].id).toBe('stand');
    await second.deleteFlow(flow.id);
    expect(second.getSnapshot().flows.find(({ id }) => id === flow.id)).toBeUndefined();
  });

  test('deletes one disconnected desk without affecting another desk or the simulator', async () => {
    const storage = memoryStorage();
    const { controller } = fixture(storage);
    await controller.load();
    await connect(controller);
    await controller.saveFlow(flow);
    await controller.savePosition('Reading');
    await controller.disconnect();
    await controller.scan();
    await controller.connect('another');
    await controller.saveFlow(flow);
    await controller.disconnect();
    controller.setSimulated(true);
    await connect(controller);
    await controller.savePosition('Virtual');
    await controller.disconnect();

    const reloaded = fixture(storage).controller;
    await reloaded.load();
    const other = { deskKey: 'bluetooth:another', flowCount: 1, positionCount: 0 };
    const simulator = { deskKey: 'simulator:desk', flowCount: 0, positionCount: 1 };
    expect(reloaded.getSnapshot().savedDesks).toEqual([
      { deskKey: 'bluetooth:desk', flowCount: 1, positionCount: 1 },
      other,
      simulator,
    ]);
    await reloaded.deleteSavedData({ deskKey: 'bluetooth:desk' });
    const next = fixture(storage).controller;
    await next.load();
    expect(next.getSnapshot().savedDesks).toEqual([other, simulator]);
    await connect(next);
    expect(next.getSnapshot()).toMatchObject({ flows: [], presets: [] });
  });

  test('clears the connected desk immediately and can delete all libraries without disconnecting', async () => {
    const storage = memoryStorage();
    const { controller } = fixture(storage);
    await controller.load();
    await connect(controller);
    await controller.saveFlow(flow);
    await controller.savePosition('Reading');
    await controller.deleteSavedData({ deskKey: 'bluetooth:desk' });
    expect(controller.getSnapshot()).toMatchObject({ flows: [], presets: [], savedDesks: [] });
    await controller.saveFlow(flow);
    await controller.disconnect();
    controller.setSimulated(true);
    await connect(controller);
    await controller.savePosition('Virtual');
    await controller.deleteSavedData('all');
    expect(controller.getSnapshot()).toMatchObject({
      device: { id: 'desk' },
      flows: [],
      presets: [],
      savedDesks: [],
    });
    const next = fixture(storage).controller;
    await next.load();
    expect(next.getSnapshot()).toMatchObject({ libraryReady: true, savedDesks: [] });
  });

  test('protects running and paused flows and keeps data visible if deletion fails', async () => {
    const storage = memoryStorage();
    const { controller, clock } = fixture(storage);
    await controller.load();
    await connect(controller);
    await controller.saveFlow(flow);
    const run = controller.startFlow(flow);
    await waitForRunning(controller);
    await expect(controller.deleteSavedData('all')).rejects.toThrow('End the flow');
    controller.pause();
    await passTime(clock, run);
    await expect(controller.deleteSavedData({ deskKey: 'bluetooth:desk' })).rejects.toThrow('End the flow');
    controller.endSession();
    storage.write = async () => {
      throw new Error('disk full');
    };
    await expect(controller.deleteSavedData('all')).rejects.toThrow('disk full');
    expect(controller.getSnapshot()).toMatchObject({ flows: [flow], saving: false });
    expect(controller.getSnapshot().savedDesks).toHaveLength(1);
  });

  test('does not overwrite unreadable storage or commit a failed write', async () => {
    const storage = memoryStorage('{broken');
    const bad = fixture(storage).controller;
    await bad.load();
    expect(bad.getSnapshot().error).toContain('Could not load');
    await connect(bad);
    await expect(bad.saveFlow(flow)).rejects.toThrow('could not be loaded');
    await expect(bad.deleteSavedData('all')).rejects.toThrow('could not be loaded');
    expect(await storage.read()).toBe('{broken');
    const full = fixture({
      read: async () => null,
      write: async () => {
        throw new Error('disk full');
      },
    }).controller;
    await full.load();
    await connect(full);
    await expect(full.saveFlow(flow)).rejects.toThrow('disk full');
    expect(full.getSnapshot().flows).toHaveLength(0);
  });

  test('rejects invalid duration and duplicate steps', async () => {
    const { controller } = fixture();
    await controller.load();
    await connect(controller);
    await expect(controller.saveFlow({ ...flow, steps: [flow.steps[0], flow.steps[0]] })).rejects.toThrow(
      'distinct',
    );
    await expect(
      controller.saveFlow({ ...flow, steps: [{ ...flow.steps[0], durationSeconds: 0 }] }),
    ).rejects.toThrow('duration');
  });
});

describe('connection lifecycle', () => {
  test('cannot switch to simulated mode when no simulator is configured', async () => {
    const { controller } = fixture(undefined, false);
    controller.setSimulated(true);
    expect(controller.getSnapshot()).toMatchObject({ simulated: false, simulatorAvailable: false });
    await connect(controller);
    expect(controller.getSnapshot().simulated).toBe(false);
  });
  test('discovery and a failed initial read do not open the workspace', async () => {
    const { controller, failRead } = fixture();
    await controller.scan();
    expect(controller.getSnapshot().found?.length).toBeGreaterThan(0);
    expect(controller.getSnapshot().device).toBeNull();
    failRead();
    await controller.connect('desk');
    expect(controller.getSnapshot()).toMatchObject({ device: null, error: 'Cannot read desk height' });
  });

  test('a lost connection clears the connected desk and allows reconnecting', async () => {
    const { controller, loseConnection } = fixture();
    await connect(controller);
    loseConnection();
    await controller.checkConnection();
    expect(controller.getSnapshot()).toMatchObject({
      device: null,
      profile: null,
      session: null,
      position: null,
      busy: null,
    });
    expect(controller.getSnapshot().error).toContain('Connection lost');
    await connect(controller);
    await controller.disconnect();
    expect(controller.getSnapshot().device).toBeNull();
  });
});

describe('saved positions', () => {
  test('persists drag order for one desk without moving it or changing flows', async () => {
    const storage = memoryStorage();
    const { controller, moves, physicallyMove } = fixture(storage);
    await controller.load();
    await connect(controller);
    await controller.savePosition('Reading');
    const [reading] = controller.getSnapshot().presets;
    const linked = {
      ...flow,
      steps: [{ ...flow.steps[0], presetId: reading.id, heightCm: reading.heightCm }],
    };
    await controller.saveFlow(linked);
    await controller.disconnect();
    await controller.scan();
    await controller.connect('another');
    await controller.savePosition('Other');
    const [other] = controller.getSnapshot().presets;
    await controller.disconnect();
    await connect(controller);
    physicallyMove(108);
    await controller.savePosition('Standing');
    physicallyMove(80);
    await controller.savePosition('Writing');
    const [, standing, writing] = controller.getSnapshot().presets;
    await expect(controller.reorderPosition(other.id, reading.id)).rejects.toThrow('changed');
    await expect(controller.reorderPosition(writing.id, other.id)).rejects.toThrow('changed');
    await controller.reorderPosition(reading.id, writing.id);
    expect(controller.getSnapshot().presets).toEqual([standing, writing, reading]);
    await controller.reorderPosition(writing.id, standing.id);
    expect(moves).toEqual([]);

    const next = fixture(storage).controller;
    await next.load();
    await connect(next);
    expect(next.getSnapshot().presets).toEqual([writing, standing, reading]);
    expect(next.getSnapshot().flows).toEqual([linked]);
    await next.disconnect();
    await next.scan();
    await next.connect('another');
    expect(next.getSnapshot().presets).toEqual([other]);
  });

  test('ignores a drop in place and keeps the original order when saving fails', async () => {
    const storage = memoryStorage();
    const { controller } = fixture(storage);
    await controller.load();
    await connect(controller);
    await controller.savePosition('Reading');
    await controller.savePosition('Standing');
    const presets = controller.getSnapshot().presets;
    const [first, second] = presets;
    storage.write = async () => {
      throw new Error('disk full');
    };
    await controller.reorderPosition(first.id, first.id);
    await expect(controller.reorderPosition(first.id, second.id)).rejects.toThrow('disk full');
    expect(controller.getSnapshot()).toMatchObject({ presets, saving: false });
  });

  test('reads the actual height, saves a custom name, and recalls it after reload', async () => {
    const storage = memoryStorage();
    const { controller, physicallyMove } = fixture(storage);
    await controller.load();
    await connect(controller);
    expect(controller.getSnapshot().presets).toEqual([]);
    physicallyMove(82.54);
    await controller.savePosition('  Writing  ');
    expect(controller.getSnapshot().presets[0]).toMatchObject({ name: 'Writing', heightCm: 82.54 });
    await expect(controller.savePosition('writing')).rejects.toThrow('already exists');
    const next = fixture(storage);
    await next.controller.load();
    await connect(next.controller);
    const [saved] = next.controller.getSnapshot().presets;
    await next.controller.moveTo(saved.heightCm);
    expect(next.moves).toEqual([82.54]);
    await next.controller.deletePosition(saved.id);
    expect(next.controller.getSnapshot().presets).toEqual([]);
    const reloaded = fixture(storage).controller;
    await reloaded.load();
    await connect(reloaded);
    expect(reloaded.getSnapshot().presets).toEqual([]);
  });

  test('does not share flows or positions between desks or simulator mode', async () => {
    const { controller } = fixture();
    await controller.load();
    await connect(controller);
    await controller.savePosition('Reading');
    await controller.saveFlow(flow);
    const saved = controller.getSnapshot().presets[0];
    await controller.disconnect();
    expect(controller.getSnapshot().profile).toBeNull();
    await controller.scan();
    await controller.connect('another');
    expect(controller.getSnapshot().presets).toEqual([]);
    await controller.deletePosition(saved.id);
    expect(controller.getSnapshot().flows).toEqual([]);
    await controller.deleteFlow(flow.id);
    await controller.saveFlow({ ...flow, name: 'Other desk’s flow' });
    await controller.disconnect();
    controller.setSimulated(true);
    await connect(controller);
    expect(controller.getSnapshot().presets).toEqual([]);
    expect(controller.getSnapshot().flows).toEqual([]);
    await controller.disconnect();
    controller.setSimulated(false);
    await connect(controller);
    expect(controller.getSnapshot().presets).toEqual([saved]);
    expect(controller.getSnapshot().flows).toEqual([flow]);
  });

  test('rejects invalid names and heights measured while the desk is in motion', async () => {
    const { controller, physicallyMove } = fixture();
    await controller.load();
    await connect(controller);
    await expect(controller.savePosition(' ')).rejects.toThrow('position name');
    physicallyMove(80, 2);
    await expect(controller.savePosition('Writing')).rejects.toThrow('desk to stop');
    expect(controller.getSnapshot().presets).toEqual([]);
  });
});

describe('hold to move', () => {
  function waitForIdle(controller: Controller) {
    return new Promise<void>((resolve) => {
      const check = () => {
        if (controller.getSnapshot().busy === null) {
          unsubscribe();
          resolve();
        }
      };
      const unsubscribe = controller.subscribe(check);
      check();
    });
  }

  test('moves toward the active desk limit only while held and excludes other desk actions', async () => {
    const { controller, clock, moves, blockMotion, releaseMotion } = fixture();
    expect(controller.holdMove('up')).toBeUndefined();
    await connect(controller);
    blockMotion();
    const release = controller.holdMove('up');
    expect(release).toBeFunction();
    expect(controller.getSnapshot().busy).toBe('moving');
    expect(controller.holdMove('down')).toBeUndefined();
    await controller.moveTo(90);
    release?.();
    releaseMotion();
    await passTime(clock, waitForIdle(controller));
    expect(controller.getSnapshot().position?.heightCm).toBe(72);
    expect(moves).toEqual([120]);
    controller.holdMove('down');
    await waitForIdle(controller);
    expect(moves).toEqual([120, 62]);
  });

  test('shows the final desk height after releasing a held move without a manual refresh', async () => {
    const { controller, clock, blockMotion, releaseMotion, physicallyMove } = fixture();
    await connect(controller);
    blockMotion();
    const release = controller.holdMove('up');
    physicallyMove(76.1, 1);
    const unsubscribe = controller.subscribe(() => {
      if (controller.getSnapshot().position?.heightCm === 76.1) physicallyMove(76.4);
    });
    release?.();
    releaseMotion();
    await passTime(clock, waitForIdle(controller));
    unsubscribe();
    expect(controller.getSnapshot().position).toEqual({ heightCm: 76.4, speedCmPerSecond: 0 });
  });

  test('an old release cannot stop a later movement', async () => {
    const { controller, blockMotion, releaseMotion } = fixture();
    await connect(controller);
    const releaseFirst = controller.holdMove('up');
    await waitForIdle(controller);
    blockMotion();
    controller.holdMove('down');
    releaseFirst?.();
    releaseMotion();
    await waitForIdle(controller);
    expect(controller.getSnapshot().position?.heightCm).toBe(62);
  });

  test('leaving the foreground cancels a held move without restarting it', async () => {
    const { controller, moves, blockMotion, releaseMotion } = fixture();
    await connect(controller);
    blockMotion();
    controller.holdMove('up');
    controller.setForeground(false);
    releaseMotion();
    await waitForIdle(controller);
    controller.setForeground(true);
    expect(controller.getSnapshot().position?.heightCm).toBe(72);
    expect(moves).toEqual([120]);
  });
});

describe('flow notifications', () => {
  test('notifies when the timer ends even if the next desk movement has not finished', async () => {
    const { controller, clock, events, blockMotion, releaseMotion } = fixture();
    await connect(controller);
    const first = { id: 'timer', name: 'Timer only', durationSeconds: 1 };
    blockMotion();
    const positioning = new Promise<void>((resolve) => {
      const stop = controller.subscribe(() => {
        const session = controller.getSnapshot().session;
        if (session?.index === 1 && session.phase === 'positioning') {
          stop();
          resolve();
        }
      });
    });
    const run = controller.startFlow({ ...flow, steps: [first, flow.steps[1]] });
    expect(events).toEqual([]);
    await passTime(clock, positioning);
    expect(controller.getSnapshot().session?.phase).toBe('positioning');
    expect(events).toEqual([
      {
        type: 'step-finished',
        flowName: flow.name,
        stepName: first.name,
        nextStepName: flow.steps[1].name,
        nextStep: 2,
        totalSteps: 2,
      },
    ]);
    controller.pause();
    releaseMotion();
    await run;
    await passTime(clock, controller.resume());
    expect(events.map(({ type }) => type)).toEqual(['step-finished', 'flow-completed']);
  });
});

describe('desk control and flow runs', () => {
  test('loops back to the first step, preserves looping on resume, and ends without a completion alert', async () => {
    const { controller, clock, events, moves } = fixture();
    await connect(controller);
    const looped = new Promise<void>((resolve) => {
      const stop = controller.subscribe(() => {
        const session = controller.getSnapshot().session;
        if (moves.length >= 3 && session?.index === 0 && session.phase === 'running') {
          stop();
          resolve();
        }
      });
    });
    const run = controller.startFlow(flow, { loop: true });
    await passTime(clock, looped);
    expect(moves).toEqual([75, 102, 75]);
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({ type: 'step-finished', nextStep: 1 });
    controller.pause();
    await passTime(clock, run);
    const resumed = controller.resume();
    await waitForRunning(controller);
    expect(controller.getSnapshot().session?.loop).toBe(true);
    controller.endSession();
    await passTime(clock, resumed);
    expect(controller.getSnapshot().session).toBeNull();
    expect(events.some(({ type }) => type === 'flow-completed')).toBe(false);
  });
  test('starts timer-only steps without a movement and still moves on later steps with a height', async () => {
    const { controller, clock, moves } = fixture();
    await connect(controller);
    const first = { id: 'timer', name: 'Timer only', durationSeconds: 1 };
    const run = controller.startFlow({ ...flow, steps: [first, flow.steps[1]] });
    await waitForRunning(controller);
    expect(controller.getSnapshot().session).toMatchObject({ index: 0, phase: 'running' });
    expect(moves).toEqual([]);
    await passTime(clock, run);
    expect(moves).toEqual([102]);
    expect(controller.getSnapshot().session?.phase).toBe('complete');
  });
  test('blocks the whole flow up front if any step exceeds the active adapter range', async () => {
    const { controller, moves } = fixture();
    await connect(controller);
    await controller.startFlow({
      ...flow,
      steps: [flow.steps[0], { ...flow.steps[1], heightCm: 126 }],
    });
    expect(controller.getSnapshot().error).toContain('62 and 120');
    expect(moves).toEqual([]);
  });

  test('only connects a selected scan result and only moves within the adapter limits', async () => {
    const { controller, moves } = fixture();
    await controller.connect('desk');
    expect(controller.getSnapshot().device).toBeNull();
    await connect(controller);
    await controller.moveTo(NaN);
    await controller.moveTo(121);
    expect(controller.getSnapshot().error).toContain('62 to 120');
    expect(moves).toEqual([]);
    await controller.moveTo(92.5);
    expect(controller.getSnapshot().position?.heightCm).toBe(92.5);
    expect(moves).toEqual([92.5]);
  });

  test('starts the countdown only after positioning and runs every step in order', async () => {
    const { controller, clock, moves, blockMotion, releaseMotion } = fixture();
    await connect(controller);
    blockMotion();
    const run = controller.startFlow(flow);
    expect(controller.getSnapshot().session?.phase).toBe('positioning');
    expect(controller.getSnapshot().session?.remainingMs).toBe(1000);
    await controller.moveTo(74);
    releaseMotion();
    await passTime(clock, run);
    expect(moves).toEqual([75, 102]);
    expect(controller.getSnapshot().session).toMatchObject({ phase: 'complete', index: 1, remainingMs: 0 });
  });

  test('backgrounding pauses, foregrounding never resumes on its own', async () => {
    const { controller, clock, moves } = fixture();
    await connect(controller);
    const firstRun = controller.startFlow(flow);
    await waitForRunning(controller);
    controller.setForeground(false);
    await passTime(clock, firstRun);
    expect(controller.getSnapshot().session).toMatchObject({ phase: 'paused', index: 0 });
    expect(controller.getSnapshot().session!.remainingMs).toBeGreaterThan(0);
    controller.setForeground(true);
    expect(moves).toEqual([75]);
    const resumed = controller.resume();
    await waitForRunning(controller);
    controller.endSession();
    await passTime(clock, resumed);
    expect(moves).toEqual([75, 75]);
    expect(controller.getSnapshot().session).toBeNull();
  });

  test('Stop cancels positioning and holds the desk lock until the move settles', async () => {
    const { controller, moves, blockMotion, releaseMotion } = fixture();
    await connect(controller);
    blockMotion();
    const run = controller.startFlow(flow);
    controller.stop();
    await controller.resume();
    expect(controller.getSnapshot()).toMatchObject({ busy: 'session', session: { phase: 'paused' } });
    releaseMotion();
    await run;
    expect(moves).toEqual([75]);
    expect(controller.getSnapshot()).toMatchObject({ busy: null, error: null, session: { phase: 'paused' } });
  });

  test('movement failure pauses the step without advancing or losing its time', async () => {
    const { controller, moves, failMotion } = fixture();
    await connect(controller);
    failMotion('Desk stalled');
    await controller.startFlow(flow);
    expect(moves).toEqual([75]);
    expect(controller.getSnapshot()).toMatchObject({
      error: 'Desk stalled',
      session: { phase: 'paused', index: 0, remainingMs: 1000 },
    });
  });
});
