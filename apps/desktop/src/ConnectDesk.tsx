import { Bluetooth, ChevronRight, CircleAlert, FlaskConical, LoaderCircle } from 'lucide-react';
import type { Snapshot } from '@desk-flow/core';
import { controller } from './platform';
import { Button, Card } from './ui';

export function ConnectDesk({ state }: { state: Snapshot }) {
  const disabled = !!state.busy || !state.foreground;
  const scanning = state.busy === 'scanning';
  const connecting = state.busy === 'connecting';
  return (
    <main className="mx-auto grid min-h-[calc(100dvh-73px)] max-w-lg content-center px-5 py-10 sm:px-8">
      <Card className="space-y-5 p-6 sm:p-8">
        <div className="space-y-2">
          <div className="mb-4 grid size-12 place-items-center rounded-xl bg-soft-accent text-soft-ink">
            {state.simulated ? <FlaskConical aria-hidden /> : <Bluetooth aria-hidden />}
          </div>
          <p className="eyebrow">{state.simulated ? 'Simulator' : 'Bluetooth setup'}</p>
          <h1 className="text-3xl font-semibold tracking-tight">
            {state.simulated ? 'Connect a virtual desk' : 'Connect your desk'}
          </h1>
          <p className="text-sm text-subtle">
            {state.simulated
              ? 'Try desk controls and flows without moving any hardware.'
              : 'Put your desk into Bluetooth pairing mode, then scan and select it to open your workspace.'}
          </p>
        </div>
        {state.error && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-xl bg-warning-bg px-3 py-2 text-sm text-warning"
          >
            <span className="flex items-center gap-2">
              <CircleAlert size={16} className="shrink-0" />
              {state.error}
            </span>
            <Button variant="ghost" onClick={controller.clearError}>
              Dismiss
            </Button>
          </div>
        )}
        <Button className="w-full" disabled={disabled} onClick={() => void controller.scan()}>
          {scanning || connecting ? (
            <LoaderCircle className="animate-spin" aria-hidden />
          ) : !state.simulated ? (
            <Bluetooth aria-hidden />
          ) : null}
          {scanning
            ? 'Looking for desks…'
            : connecting
              ? 'Connecting…'
              : state.simulated
                ? 'Find virtual desk'
                : state.found === null
                  ? 'Find nearby desks'
                  : 'Scan again'}
        </Button>
        {state.found?.length === 0 && (
          <p role="status" className="text-sm text-subtle">
            No desks found. Make sure pairing mode is active and close any other apps connected to the desk.
          </p>
        )}
        {!!state.found?.length && (
          <ul aria-label="Available desks" className="space-y-2">
            {state.found.map((device) => (
              <li key={device.id}>
                <Button
                  className="w-full justify-between"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => void controller.connect(device.id)}
                >
                  <span className="min-w-0 truncate">
                    {device.name}
                    {!state.simulated && (
                      <span className="text-xs text-subtle"> · {device.id.slice(-8)}</span>
                    )}
                  </span>
                  <ChevronRight aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
        {import.meta.env.DEV && state.simulatorAvailable && (
          <div className="border-t border-line pt-3 text-center">
            <Button
              variant="ghost"
              disabled={disabled}
              onClick={() => controller.setSimulated(!state.simulated)}
            >
              {state.simulated ? <Bluetooth aria-hidden /> : <FlaskConical aria-hidden />}
              {state.simulated ? 'Use Bluetooth instead' : 'Try the simulator'}
            </Button>
          </div>
        )}
      </Card>
    </main>
  );
}
