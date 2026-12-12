import * as Effect from 'effect/Effect';

export type Device = { id: string; name: string };
export type Position = { heightCm: number; speedCmPerSecond: number };
export type DeskLink = {
  read: Effect.Effect<Position, Error>;
  moveTo(
    targetCm: number,
    signal: AbortSignal,
    onPosition: (position: Position) => void,
  ): Effect.Effect<void, Error>;
  stop: Effect.Effect<void, Error>;
  close: Effect.Effect<void, Error>;
  isConnected?: Effect.Effect<boolean, Error>;
};
export type DeskLimits = { min: number; max: number };
export type DeskProfile = { controller: string; limits: DeskLimits; model?: string };
export type DeskConnection = { profile: DeskProfile; link: DeskLink };
export type DeskAdapter = {
  scan: Effect.Effect<ReadonlyArray<Device>, Error>;
  connect(id: string): Effect.Effect<DeskConnection, Error>;
};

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
