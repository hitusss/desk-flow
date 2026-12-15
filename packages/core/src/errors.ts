import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';

export class DeskError extends Schema.TaggedError<DeskError>()('DeskError', {
  operation: Schema.String,
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

export class StorageError extends Schema.TaggedError<StorageError>()('StorageError', {
  operation: Schema.String,
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

export class InvalidInput extends Schema.TaggedError<InvalidInput>()('InvalidInput', {
  message: Schema.String,
}) {}

export class ActionUnavailable extends Schema.TaggedError<ActionUnavailable>()('ActionUnavailable', {
  message: Schema.String,
}) {}

export class MoveCancelled extends Schema.TaggedError<MoveCancelled>()('MoveCancelled', {}) {
  override readonly message = 'Movement cancelled.';
}

export class TimerInterrupted extends Schema.TaggedError<TimerInterrupted>()('TimerInterrupted', {}) {
  override readonly message = 'The timer was interrupted. Resume when you’re ready.';
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const attempt = <A>(operation: string, run: () => A) =>
  Effect.try({ try: run, catch: (cause) => new DeskError({ operation, message: messageOf(cause), cause }) });

export const io = <A>(operation: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new DeskError({ operation, message: messageOf(cause), cause }),
  });

export const storageIo = <A>(operation: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new StorageError({ operation, message: messageOf(cause), cause }),
  });
