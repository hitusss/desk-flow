import * as Schema from 'effect/Schema';

import { withinLimits } from './desk';
import type { DeskLimits } from './desk';

const Name = Schema.Trimmed.check(Schema.isBetweenLength(1, 80));
const Id = Schema.String.check(Schema.isBetweenLength(1, 100));
const Height = Schema.Finite.check(Schema.isGreaterThan(0));
const StepSchema = Schema.Struct({
  id: Id,
  name: Name,
  durationSeconds: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 86_400 })),
  heightCm: Schema.optionalKey(Height),
  presetId: Schema.optionalKey(Id),
});
const FlowSchema = Schema.Struct({
  id: Id,
  name: Name,
  steps: Schema.Array(StepSchema).check(Schema.isBetweenLength(1, 50)),
});
const PresetSchema = Schema.Struct({ id: Id, deskKey: Schema.NonEmptyString, name: Name, heightCm: Height });
const Presets = Schema.Array(PresetSchema).check(Schema.isMaxLength(500));
const DeskFlowSchema = Schema.Struct({ deskKey: Schema.NonEmptyString, flow: FlowSchema });
const DeskFlows = Schema.Array(DeskFlowSchema).check(Schema.isMaxLength(100));
export const LIBRARY_STORAGE_KEY = 'desk-flow.library.v3';
const Library = Schema.Struct({
  version: Schema.Literal(3),
  flows: DeskFlows,
  presets: Presets,
  lastBluetoothId: Schema.optionalKey(Schema.NonEmptyString),
});

export type Flow = typeof FlowSchema.Type;
export type FlowStep = typeof StepSchema.Type;
export type Preset = typeof PresetSchema.Type;
export type LibraryData = Omit<typeof Library.Type, 'version'>;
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

const unique = (values: ReadonlyArray<{ id: string }>) =>
  new Set(values.map(({ id }) => id)).size === values.length;

export function validateFlow(flow: Flow): Flow {
  const normalized = {
    ...flow,
    name: flow.name.trim(),
    steps: flow.steps.map((step) => ({ ...step, name: step.name.trim() })),
  };
  if (!normalized.name || normalized.name.length > 80)
    throw new Error('Enter a flow name (1–80 characters).');
  if (normalized.steps.length < 1 || normalized.steps.length > 50 || !unique(normalized.steps)) {
    throw new Error('A flow needs 1–50 distinct steps.');
  }
  for (const [index, step] of normalized.steps.entries()) {
    const label = `Step ${index + 1}`;
    if (!step.name || step.name.length > 80) throw new Error(`${label}: enter a name (1–80 characters).`);
    if (
      !Number.isInteger(step.durationSeconds) ||
      step.durationSeconds < 1 ||
      step.durationSeconds > 86_400
    ) {
      throw new Error(`${label}: enter a duration from 1 to 86,400 seconds.`);
    }
    if (step.heightCm !== undefined && !Schema.is(Height)(step.heightCm))
      throw new Error(`${label}: enter a positive height in centimeters.`);
  }
  return Schema.decodeUnknownSync(FlowSchema)(normalized);
}

export function decodeLibrary(raw: string): LibraryData {
  const { version, flows, ...library } = Schema.decodeUnknownSync(Library)(JSON.parse(raw));
  if (
    !unique(library.presets) ||
    !unique(flows.map(({ deskKey, flow }) => ({ id: JSON.stringify([deskKey, flow.id]) })))
  ) {
    throw new Error('Saved item IDs must be unique.');
  }
  return { ...library, flows: flows.map(({ deskKey, flow }) => ({ deskKey, flow: validateFlow(flow) })) };
}

export function encodeLibrary({ flows, presets, lastBluetoothId }: LibraryData) {
  if (flows.length > 100) throw new Error('You can save up to 100 flows.');
  if (presets.length > 500) throw new Error('You can save up to 500 positions.');
  return JSON.stringify({ version: 3, flows, presets, lastBluetoothId });
}

export function validatePresetName(name: string) {
  const trimmed = name.trim();
  if (!Schema.is(Name)(trimmed)) throw new Error('Enter a position name (1–80 characters).');
  return trimmed;
}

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
export const fromDraft = (draft: FlowDraft, limits: DeskLimits | undefined): Flow =>
  validateFlow({
    ...draft,
    steps: draft.steps.map(({ id, name, minutes, height }, index) => {
      const durationSeconds = parseMinutes(minutes);
      if (!Number.isInteger(durationSeconds) || durationSeconds < 1)
        throw new Error(
          `Step ${index + 1}: enter a duration in minutes (at least 1 second, up to 1,440 min).`,
        );
      const step = { id, name, durationSeconds };
      if (height.kind === 'none') return step;
      if (height.kind === 'custom' && !height.text.trim()) {
        throw new Error(`Step ${index + 1}: enter a custom height or choose No change.`);
      }
      const heightCm = height.kind === 'preset' ? height.heightCm : parseHeight(height.text);
      if (limits && !withinLimits(heightCm, limits))
        throw new Error(`Step ${index + 1}: set a height from ${limits.min} to ${limits.max} cm.`);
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
