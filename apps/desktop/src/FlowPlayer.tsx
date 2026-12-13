import { useLayoutEffect, useRef } from 'react';
import {
  ArrowDownUp,
  Check,
  ChevronDown,
  Info,
  Pause,
  Pencil,
  Play,
  Plus,
  Repeat2,
  Square,
  Timer,
  Trash2,
} from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { formatDuration } from '@desk-flow/core';
import type { Flow, Snapshot } from '@desk-flow/core';
import { flowPlayback, flowSummary } from '@desk-flow/react';
import { controller } from './platform';
import { Button } from './ui';

type FlowPlayerProps = {
  flow: Flow;
  state: Snapshot;
  loop: boolean;
  setLoop: (loop: boolean) => void;
  canEdit: boolean;
  select: (id: string) => void;
  create: () => void;
  edit: () => void;
  remove: () => void;
};

export function FlowPlayer({
  flow,
  state,
  loop,
  setLoop,
  canEdit,
  select,
  create,
  edit,
  remove,
}: FlowPlayerProps) {
  const { active, paused, complete, looping, canStart, countdown, summary, current } = flowPlayback(
    flow,
    state,
  );

  return (
    <>
      <div className="grid items-start gap-8 p-6 sm:grid-cols-[14rem_1fr] sm:p-8 md:gap-14 md:px-10">
        <div className="flex flex-col items-center gap-6">
          <Countdown {...countdown} />
          <div className="flex w-56 gap-2">
            {active ? (
              <>
                {paused ? (
                  <Button className="flex-1" disabled={!canStart} onClick={() => void controller.resume()}>
                    <Play /> Resume
                  </Button>
                ) : (
                  <Button className="flex-1" onClick={controller.pause}>
                    <Pause /> Pause
                  </Button>
                )}
                <Button variant="outline" onClick={controller.endSession}>
                  <Square /> End
                </Button>
              </>
            ) : (
              <>
                <Button
                  className="flex-1"
                  disabled={!canStart}
                  onClick={() => void controller.startFlow(flow, { loop })}
                >
                  <Play /> {complete ? 'Run again' : 'Start flow'}
                </Button>
                <Button
                  variant="outline"
                  aria-label="Loop flow"
                  aria-pressed={loop}
                  className="aria-pressed:border-accent aria-pressed:bg-soft-accent aria-pressed:text-soft-ink"
                  onClick={() => setLoop(!loop)}
                >
                  <Repeat2 /> Loop
                </Button>
              </>
            )}
          </div>
        </div>
        <div className="min-w-0">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              {canEdit ? (
                <FlowPicker flow={flow} flows={state.flows} select={select} create={create} />
              ) : (
                <>
                  <h2 className="text-xl font-bold tracking-tight wrap-anywhere">{flow.name}</h2>
                  <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-subtle">
                    {summary}
                    {looping && (
                      <span className="inline-flex items-center gap-1 text-accent">
                        <Repeat2 size={15} aria-hidden /> Looping
                      </span>
                    )}
                  </p>
                </>
              )}
            </div>
            <div className="flex text-subtle">
              <Button
                variant="ghost"
                className="px-2.5"
                disabled={!canEdit}
                onClick={edit}
                aria-label="Edit flow"
              >
                <Pencil />
              </Button>
              <Button
                variant="ghost"
                className="px-2.5"
                disabled={!canEdit}
                onClick={remove}
                aria-label="Delete flow"
              >
                <Trash2 />
              </Button>
            </div>
          </div>
          <Timeline key={flow.id} steps={flow.steps} current={current} />
        </div>
      </div>
      <p className="flex items-center gap-2 border-t border-line px-6 py-4 text-xs text-subtle">
        <Info size={15} className="shrink-0" aria-hidden />
        {state.simulated
          ? 'Simulator only. No physical movement.'
          : 'Flows can move your desk even after you close the window. Keep its path clear.'}
      </p>
    </>
  );
}

function FlowPicker({
  flow,
  flows,
  select,
  create,
}: Pick<FlowPlayerProps, 'flow' | 'select' | 'create'> & { flows: readonly Flow[] }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        aria-label={`Choose flow: ${flow.name}`}
        className="group -mx-2 -my-1 block max-w-full rounded-lg px-2 py-1 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-accent data-[state=open]:bg-muted"
      >
        <span className="flex items-center gap-2 text-xl font-bold tracking-tight">
          <span className="min-w-0 wrap-anywhere">{flow.name}</span>
          <ChevronDown
            size={18}
            className="shrink-0 text-subtle group-data-[state=open]:rotate-180"
            aria-hidden
          />
        </span>
        <span className="mt-1 block text-sm text-subtle">{flowSummary(flow)}</span>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className="z-40 flex max-h-[min(26rem,var(--radix-dropdown-menu-content-available-height))] w-72 flex-col rounded-xl border border-input-line bg-panel p-1.5 shadow-lg"
        >
          <DropdownMenu.Label className="eyebrow px-3 py-2">Saved flows</DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={flow.id} onValueChange={select} className="overflow-y-auto">
            {flows.map((item) => (
              <DropdownMenu.RadioItem
                key={item.id}
                value={item.id}
                textValue={item.name}
                className="flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 outline-none data-highlighted:bg-muted data-[state=checked]:bg-soft-accent data-[state=checked]:text-soft-ink"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold wrap-anywhere">{item.name}</p>
                  <p className="mt-0.5 text-xs opacity-80">{flowSummary(item)}</p>
                </div>
                <DropdownMenu.ItemIndicator>
                  <Check size={17} aria-hidden />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
          <DropdownMenu.Separator className="my-1.5 h-px shrink-0 bg-line" />
          <DropdownMenu.Item
            onSelect={create}
            className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold outline-none data-highlighted:bg-muted"
          >
            <Plus size={16} aria-hidden /> New flow
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function Countdown({ label, time, fraction, caption }: ReturnType<typeof flowPlayback>['countdown']) {
  return (
    <div className="relative grid size-56 place-items-center text-center">
      <svg viewBox="0 0 224 224" aria-hidden className="absolute inset-0 size-full -rotate-90 fill-none">
        <circle cx="112" cy="112" r="107" strokeWidth="7" className="stroke-track" />
        {fraction > 0 && (
          <circle
            cx="112"
            cy="112"
            r="107"
            strokeWidth="7"
            strokeLinecap="round"
            pathLength="1"
            strokeDasharray="1"
            strokeDashoffset={1 - fraction}
            className="stroke-accent"
          />
        )}
        <circle
          cx="112"
          cy="112"
          r="95"
          pathLength="60"
          strokeDasharray="0.13 0.87"
          strokeWidth="5"
          className="stroke-subtle/40"
        />
      </svg>
      <div className="grid w-40 justify-items-center gap-2">
        <p className="eyebrow" role="status">
          {label}
        </p>
        <p
          role="timer"
          aria-label="Time remaining"
          className={`leading-none font-semibold tracking-tight tabular-nums ${time.length > 5 ? 'text-3xl' : 'text-5xl'}`}
        >
          {time}
        </p>
        <p className="max-w-full truncate text-sm font-medium text-subtle">{caption}</p>
      </div>
    </div>
  );
}

function Timeline({ steps, current }: { steps: Flow['steps']; current?: number }) {
  const list = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => {
    const timeline = list.current;
    if (!timeline) return;
    const row = timeline.children.item(current ?? 0);
    timeline.scrollTop =
      row instanceof HTMLElement ? row.offsetTop - timeline.clientHeight / 3 : timeline.scrollHeight;
  }, [current]);

  return (
    <ol ref={list} aria-label="Flow steps" className="relative mt-4 max-h-56 overflow-y-auto">
      {steps.map((step, index) => {
        const done = index < (current ?? 0);
        const selected = index === (current ?? 0);
        return (
          <li
            key={step.id}
            aria-current={index === current ? 'step' : undefined}
            className="relative flex min-h-18 items-center gap-3 py-3"
          >
            {index > 0 && (
              <span
                className={`absolute top-0 left-4 h-1/2 w-px ${done || selected ? 'bg-accent' : 'bg-input-line'}`}
              />
            )}
            {index < steps.length - 1 && (
              <span
                className={`absolute top-1/2 left-4 h-1/2 w-px ${done ? 'bg-accent' : 'bg-input-line'}`}
              />
            )}
            <span
              className={`relative grid size-8 shrink-0 place-items-center rounded-full text-sm font-semibold ring-4 ring-panel ${
                selected
                  ? 'bg-accent text-accent-ink'
                  : done
                    ? 'bg-soft-accent text-soft-ink'
                    : 'bg-muted text-subtle'
              }`}
            >
              {done ? <Check size={16} aria-label="Completed" /> : index + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p
                className={`font-semibold wrap-anywhere ${selected ? 'text-accent' : done ? 'text-subtle' : ''}`}
              >
                {step.name}
              </p>
              <p className="mt-1 flex items-center gap-1.5 text-xs text-subtle">
                {step.heightCm === undefined ? (
                  <>
                    <Timer size={14} aria-hidden /> Timer only
                  </>
                ) : (
                  <>
                    <ArrowDownUp size={14} aria-hidden /> {step.heightCm} cm
                  </>
                )}
              </p>
            </div>
            <span className="max-w-1/2 shrink-0 text-right text-sm font-medium text-subtle tabular-nums">
              {formatDuration(step.durationSeconds)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
