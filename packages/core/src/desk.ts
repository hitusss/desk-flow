import * as Clock from 'effect/Clock';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { DeskError, MoveCancelled } from './errors';

export const Device = Schema.Struct({ id: Schema.String, name: Schema.String });
export interface Device extends Schema.Schema.Type<typeof Device> {}

export const Position = Schema.Struct({ heightCm: Schema.Finite, speedCmPerSecond: Schema.Finite });
export interface Position extends Schema.Schema.Type<typeof Position> {}

export const DeskLimits = Schema.Struct({ min: Schema.Finite, max: Schema.Finite }).check(
  Schema.makeFilter(({ min, max }) => min > 0 && min < max, { message: 'Invalid desk height limits.' }),
);
export interface DeskLimits extends Schema.Schema.Type<typeof DeskLimits> {}

export const DeskProfile = Schema.Struct({
  controller: Schema.String,
  limits: DeskLimits,
  model: Schema.optionalKey(Schema.String),
});
export interface DeskProfile extends Schema.Schema.Type<typeof DeskProfile> {}

export interface DeskControls {
  readonly read: Effect.Effect<Position, DeskError>;
  moveTo(
    targetCm: number,
    signal: AbortSignal,
    onPosition: (position: Position) => void,
  ): Effect.Effect<void, DeskError | MoveCancelled>;
  readonly stop: Effect.Effect<void, DeskError>;
  readonly isConnected?: Effect.Effect<boolean, DeskError>;
}
export interface DeskLink extends DeskControls {
  readonly close: Effect.Effect<void, DeskError>;
}
export interface DeskConnection {
  readonly profile: DeskProfile;
  readonly link: DeskLink;
}
export interface DeskSession {
  readonly controller: string;
  readonly model?: string;
  readonly readLimits: Effect.Effect<DeskLimits, DeskError>;
  readonly defaultLimits?: DeskLimits;
  controls(limits: DeskLimits): DeskControls;
  readonly close: DeskLink['close'];
}

const isValidLimits = Schema.is(DeskLimits);

const resolveLimits = Effect.fn('Desk.resolveLimits')(function* ({ readLimits, defaultLimits }: DeskSession) {
  return yield* readLimits.pipe(
    Effect.flatMap((limits) =>
      DeskLimits.makeEffect(limits).pipe(
        Effect.mapError(
          () => new DeskError({ operation: 'Desk.resolveLimits', message: 'Invalid desk height limits.' }),
        ),
      ),
    ),
    Effect.catch((error) =>
      defaultLimits && isValidLimits(defaultLimits) ? Effect.succeed(defaultLimits) : Effect.fail(error),
    ),
  );
});

export class DeskAdapter {
  readonly connect: (id: string) => Effect.Effect<DeskConnection, DeskError>;

  constructor(
    readonly scan: Effect.Effect<ReadonlyArray<Device>, DeskError>,
    open: (id: string) => Effect.Effect<DeskSession, DeskError>,
  ) {
    this.connect = Effect.fn('DeskAdapter.connect')(function* (id: string) {
      const session = yield* open(id);
      const limits = yield* resolveLimits(session).pipe(Effect.onError(() => session.close.pipe(Effect.ignore)));
      const profile: DeskProfile =
        session.model === undefined
          ? { controller: session.controller, limits }
          : { controller: session.controller, model: session.model, limits };
      return { profile, link: { ...session.controls(limits), close: session.close } };
    });
  }
}

export const checkCancelled = (signal: AbortSignal) =>
  Effect.suspend(() => (signal.aborted ? Effect.fail(new MoveCancelled()) : Effect.void));

export function withinLimits(height: number, { min, max }: DeskLimits) {
  return Number.isFinite(height) && height >= min && height <= max;
}

export const monotonicMillis = Effect.map(Clock.monotonicTimeNanos, (nanos) => Number(nanos) / 1_000_000);

// A native sleep keeps flow ticks and movement keep-alives independent of browser
// timer throttling when the desktop window is hidden.
export function nativeSleepClock(delay: (ms: number) => Promise<void>): Clock.Clock {
  const live = Effect.runSync(Clock.clockWith(Effect.succeed));
  return {
    currentTimeMillisUnsafe: () => live.currentTimeMillisUnsafe(),
    currentTimeMillis: live.currentTimeMillis,
    currentTimeNanosUnsafe: () => live.currentTimeNanosUnsafe(),
    currentTimeNanos: live.currentTimeNanos,
    monotonicTimeNanosUnsafe: () => live.monotonicTimeNanosUnsafe(),
    monotonicTimeNanos: live.monotonicTimeNanos,
    sleep: (duration) => Effect.promise(() => delay(Math.ceil(Duration.toMillis(duration)))),
  };
}
