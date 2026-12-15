import * as Clock from 'effect/Clock';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import { attempt, checkCancelled, io, messageOf, MoveCancelled, withinLimits } from './desk';
import type { DeskAdapter, DeskLink, DeskProfile, Device, Position } from './desk';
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

export const deskKeyFor = (device: Device, simulated: boolean) =>
  `${simulated ? 'simulator' : 'bluetooth'}:${device.id}`;

export function createController(
  adapters: { real: DeskAdapter; simulator?: DeskAdapter },
  storage: Storage,
  onFlowEvent?: (event: FlowEvent) => void | Promise<void>,
  delay?: (ms: number) => Promise<void>,
) {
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

  async function deskTask(busy: Busy, effect: Effect.Effect<void, Error>) {
    update({ busy, error: null });
    try {
      // A native clock keeps both flow ticks and the adapter's movement keep-alives
      // independent of browser timer throttling when the desktop window is hidden.
      if (delay) {
        effect = Effect.updateService(effect, Clock.Clock, (clock) => {
          const native: Clock.Clock = Object.create(clock);
          native.sleep = (duration) => Effect.promise(() => delay(Math.ceil(Duration.toMillis(duration))));
          return native;
        });
      }
      await Effect.runPromise(effect);
    } catch (error) {
      if (!(error instanceof MoveCancelled)) showError(error);
    } finally {
      update({ busy: null });
    }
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

  async function commit(change: (library: LibraryData) => Effect.Effect<LibraryData, Error>) {
    if (!snapshot.libraryReady) throw new Error('Saved data could not be loaded. Retry loading it first.');
    if (snapshot.saving) throw new Error('A save is already in progress.');
    update({ saving: true });
    try {
      await Effect.runPromise(
        Effect.gen(function* () {
          const next = yield* change(saved);
          yield* io(() => storage.write(encodeLibrary(next)));
          saved = next;
          update(libraryView());
        }),
      );
    } finally {
      update({ saving: false });
    }
  }

  function pauseSession(useDeadline: boolean) {
    const session = snapshot.session;
    if (!session || session.phase === 'complete' || session.phase === 'paused') return;
    cancel?.abort();
    const remainingMs =
      !useDeadline || deadline === null ? session.remainingMs : Math.max(0, deadline - performance.now());
    deadline = null;
    update({ session: { ...session, phase: 'paused', remainingMs } });
  }
  const pause = () => pauseSession(true);

  function launch(session: Session) {
    if (!ready() || !link) return;
    const desk = link;
    const control = new AbortController();
    cancel = control;
    update({ session });
    return deskTask(
      'session',
      Effect.gen(function* () {
        let remainingMs = session.remainingMs;
        let index = session.index;
        while (true) {
          liveness(control.signal);
          yield* checkCancelled(control.signal);
          const step = session.flow.steps[index];
          const active: Session = { ...session, index, remainingMs, phase: 'running' };
          if (step.heightCm !== undefined) {
            update({ session: { ...active, phase: 'positioning' } });
            yield* desk.moveTo(step.heightCm, control.signal, updatePosition);
            yield* checkCancelled(control.signal);
          }
          deadline = performance.now() + remainingMs;
          let left = remainingMs;
          let lastRead = performance.now();
          while (left > 0) {
            update({ session: { ...active, phase: 'running', remainingMs: left } });
            const tickAt = performance.now();
            yield* Effect.sleep(Math.min(200, left));
            if (performance.now() - tickAt > 2000 && !control.signal.aborted) {
              pauseSession(false);
              return yield* Effect.fail(new Error('The timer was interrupted. Resume when you’re ready.'));
            }
            liveness(control.signal);
            yield* checkCancelled(control.signal);
            left = Math.max(0, deadline - performance.now());
            if (left > 0 && performance.now() - lastRead >= 2000) {
              updatePosition(yield* desk.read);
              lastRead = performance.now();
              if (lastRead - tickAt > 2000 && !control.signal.aborted) {
                pauseSession(false);
                return yield* Effect.fail(new Error('The timer was interrupted. Resume when you’re ready.'));
              }
              yield* checkCancelled(control.signal);
              left = Math.max(0, deadline - performance.now());
            }
          }
          deadline = null;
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
      }).pipe(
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

  function refreshAfterStop(desk: DeskLink) {
    return Effect.gen(function* () {
      for (let attempt = 0; attempt < 5; attempt++) {
        yield* Effect.sleep('100 millis');
        const position = yield* desk.read;
        updatePosition(position);
        if (position.speedCmPerSecond === 0) return;
      }
    });
  }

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
                    showError(`Could not read the height after stopping: ${messageOf(error)}`),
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
      try {
        saved = await Effect.runPromise(
          io(() => storage.read()).pipe(
            Effect.flatMap((raw) =>
              raw === null ? Effect.succeed(saved) : attempt(() => decodeLibrary(raw)),
            ),
          ),
        );
        update({ ...libraryView(), libraryReady: true });
      } catch (error) {
        showError(`Could not load saved data: ${messageOf(error)}`);
      } finally {
        update({ loading: false });
      }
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
        attempt(() => {
          const valid = validateFlow(flow);
          const matches = (entry: LibraryData['flows'][number]) =>
            entry.deskKey === key && entry.flow.id === valid.id;
          const item = { deskKey: key, flow: valid };
          const flows = library.flows.some(matches)
            ? library.flows.map((entry) => (matches(entry) ? item : entry))
            : [...library.flows, item];
          return { ...library, flows };
        }),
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
      const valid = validatePresetName(name);
      if (visiblePresets().some((preset) => preset.name.toLowerCase() === valid.toLowerCase())) {
        throw new Error('A position with that name already exists for this desk.');
      }
      update({ busy: 'reading' });
      try {
        await commit((library) =>
          Effect.gen(function* () {
            const position = yield* desk.read;
            updatePosition(position);
            if (position.speedCmPerSecond !== 0 || !withinLimits(position.heightCm, limits)) {
              return yield* Effect.fail(
                new Error('Wait for the desk to stop at a valid height before saving.'),
              );
            }
            return {
              ...library,
              presets: [
                ...library.presets,
                { id: nextId(), deskKey: key, name: valid, heightCm: position.heightCm },
              ],
            };
          }),
        );
      } finally {
        update({ busy: null });
      }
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
            yield* io(() => commit((library) => Effect.succeed({ ...library, lastBluetoothId: id }))).pipe(
              Effect.catch((error) =>
                Effect.sync(() => showError(`Could not remember desk: ${messageOf(error)}`)),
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
      const connected = await Effect.runPromise(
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
      let validated: Flow;
      try {
        validated = validateFlow(flow);
      } catch (error) {
        showError(error);
        return;
      }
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
