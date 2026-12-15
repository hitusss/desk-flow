import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as SchemaIssue from 'effect/SchemaIssue';

import { withinLimits } from './desk';
import type { DeskLimits } from './desk';
import { InvalidInput, StorageError } from './errors';

const name = (message: string) => Schema.Trimmed.check(Schema.isBetweenLength(1, 80, { message }));
const Id = Schema.String.check(Schema.isBetweenLength(1, 100));
const Height = Schema.Number.check(
  Schema.isFinite({ message: 'enter a positive height in centimeters.' }),
  Schema.isGreaterThan(0, { message: 'enter a positive height in centimeters.' }),
);
const durationMessage = 'enter a duration from 1 to 86,400 seconds.';
const uniqueBy = <A>(key: (value: A) => string, message: string) =>
  Schema.makeFilter((values: ReadonlyArray<A>) => new Set(values.map(key)).size === values.length, { message });

export const FlowStep = Schema.Struct({
  id: Id,
  name: name('enter a name (1–80 characters).'),
  durationSeconds: Schema.Number.check(
    Schema.isInt({ message: durationMessage }),
    Schema.isBetween({ minimum: 1, maximum: 86_400 }, { message: durationMessage }),
  ),
  heightCm: Schema.optionalKey(Height),
  presetId: Schema.optionalKey(Id),
});
export interface FlowStep extends Schema.Schema.Type<typeof FlowStep> {}

const distinctSteps = 'A flow needs 1–50 distinct steps.';
export const Flow = Schema.Struct({
  id: Id,
  name: name('Enter a flow name (1–80 characters).'),
  steps: Schema.Array(FlowStep).check(
    Schema.isBetweenLength(1, 50, { message: distinctSteps }),
    uniqueBy((step: FlowStep) => step.id, distinctSteps),
  ),
});
export interface Flow extends Schema.Schema.Type<typeof Flow> {}

const PresetName = name('Enter a position name (1–80 characters).');
export const Preset = Schema.Struct({ id: Id, deskKey: Schema.NonEmptyString, name: PresetName, heightCm: Height });
export interface Preset extends Schema.Schema.Type<typeof Preset> {}

export const DeskFlow = Schema.Struct({ deskKey: Schema.NonEmptyString, flow: Flow });
export interface DeskFlow extends Schema.Schema.Type<typeof DeskFlow> {}

const uniqueIds = 'Saved item IDs must be unique.';
export const LibraryData = Schema.Struct({
  flows: Schema.Array(DeskFlow).check(
    Schema.isMaxLength(100, { message: 'You can save up to 100 flows.' }),
    uniqueBy(({ deskKey, flow }: DeskFlow) => JSON.stringify([deskKey, flow.id]), uniqueIds),
  ),
  presets: Schema.Array(Preset).check(
    Schema.isMaxLength(500, { message: 'You can save up to 500 positions.' }),
    uniqueBy((preset: Preset) => preset.id, uniqueIds),
  ),
  lastBluetoothId: Schema.optionalKey(Schema.NonEmptyString),
});
export interface LibraryData extends Schema.Schema.Type<typeof LibraryData> {}

export const LIBRARY_STORAGE_KEY = 'desk-flow.library.v3';
const StoredLibrary = Schema.fromJsonString(Schema.Struct({ version: Schema.Literal(3), ...LibraryData.fields }));

export type Storage = { read(): Promise<string | null>; write(value: string): Promise<void> };
export type SavedDesk = { deskKey: string; flowCount: number; positionCount: number };

export function summarizeDesks(library: LibraryData): ReadonlyArray<SavedDesk> {
  const desks = new Map<string, SavedDesk>();
  function desk(deskKey: string) {
    const entry = desks.get(deskKey);
    if (entry) return entry;
    const next = { deskKey, flowCount: 0, positionCount: 0 };
    desks.set(deskKey, next);
    return next;
  }
  for (const { deskKey } of library.flows) desk(deskKey).flowCount++;
  for (const { deskKey } of library.presets) desk(deskKey).positionCount++;
  if (library.lastBluetoothId) desk(`bluetooth:${library.lastBluetoothId}`);
  return [...desks.values()];
}

const formatIssue = SchemaIssue.makeFormatterStandardSchemaV1();
function issueMessage(issue: SchemaIssue.Issue) {
  const [first] = formatIssue(issue).issues;
  if (!first) return 'Invalid value.';
  const [field, index] = first.path ?? [];
  const stepIndex = typeof index === 'object' ? index.key : index;
  return field === 'steps' && typeof stepIndex === 'number' && (first.path?.length ?? 0) > 2
    ? `Step ${stepIndex + 1}: ${first.message}`
    : first.message;
}
const invalidInput = Effect.mapError(
  (issue: SchemaIssue.Issue) => new InvalidInput({ message: issueMessage(issue) }),
);

export const validateFlow = Effect.fn('Flows.validateFlow')(function* (flow: Flow) {
  return yield* Flow.makeEffect({
    ...flow,
    name: flow.name.trim(),
    steps: flow.steps.map((step) => ({ ...step, name: step.name.trim() })),
  }).pipe(invalidInput);
});

export const validatePresetName = Effect.fn('Flows.validatePresetName')(function* (presetName: string) {
  return yield* PresetName.makeEffect(presetName.trim()).pipe(invalidInput);
});

export const decodeLibrary = Effect.fn('Library.decode')(function* (raw: string) {
  const { version: _version, ...library }: typeof StoredLibrary.Type = yield* Schema.decodeUnknownEffect(
    StoredLibrary,
  )(raw).pipe(
    Effect.mapError(
      (cause) => new StorageError({ operation: 'Library.decode', message: issueMessage(cause.issue), cause }),
    ),
  );
  return library satisfies LibraryData;
});

export const encodeLibrary = Effect.fn('Library.encode')(function* (library: LibraryData) {
  return yield* Schema.encodeEffect(StoredLibrary)({ version: 3, ...library }).pipe(
    Effect.mapError((cause) => new InvalidInput({ message: issueMessage(cause.issue) })),
  );
});

let sequence = 0;
export const nextId = () =>
  `${Date.now().toString(36)}-${(++sequence).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
export type StepHeightDraft =
  | { kind: 'none' }
  | { kind: 'preset'; id: string; heightCm: number }
  | { kind: 'custom'; text: string };
export type StepDraft = { id: string; name: string; minutes: string; height: StepHeightDraft };
export type FlowDraft = { id: string; name: string; steps: StepDraft[] };
export const newStep = (): StepDraft => ({ id: nextId(), name: '', minutes: '5', height: { kind: 'none' } });

export const stepHeightKey = (height: StepHeightDraft) =>
  height.kind === 'preset' ? `preset:${height.id}` : height.kind;

export function stepHeightOptions(presets: ReadonlyArray<Preset>) {
  const options: Array<{ label: string; height: StepHeightDraft }> = [
    { label: 'No change', height: { kind: 'none' } },
    ...presets.map(({ id, name, heightCm }): { label: string; height: StepHeightDraft } => ({
      label: `${name} · ${heightCm} cm`,
      height: { kind: 'preset', id, heightCm },
    })),
    { label: 'Custom', height: { kind: 'custom', text: '' } },
  ];
  return options.map((option) => ({ ...option, key: stepHeightKey(option.height) }));
}

function draftHeight(
  heightCm: number | undefined,
  presetId: string | undefined,
  presets: ReadonlyArray<Preset>,
): StepHeightDraft {
  if (heightCm === undefined) return { kind: 'none' };
  const preset = presets.find((option) => option.id === presetId && option.heightCm === heightCm);
  return preset ? { kind: 'preset', id: preset.id, heightCm } : { kind: 'custom', text: String(heightCm) };
}

// Three decimal places are enough to round-trip every whole-second duration.
const minutesText = (seconds: number) => String(Number((seconds / 60).toFixed(3)));
function parseMinutes(text: string) {
  const normalized = text.trim().replace(',', '.');
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)) return NaN;
  const minutes = Number(normalized);
  return minutes <= 1_440 ? Math.round(minutes * 60) : NaN;
}
export const toDraft = (flow?: Flow, presets: ReadonlyArray<Preset> = []): FlowDraft =>
  flow
    ? {
        id: flow.id,
        name: flow.name,
        steps: flow.steps.map(({ id, name, durationSeconds, heightCm, presetId }) => ({
          id,
          name,
          minutes: minutesText(durationSeconds),
          height: draftHeight(heightCm, presetId, presets),
        })),
      }
    : { id: nextId(), name: '', steps: [newStep()] };
export const fromDraft = (draft: FlowDraft, limits: DeskLimits | undefined): Flow => ({
    ...draft,
    steps: draft.steps.map(({ id, name, minutes, height }, index) => {
      const durationSeconds = parseMinutes(minutes);
      if (!Number.isInteger(durationSeconds) || durationSeconds < 1)
        throw new InvalidInput({
          message: `Step ${index + 1}: enter a duration in minutes (at least 1 second, up to 1,440 min).`,
        });
      const step = { id, name, durationSeconds };
      if (height.kind === 'none') return step;
      if (height.kind === 'custom' && !height.text.trim()) {
        throw new InvalidInput({ message: `Step ${index + 1}: enter a custom height or choose No change.` });
      }
      const heightCm = height.kind === 'preset' ? height.heightCm : parseHeight(height.text);
      if (limits && !withinLimits(heightCm, limits))
        throw new InvalidInput({ message: `Step ${index + 1}: set a height from ${limits.min} to ${limits.max} cm.` });
      // The picked height stays fixed even if the preset is later removed.
      return height.kind === 'preset' ? { ...step, heightCm, presetId: height.id } : { ...step, heightCm };
    }),
});
export const parseHeight = (text: string) =>
  /^\d+(?:[.,]\d{1,2})?$/.test(text.trim()) ? Number(text.trim().replace(',', '.')) : NaN;

export function formatTime(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const part = (n: number) => String(n).padStart(2, '0');
  const minutes = Math.floor(seconds / 60);
  return `${minutes >= 60 ? `${Math.floor(minutes / 60)}:${part(minutes % 60)}` : part(minutes)}:${part(seconds % 60)}`;
}
export function formatDuration(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const remainder = seconds % 60;
  return (
    [hours && `${hours} hr`, minutes && `${minutes} min`, remainder && `${remainder} sec`]
      .filter(Boolean)
      .join(' ') || '0 sec'
  );
}
