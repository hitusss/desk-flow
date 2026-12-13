import * as Effect from 'effect/Effect';

export type Device = { id: string; name: string };
export type Position = { heightCm: number; speedCmPerSecond: number };
export type DeskControls = {
  read: Effect.Effect<Position, Error>;
  moveTo(
    targetCm: number,
    signal: AbortSignal,
    onPosition: (position: Position) => void,
  ): Effect.Effect<void, Error>;
  stop: Effect.Effect<void, Error>;
  isConnected?: Effect.Effect<boolean, Error>;
};
export type DeskLink = DeskControls & { close: Effect.Effect<void, Error> };
export type DeskLimits = { readonly min: number; readonly max: number };
export type DeskProfile = { controller: string; limits: DeskLimits; model?: string };
export type DeskConnection = { profile: DeskProfile; link: DeskLink };
export type DeskSession = {
  controller: string;
  model?: string;
  readLimits: Effect.Effect<DeskLimits, Error>;
  defaultLimits?: DeskLimits;
  controls(limits: DeskLimits): DeskControls;
  close: DeskLink['close'];
};

function validLimits({ min, max }: DeskLimits) {
  return Number.isFinite(min) && Number.isFinite(max) && min > 0 && min < max;
}

function resolveLimits({ readLimits, defaultLimits }: DeskSession) {
  return readLimits.pipe(
    Effect.flatMap((limits) =>
      validLimits(limits) ? Effect.succeed(limits) : Effect.fail(new Error('Invalid desk height limits.')),
    ),
    Effect.catch((error) =>
      defaultLimits && validLimits(defaultLimits) ? Effect.succeed(defaultLimits) : Effect.fail(error),
    ),
  );
}

export class DeskAdapter {
  constructor(
    readonly scan: Effect.Effect<ReadonlyArray<Device>, Error>,
    private readonly open: (id: string) => Effect.Effect<DeskSession, Error>,
  ) {}

  connect(id: string): Effect.Effect<DeskConnection, Error> {
    return this.open(id).pipe(
      Effect.flatMap((session) =>
        resolveLimits(session).pipe(
          Effect.map((limits) => ({
            profile: { controller: session.controller, model: session.model, limits },
            link: { ...session.controls(limits), close: session.close },
          })),
          Effect.onError(() => session.close.pipe(Effect.ignore)),
        ),
      ),
    );
  }
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
export const attempt = <A>(operation: () => A) =>
  Effect.try({ try: operation, catch: (error) => new Error(messageOf(error)) });
export const io = <A>(operation: () => Promise<A>) =>
  Effect.tryPromise({ try: operation, catch: (error) => new Error(messageOf(error)) });

export class MoveCancelled extends Error {
  constructor() {
    super('Movement cancelled.');
  }
}
export function checkCancelled(signal: AbortSignal) {
  return signal.aborted ? Effect.fail(new MoveCancelled()) : Effect.void;
}

export function withinLimits(height: number, { min, max }: DeskLimits) {
  return Number.isFinite(height) && height >= min && height <= max;
}
