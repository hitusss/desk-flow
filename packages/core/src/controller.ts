import * as Clock from 'effect/Clock';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Result from 'effect/Result';
import * as Schedule from 'effect/Schedule';
import { checkCancelled, monotonicMillis, withinLimits } from './desk';
import type { DeskAdapter, DeskLink, DeskProfile, Device, Position } from './desk';
import { ActionUnavailable, InvalidInput, messageOf, storageIo, TimerInterrupted } from './errors';
import type { DeskError, MoveCancelled, StorageError } from './errors';
import { decodeLibrary, encodeLibrary, nextId, summarizeDesks, validatePresetName, validateFlow } from './flows';
import type { LibraryData, Preset, Flow, SavedDesk, Storage } from './flows';
import type { FlowEvent } from './flow-events';

export type Session = {
  flow: Flow;
  loop: boolean;
  index: number;
  remainingMs: number;
  phase: 'positioning' | 'running' | 'paused' | 'complete';
};
type Busy = 'scanning' | 'connecting' | 'disconnecting' | 'reading' | 'moving' | 'session' | 'stopping';
export type Snapshot = {
  simulated: boolean;
  simulatorAvailable: boolean;
  profile: DeskProfile | null;
  presets: ReadonlyArray<Preset>;
  device: Device | null;
  found: ReadonlyArray<Device> | null;
  position: Position | null;
  flows: ReadonlyArray<Flow>;
  session: Session | null;
  busy: Busy | null;
  loading: boolean;
  libraryReady: boolean;
  savedDesks: ReadonlyArray<SavedDesk>;
  saving: boolean;
  foreground: boolean;
  error: string | null;
};

type ControllerError =
  | DeskError
  | MoveCancelled
  | StorageError
  | InvalidInput
  | ActionUnavailable
  | TimerInterrupted;

const countdownTicks = Schedule.spaced('200 millis').pipe(
  Schedule.setInputType<number>(),
  Schedule.modifyDelay(({ input, duration }) =>
    Effect.succeed(Duration.millis(Math.min(input, Duration.toMillis(duration)))),
  ),
);

export const deskKeyFor = (device: Device, simulated: boolean) =>
  `${simulated ? 'simulator' : 'bluetooth'}:${device.id}`;

export function createController(
  adapters: { real: DeskAdapter; simulator?: DeskAdapter },
  storage: Storage,
  onFlowEvent?: (event: FlowEvent) => void | Promise<void>,
  clock: Clock.Clock = Effect.runSync(Clock.clockWith(Effect.succeed)),
) {
  const run = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.runPromise(Effect.provideService(effect, Clock.Clock, clock));
  const nowMillis = () => Number(clock.monotonicTimeNanosUnsafe()) / 1_000_000;
  let adapter = adapters.real;
  let link: DeskLink | null = null;
  let cancel: AbortController | null = null;
  let deadline: number | null = null;
  function emitFlowEvent(event: FlowEvent) {
    if (!onFlowEvent) return;
    // Notifications never hold up a timer or interrupt desk control.
    void Promise.resolve()
      .then(() => onFlowEvent(event))
      .catch(() => undefined);
  }
  let saved: LibraryData = { flows: [], presets: [] };
  let snapshot: Snapshot = {
    simulated: false,
    simulatorAvailable: adapters.simulator !== undefined,
    profile: null,
    presets: [],
    device: null,
    found: null,
    position: null,
    flows: [],
    session: null,
    busy: null,
    loading: false,
    libraryReady: false,
    savedDesks: [],
    saving: false,
    foreground: true,
    error: null,
  };
  const listeners = new Set<() => void>();
  function update(patch: Partial<Snapshot>) {
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) listener();
  }
  const updatePosition = (position: Position) => update({ position });
  const showError = (error: unknown) => update({ error: messageOf(error) });
  const ready = () => snapshot.foreground && snapshot.busy === null;

  function clearConnection(error: string | null = null) {
    link = null;
    update({
      device: null,
      profile: null,
      position: null,
      found: null,
      session: null,
      flows: [],
      presets: [],
      error,
    });
  }

  function deskTask(busy: Busy, task: Effect.Effect<void, ControllerError>) {
    update({ busy, error: null });
    return run(
      task.pipe(
        Effect.catchTag('MoveCancelled', () => Effect.void),
        Effect.catch((error) => Effect.sync(() => showError(error))),
        Effect.ensuring(Effect.sync(() => update({ busy: null }))),
      ),
    );
  }

  const deskKey = () => snapshot.device && deskKeyFor(snapshot.device, snapshot.simulated);
  const visiblePresets = (key = deskKey()) => saved.presets.filter((preset) => preset.deskKey === key);
  const visibleFlows = (key = deskKey()) =>
    saved.flows.filter((entry) => entry.deskKey === key).map(({ flow }) => flow);
  const libraryView = () => ({
    savedDesks: summarizeDesks(saved),
    flows: visibleFlows(),
    presets: visiblePresets(),
  });

  const commitChange = Effect.fn('Controller.commit')(function* (
    change: (library: LibraryData) => Effect.Effect<LibraryData, ControllerError>,
  ) {
    if (!snapshot.libraryReady)
      return yield* new ActionUnavailable({ message: 'Saved data could not be loaded. Retry loading it first.' });
    if (snapshot.saving) return yield* new ActionUnavailable({ message: 'A save is already in progress.' });
    update({ saving: true });
    yield* Effect.gen(function* () {
      const next = yield* change(saved);
      const encoded = yield* encodeLibrary(next);
      yield* storageIo('Library.write', () => storage.write(encoded));
      saved = next;
      update(libraryView());
    }).pipe(Effect.ensuring(Effect.sync(() => update({ saving: false }))));
  });
  const commit = (change: (library: LibraryData) => Effect.Effect<LibraryData, ControllerError>) =>
    run(commitChange(change));

  function pauseSession(useDeadline: boolean) {
    const session = snapshot.session;
    if (!session || session.phase === 'complete' || session.phase === 'paused') return;
    cancel?.abort();
    const remainingMs =
      !useDeadline || deadline === null ? session.remainingMs : Math.max(0, deadline - nowMillis());
    deadline = null;
    update({ session: { ...session, phase: 'paused', remainingMs } });
  }
  const pause = () => pauseSession(true);

  const countdown = Effect.fn('Controller.countdown')(function* (
    desk: DeskLink,
    signal: AbortSignal,
    active: Session,
  ) {
    const startedAt = yield* monotonicMillis;
    const endsAt = startedAt + active.remainingMs;
    deadline = endsAt;
    let tickAt = startedAt;
    let lastRead = startedAt;
    const interrupted = Effect.suspend(() => {
      pauseSession(false);
      return Effect.fail(new TimerInterrupted());
    });
    const tick = Effect.gen(function* () {
      const now = yield* monotonicMillis;
      if (now - tickAt > 2000 && !signal.aborted) return yield* interrupted;
      liveness(signal);
      yield* checkCancelled(signal);
      let left = Math.max(0, endsAt - now);
      if (left > 0 && now - lastRead >= 2000) {
        updatePosition(yield* desk.read);
        lastRead = yield* monotonicMillis;
        if (lastRead - tickAt > 2000 && !signal.aborted) return yield* interrupted;
        yield* checkCancelled(signal);
        left = Math.max(0, endsAt - lastRead);
      }
      if (left > 0) update({ session: { ...active, phase: 'running', remainingMs: left } });
      tickAt = yield* monotonicMillis;
      return left;
    });
    yield* tick.pipe(Effect.repeat({ schedule: countdownTicks, while: (left) => left > 0 }));
    deadline = null;
  });

  const runSession = Effect.fn('Controller.runSession')(function* (
    desk: DeskLink,
    signal: AbortSignal,
    session: Session,
  ) {
    let remainingMs = session.remainingMs;
    let index = session.index;
    while (true) {
      liveness(signal);
      yield* checkCancelled(signal);
      const step = session.flow.steps[index];
      const active: Session = { ...session, index, remainingMs, phase: 'running' };
      if (step.heightCm !== undefined) {
        update({ session: { ...active, phase: 'positioning' } });
        yield* desk.moveTo(step.heightCm, signal, updatePosition);
        yield* checkCancelled(signal);
      }
      yield* countdown(desk, signal, active);
      const nextIndex = index + 1 < session.flow.steps.length ? index + 1 : session.loop ? 0 : null;
      if (nextIndex === null) break;
      const next = session.flow.steps[nextIndex];
      emitFlowEvent({
        type: 'step-finished',
        flowName: session.flow.name,
        stepName: step.name,
        nextStepName: next.name,
        nextStep: nextIndex + 1,
        totalSteps: session.flow.steps.length,
      });
      index = nextIndex;
      remainingMs = next.durationSeconds * 1000;
    }
    update({
      session: { ...session, index: session.flow.steps.length - 1, remainingMs: 0, phase: 'complete' },
    });
    emitFlowEvent({ type: 'flow-completed', flowName: session.flow.name });
  });

  function launch(session: Session) {
    if (!ready() || !link) return;
    const desk = link;
    const control = new AbortController();
    cancel = control;
    update({ session });
    return deskTask(
      'session',
      runSession(desk, control.signal, session).pipe(
        Effect.onError(() => Effect.sync(pause)),
        Effect.ensuring(
          Effect.sync(() => {
            cancel = null;
            deadline = null;
          }),
        ),
      ),
    );
  }

  function liveness(signal: AbortSignal) {
    if (!signal.aborted && !snapshot.foreground) pause();
  }

  function canRun(flow: Flow) {
    if (!ready() || snapshot.saving) return false;
    const limits = snapshot.profile?.limits;
    if (!link || !limits) {
      showError('Connect a desk first.');
      return false;
    }
    if (flow.steps.some(({ heightCm }) => heightCm !== undefined && !withinLimits(heightCm, limits))) {
      showError(`This flow needs heights between ${limits.min} and ${limits.max} cm.`);
      return false;
    }
    return true;
  }

  const refreshAfterStop = Effect.fn('Controller.refreshAfterStop')(function* (desk: DeskLink) {
    yield* desk.read.pipe(
      Effect.tap((position) => Effect.sync(() => updatePosition(position))),
      Effect.delay('100 millis'),
      Effect.repeat({ times: 4, until: (position) => position.speedCmPerSecond === 0 }),
    );
  });

  function startManualMove(heightCm: number) {
    const desk = link;
    const limits = snapshot.profile?.limits;
    if (!ready() || !desk || !limits || (snapshot.session && snapshot.session.phase !== 'complete')) return;
    if (!withinLimits(heightCm, limits)) {
      showError(`Enter a height from ${limits.min} to ${limits.max} cm.`);
      return;
    }
    const control = new AbortController();
    cancel = control;
    const done = deskTask(
      'moving',
      desk.moveTo(heightCm, control.signal, updatePosition).pipe(
        Effect.onExit(() =>
          control.signal.aborted && snapshot.foreground
            ? refreshAfterStop(desk).pipe(
                Effect.catch((error) =>
                  Effect.sync(() =>
                    showError(`Could not read the height after stopping: ${error.message}`),
                  ),
                ),
              )
            : Effect.void,
        ),
        Effect.ensuring(
          Effect.sync(() => {
            cancel = null;
          }),
        ),
      ),
    );
    return { done, release: () => control.abort() };
  }

  let started = false;
  const controller = {
    async startup() {
      if (started) return;
      started = true;
      await controller.load();
      if (!ready() || link || snapshot.simulated || snapshot.found || !snapshot.libraryReady) return;
      const known = snapshot.savedDesks.filter(({ deskKey }) => deskKey.startsWith('bluetooth:'));
      const id = saved.lastBluetoothId ??
        (known.length === 1 ? known[0].deskKey.slice('bluetooth:'.length) : null);
      if (!id) return;
      await controller.scan();
      await controller.connect(id);
    },
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    clearError: () => update({ error: null }),
    async load() {
      if (snapshot.loading || snapshot.libraryReady) return;
      update({ loading: true, error: null });
      await run(
        storageIo('Library.read', () => storage.read()).pipe(
          Effect.flatMap((raw) => (raw === null ? Effect.succeed(saved) : decodeLibrary(raw))),
          Effect.tap((library) =>
            Effect.sync(() => {
              saved = library;
              update({ ...libraryView(), libraryReady: true });
            }),
          ),
          Effect.catch((error) => Effect.sync(() => showError(`Could not load saved data: ${error.message}`))),
          Effect.ensuring(Effect.sync(() => update({ loading: false }))),
        ),
      );
    },
    async deleteSavedData(target: 'all' | { deskKey: string }) {
      if (snapshot.session && snapshot.session.phase !== 'complete') {
        throw new Error('End the flow before deleting saved data.');
      }
      if (snapshot.busy) throw new Error('Wait for the desk to be idle before deleting saved data.');
      await commit(({ flows, presets, lastBluetoothId }) => {
        if (target === 'all') return Effect.succeed({ flows: [], presets: [] });
        const keep = ({ deskKey }: { deskKey: string }) => deskKey !== target.deskKey;
        return Effect.succeed({
          ...(lastBluetoothId && target.deskKey !== `bluetooth:${lastBluetoothId}` ? { lastBluetoothId } : {}),
          flows: flows.filter(keep),
          presets: presets.filter(keep),
        });
      });
      if (snapshot.session?.phase === 'complete' && (target === 'all' || target.deskKey === deskKey())) {
        update({ session: null });
      }
    },
    async saveFlow(flow: Flow) {
      const key = deskKey();
      if (!key) throw new Error('Connect a desk before saving a flow.');
      return commit((library) =>
        validateFlow(flow).pipe(Effect.map((valid) => {
          const matches = (entry: LibraryData['flows'][number]) =>
            entry.deskKey === key && entry.flow.id === valid.id;
          const item = { deskKey: key, flow: valid };
          const flows = library.flows.some(matches)
            ? library.flows.map((entry) => (matches(entry) ? item : entry))
            : [...library.flows, item];
          return { ...library, flows };
        })),
      );
    },
    async deleteFlow(id: string) {
      const key = deskKey();
      if (!key) throw new Error('Connect a desk before deleting a flow.');
      return commit((library) =>
        Effect.succeed({
          ...library,
          flows: library.flows.filter((entry) => entry.deskKey !== key || entry.flow.id !== id),
        }),
      );
    },
    async savePosition(name: string) {
      const desk = link;
      const key = deskKey();
      const limits = snapshot.profile?.limits;
      if (
        !key ||
        !desk ||
        !limits ||
        !ready() ||
        (snapshot.session && snapshot.session.phase !== 'complete')
      ) {
        throw new Error('Connect a desk and wait for it to stop before saving a position.');
      }
      await run(
        Effect.gen(function* () {
          const valid = yield* validatePresetName(name);
          if (visiblePresets().some((preset) => preset.name.toLowerCase() === valid.toLowerCase())) {
            return yield* new InvalidInput({ message: 'A position with that name already exists for this desk.' });
          }
          update({ busy: 'reading' });
          yield* commitChange((library) =>
            Effect.gen(function* () {
              const position = yield* desk.read;
              updatePosition(position);
              if (position.speedCmPerSecond !== 0 || !withinLimits(position.heightCm, limits)) {
                return yield* new InvalidInput({
                  message: 'Wait for the desk to stop at a valid height before saving.',
                });
              }
              return {
                ...library,
                presets: [
                  ...library.presets,
                  { id: nextId(), deskKey: key, name: valid, heightCm: position.heightCm },
                ],
              };
            }),
          ).pipe(Effect.ensuring(Effect.sync(() => update({ busy: null }))));
        }),
      );
    },
    async reorderPosition(id: string, targetId: string) {
      const key = deskKey();
      if (!key) throw new Error('Connect a desk before reordering positions.');
      if (snapshot.busy || (snapshot.session && snapshot.session.phase !== 'complete')) {
        throw new Error('Wait for the desk to be idle before reordering positions.');
      }
      const ordered = visiblePresets(key);
      const from = ordered.findIndex((preset) => preset.id === id);
      const to = ordered.findIndex((preset) => preset.id === targetId);
      if (from < 0 || to < 0) throw new Error('Saved positions have changed. Try again.');
      if (from === to) return;
      const [moved] = ordered.splice(from, 1);
      ordered.splice(to, 0, moved);
      return commit((library) => {
        let index = 0;
        return Effect.succeed({
          ...library,
          presets: library.presets.map((preset) => (preset.deskKey === key ? ordered[index++] : preset)),
        });
      });
    },
    deletePosition(id: string) {
      const key = deskKey();
      return commit((library) =>
        Effect.succeed({
          ...library,
          presets: library.presets.filter((preset) => preset.id !== id || preset.deskKey !== key),
        }),
      );
    },
    setSimulated(simulated: boolean) {
      if (!ready() || link) return;
      const selected = simulated ? adapters.simulator : adapters.real;
      if (!selected) return;
      adapter = selected;
      update({ simulated, found: null, error: null, session: null });
    },
    scan() {
      if (!ready() || link) return;
      update({ found: null });
      return deskTask('scanning', adapter.scan.pipe(Effect.map((found) => update({ found }))));
    },
    connect(id: string) {
      if (!ready() || link) return;
      const device = snapshot.found?.find((found) => found.id === id);
      if (!device) return;
      return deskTask(
        'connecting',
        Effect.gen(function* () {
          const { link: connection, profile } = yield* adapter.connect(id);
          const position = yield* connection.read.pipe(
            Effect.onError(() => connection.close.pipe(Effect.ignore)),
          );
          if (!snapshot.simulated && snapshot.libraryReady && saved.lastBluetoothId !== id) {
            yield* commitChange((library) => Effect.succeed({ ...library, lastBluetoothId: id })).pipe(
              Effect.catch((error) =>
                Effect.sync(() => showError(`Could not remember desk: ${error.message}`)),
              ),
            );
          }
          link = connection;
          const key = deskKeyFor(device, snapshot.simulated);
          update({
            device,
            profile,
            position,
            found: null,
            presets: visiblePresets(key),
            flows: visibleFlows(key),
          });
        }),
      );
    },
    disconnect() {
      if (!ready() || !link) return;
      const desk = link;
      pause();
      return deskTask('disconnecting', desk.close.pipe(Effect.ensuring(Effect.sync(clearConnection))));
    },
    async checkConnection() {
      const desk = link;
      if (!ready() || !desk?.isConnected) return;
      // Only ask the OS for connection status while the desk is idle.
      const connected = await run(
        desk.isConnected.pipe(Effect.match({ onFailure: () => true, onSuccess: (connected) => connected })),
      );
      if (connected || desk !== link || !ready()) return;
      return deskTask(
        'disconnecting',
        desk.close.pipe(
          Effect.ignore,
          Effect.map(() => clearConnection('Connection lost. Scan for your desk to reconnect.')),
        ),
      );
    },
    refresh() {
      if (!ready() || !link) return;
      return deskTask('reading', link.read.pipe(Effect.map(updatePosition)));
    },
    moveTo(heightCm: number) {
      return startManualMove(heightCm)?.done;
    },
    holdMove(direction: 'up' | 'down') {
      const limits = snapshot.profile?.limits;
      if (!limits) return;
      return startManualMove(direction === 'up' ? limits.max : limits.min)?.release;
    },
    startFlow(flow: Flow, { loop = false }: { loop?: boolean } = {}) {
      if (snapshot.session && snapshot.session.phase !== 'complete') return;
      const result = Effect.runSync(Effect.result(validateFlow(flow)));
      if (Result.isFailure(result)) {
        showError(result.failure);
        return;
      }
      const validated = result.success;
      if (!canRun(validated)) return;
      return launch({
        flow: validated,
        loop,
        index: 0,
        remainingMs: validated.steps[0].durationSeconds * 1000,
        phase: validated.steps[0].heightCm === undefined ? 'running' : 'positioning',
      });
    },
    pause,
    resume() {
      const session = snapshot.session;
      if (session?.phase === 'paused' && canRun(session.flow)) return launch(session);
    },
    endSession() {
      pause();
      update({ session: null });
    },
    stop() {
      if (cancel) {
        cancel.abort();
        pause();
      } else if (ready() && link) {
        pause();
        return deskTask('stopping', link.stop);
      }
    },
    setForeground(foreground: boolean) {
      if (foreground === snapshot.foreground) return;
      if (!foreground) {
        cancel?.abort();
        pauseSession(false);
      }
      update({ foreground });
    },
  };
  return controller;
}

export type Controller = ReturnType<typeof createController>;
