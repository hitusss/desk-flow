import { ArrowDown, ArrowUp, Check, ChevronDown, Plus, Trash2 } from 'lucide-react';
import { Select } from 'radix-ui';
import { fromDraft, messageOf, newStep, stepHeightKey, stepHeightOptions } from '@desk-flow/core';
import type { DeskLimits, Flow, FlowDraft, Preset, StepDraft } from '@desk-flow/core';
import { useState } from 'react';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Input } from './ui';

export function FlowEditor({
  initial,
  limits,
  presets,
  save,
  close,
}: {
  initial: FlowDraft;
  limits: DeskLimits | undefined;
  presets: ReadonlyArray<Preset>;
  save: (flow: Flow) => Promise<void>;
  close: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const heightOptions = stepHeightOptions(presets);
  const edit = (index: number, patch: Partial<StepDraft>) =>
    setDraft((current) => ({
      ...current,
      steps: current.steps.map((step, i) => (i === index ? { ...step, ...patch } : step)),
    }));
  function move(index: number, direction: number) {
    setDraft((current) => {
      const steps = [...current.steps];
      const next = index + direction;
      [steps[index], steps[next]] = [steps[next], steps[index]];
      return { ...current, steps };
    });
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) close();
      }}
    >
      <DialogContent>
        <DialogTitle className="text-xl font-bold">{initial.name ? 'Edit flow' : 'New flow'}</DialogTitle>
        <DialogDescription className="mt-1 text-sm text-subtle">
          Each step has a countdown. Choose No change to keep the desk where it is.
        </DialogDescription>
        <form
          className="mt-5 space-y-4"
          onSubmit={async (event) => {
            event.preventDefault();
            setSaving(true);
            setError('');
            try {
              await save(fromDraft(draft, limits));
              close();
            } catch (cause) {
              setError(messageOf(cause));
            } finally {
              setSaving(false);
            }
          }}
        >
          <fieldset disabled={saving} className="space-y-4">
            <label className="grid gap-1.5 text-sm font-semibold">
              Flow name
              <Input
                required
                maxLength={80}
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                placeholder="e.g. Morning focus"
              />
            </label>
            {draft.steps.map((step, index) => (
              <fieldset key={step.id} className="rounded-xl border border-line p-3">
                <legend className="eyebrow px-1">Step {index + 1}</legend>
                <div className="grid grid-cols-[minmax(0,1fr)_clamp(6.5rem,28%,9rem)] gap-3 text-xs font-semibold">
                  <label className="grid min-w-0 gap-1.5">
                    Name
                    <Input
                      required
                      maxLength={80}
                      value={step.name}
                      onChange={(event) => edit(index, { name: event.target.value })}
                      placeholder="e.g. Deep work"
                    />
                  </label>
                  <label className="grid gap-1.5">
                    Duration (min)
                    <Input
                      required
                      inputMode="decimal"
                      value={step.minutes}
                      onChange={(event) => edit(index, { minutes: event.target.value })}
                    />
                  </label>
                  <div className="col-span-full grid min-w-0 gap-1.5">
                    <label htmlFor={`step-height-${step.id}`}>Height</label>
                    <div
                      className={`grid gap-3 ${step.height.kind === 'custom' ? 'grid-cols-[minmax(0,1fr)_clamp(6.5rem,28%,9rem)]' : 'grid-cols-1'}`}
                    >
                      <Select.Root
                        disabled={saving}
                        value={stepHeightKey(step.height)}
                        onValueChange={(key) => {
                          const option = heightOptions.find((entry) => entry.key === key);
                          if (option) edit(index, { height: option.height });
                        }}
                      >
                        <Select.Trigger
                          id={`step-height-${step.id}`}
                          className="flex h-10 w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-input-line bg-control px-3 text-left text-sm text-ink hover:bg-muted focus-visible:outline-2 focus-visible:outline-accent data-[state=open]:border-accent [&>span:first-child]:truncate"
                        >
                          <Select.Value />
                          <Select.Icon asChild>
                            <ChevronDown className="size-4 shrink-0 text-subtle" />
                          </Select.Icon>
                        </Select.Trigger>
                        <Select.Portal>
                          <Select.Content
                            position="popper"
                            align="end"
                            sideOffset={5}
                            className="z-50 max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) max-w-[85vw] overflow-hidden rounded-xl border border-line bg-panel p-1 text-sm text-ink shadow-lg"
                          >
                            <Select.Viewport>
                              {heightOptions.map(({ key, label }) => (
                                <Select.Item
                                  key={key}
                                  value={key}
                                  className="relative cursor-pointer rounded-lg py-2 pr-3 pl-8 outline-none wrap-anywhere data-highlighted:bg-muted data-[state=checked]:font-semibold"
                                >
                                  <Select.ItemIndicator className="absolute top-2.5 left-2 text-accent">
                                    <Check size={15} />
                                  </Select.ItemIndicator>
                                  <Select.ItemText>{label}</Select.ItemText>
                                </Select.Item>
                              ))}
                            </Select.Viewport>
                          </Select.Content>
                        </Select.Portal>
                      </Select.Root>
                      {step.height.kind === 'custom' && (
                        <Input
                          aria-label={`Custom height for step ${index + 1} in centimeters`}
                          required
                          placeholder="Height (cm)"
                          inputMode="decimal"
                          value={step.height.text}
                          onChange={(event) =>
                            edit(index, { height: { kind: 'custom', text: event.target.value } })
                          }
                        />
                      )}
                    </div>
                  </div>
                </div>
                <div className="mt-2 flex justify-end gap-1">
                  <Button
                    variant="ghost"
                    className="min-h-8 px-2"
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                    aria-label={`Move step ${index + 1} up`}
                  >
                    <ArrowUp />
                  </Button>
                  <Button
                    variant="ghost"
                    className="min-h-8 px-2"
                    disabled={index === draft.steps.length - 1}
                    onClick={() => move(index, 1)}
                    aria-label={`Move step ${index + 1} down`}
                  >
                    <ArrowDown />
                  </Button>
                  <Button
                    variant="ghost"
                    className="min-h-8 px-2"
                    disabled={draft.steps.length === 1}
                    onClick={() =>
                      setDraft({ ...draft, steps: draft.steps.filter((entry) => entry.id !== step.id) })
                    }
                    aria-label={`Remove step ${index + 1}`}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </fieldset>
            ))}
            <Button
              variant="outline"
              disabled={draft.steps.length >= 50}
              onClick={() => setDraft({ ...draft, steps: [...draft.steps, newStep()] })}
            >
              <Plus /> Add step
            </Button>
          </fieldset>
          {error && (
            <p role="alert" className="text-sm text-warning">
              {error}
            </p>
          )}
          <footer className="flex justify-end gap-2 border-t border-line pt-4">
            <Button variant="outline" disabled={saving} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving…' : 'Save flow'}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
