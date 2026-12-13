import { useEffect, useState } from 'react';
import { Tabs } from 'radix-ui';
import { ArrowDownUp, Bell, CircleAlert, Plus, RefreshCw, Square, Timer } from 'lucide-react';
import { messageOf, parseHeight, toDraft } from '@desk-flow/core';
import type { FlowDraft, Snapshot } from '@desk-flow/core';
import { useDeskFlow, useNotificationPermission } from '@desk-flow/react';
import { notificationPermissions } from './notifications';
import { controller, lifecycle } from './platform';
import { FlowEditor } from './FlowEditor';
import { FlowPlayer } from './FlowPlayer';
import { Button, Card, Dialog, DialogContent, DialogDescription, DialogTitle, Input } from './ui';
import { SavedPositions } from './SavedPositions';
import { ConnectDesk } from './ConnectDesk';
import { HoldControls } from './HoldControls';
import { Settings } from './Settings';

export function App() {
  const state = useDeskFlow(controller);
  useEffect(() => {
    const visibility = () => lifecycle.visibility(document.visibilityState === 'visible');
    const hide = lifecycle.unload;
    visibility();
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', visibility);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', visibility);
      hide();
    };
  }, []);

  return (
    <>
      <header className="sticky top-0 z-10 border-b border-line bg-panel">
        <div className="mx-auto flex max-w-[1180px] items-center justify-between gap-3 px-5 py-4 sm:px-8">
          <div className="flex items-center gap-3">
            <img className="size-10" src="/icon.svg" alt="" />
            <p className="text-[15px] leading-tight font-bold">Desk Flow</p>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-2 rounded-full border border-line bg-muted px-3 py-1.5 text-xs font-semibold">
              <span className={`size-2 rounded-full ${state.device ? 'bg-accent' : 'bg-subtle'}`} />
              {state.device ? (state.simulated ? 'Simulator connected' : 'Desk connected') : 'Not connected'}
            </span>
            {state.device && (
              <Button
                variant="outline"
                disabled={!!state.busy || !state.foreground}
                onClick={() => void controller.disconnect()}
              >
                {state.busy === 'disconnecting' ? 'Disconnecting…' : 'Disconnect'}
              </Button>
            )}
            {state.busy === 'moving' || state.busy === 'session' ? (
              <Button variant="danger" onClick={() => void controller.stop()}>
                <Square /> Stop
              </Button>
            ) : (
              <Settings state={state} />
            )}
          </div>
        </div>
      </header>
      {state.device ? <Workspace key={state.device.id} state={state} /> : <ConnectDesk state={state} />}
    </>
  );
}

const tabStyle =
  'inline-flex min-h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold text-subtle hover:bg-muted focus-visible:outline-2 focus-visible:outline-accent border border-transparent data-[state=active]:border-line data-[state=active]:bg-panel data-[state=active]:text-ink data-[state=active]:shadow-xs';

function Workspace({ state }: { state: Snapshot }) {
  const [selectedId, setSelectedId] = useState<string>();
  const [loop, setLoop] = useState(false);
  const [editing, setEditing] = useState<FlowDraft>();
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const selected = state.flows.find((flow) => flow.id === selectedId) ?? state.flows[0];
  const session = state.session;
  const active = session !== null && session.phase !== 'complete';
  const flow = active ? session.flow : selected;
  const canEdit = state.libraryReady && !active && !state.busy && !state.saving;
  const notifications = useNotificationPermission(notificationPermissions, state.foreground);

  return (
    <>
      <main className="mx-auto max-w-[820px] px-5 pt-9 pb-8 sm:px-8">
        {state.error && (
          <div
            role="alert"
            className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-warning-line bg-warning-bg px-4 py-2 text-sm text-warning"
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
        <Tabs.Root defaultValue="desk">
          <Tabs.List
            aria-label="Workspace"
            className="mb-5 flex w-full gap-1 rounded-lg border border-line bg-muted p-1"
          >
            <Tabs.Trigger value="desk" className={tabStyle}>
              <ArrowDownUp size={16} aria-hidden /> Desk
            </Tabs.Trigger>
            <Tabs.Trigger value="flow" className={tabStyle}>
              <Timer size={16} aria-hidden /> Flow
            </Tabs.Trigger>
          </Tabs.List>
          <Tabs.Content value="desk">
            <DeskPanel state={state} active={active} />
          </Tabs.Content>
          <Tabs.Content value="flow">
            <Card>
              {!flow && (
                <div className="flex items-center justify-between gap-3 px-5 py-4 sm:px-6">
                  <h2 className="text-xl font-bold tracking-tight">Your flows</h2>
                  <Button disabled={!canEdit} onClick={() => setEditing(toDraft())}>
                    <Plus /> New flow
                  </Button>
                </div>
              )}
              {(notifications.showEnable || notifications.error) && (
                <div className="space-y-2 px-5 py-3 sm:px-6">
                  {notifications.showEnable && (
                    <Button
                      variant="ghost"
                      disabled={active || notifications.pending || !state.foreground}
                      onClick={() => void notifications.enable()}
                    >
                      <Bell /> Enable flow notifications
                    </Button>
                  )}
                  {notifications.error && (
                    <p role="alert" className="text-sm text-warning">
                      {notifications.error}
                    </p>
                  )}
                </div>
              )}
              {flow ? (
                <FlowPlayer
                  flow={flow}
                  select={setSelectedId}
                  create={() => setEditing(toDraft())}
                  state={state}
                  loop={loop}
                  setLoop={setLoop}
                  canEdit={canEdit}
                  edit={() => setEditing(toDraft(flow, state.presets))}
                  remove={() => {
                    setDeleteError('');
                    setDeleting(true);
                  }}
                />
              ) : (
                <div className="mx-5 mb-5 rounded-xl border border-dashed border-line p-6 text-sm text-subtle">
                  {state.loading ? (
                    'Loading flows…'
                  ) : state.libraryReady ? (
                    'Build a flow with steps that fit how you work.'
                  ) : (
                    <Button variant="outline" onClick={() => void controller.load()}>
                      Retry loading flows
                    </Button>
                  )}
                </div>
              )}
            </Card>
          </Tabs.Content>
        </Tabs.Root>
      </main>
      {editing && (
        <FlowEditor
          initial={editing}
          limits={state.profile?.limits}
          presets={state.presets}
          close={() => setEditing(undefined)}
          save={async (value) => {
            await controller.saveFlow(value);
            setSelectedId(value.id);
          }}
        />
      )}
      <Dialog
        open={deleting}
        onOpenChange={(open) => {
          if (!state.saving) setDeleting(open);
        }}
      >
        <DialogContent>
          <DialogTitle className="text-lg font-bold">Delete {selected?.name}?</DialogTitle>
          <DialogDescription className="mt-2 text-sm text-subtle">
            This removes the flow and its steps from this device.
          </DialogDescription>
          {deleteError && (
            <p role="alert" className="mt-3 text-sm text-warning">
              {deleteError}
            </p>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="outline" disabled={state.saving} onClick={() => setDeleting(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={state.saving || !selected}
              onClick={async () => {
                if (!selected) return;
                try {
                  await controller.deleteFlow(selected.id);
                  setDeleting(false);
                } catch (error) {
                  setDeleteError(messageOf(error));
                }
              }}
            >
              Delete flow
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function DeskPanel({ state, active }: { state: Snapshot; active: boolean }) {
  const [target, setTarget] = useState('');
  const height = state.position?.heightCm;
  const limits = state.profile?.limits;
  const manual = !!state.device && !active && !state.busy && state.foreground;
  const canStop = !!state.device && (!state.busy || state.busy === 'moving' || state.busy === 'session');
  return (
    <Card className="space-y-5 p-5 sm:p-6">
      <div>
        <p className="eyebrow mb-1 flex items-center gap-2">
          <ArrowDownUp size={14} /> Desk control
        </p>
        <h2 className="text-xl font-bold tracking-tight">
          {state.profile?.model ?? state.device?.name ?? (state.simulated ? 'Virtual desk' : 'Standing desk')}
        </h2>
        {state.profile && !state.simulated && (
          <p className="mt-1 text-xs text-subtle">{state.profile.controller} controller</p>
        )}
      </div>
      <div className="rounded-xl border border-line bg-timer px-4 py-4">
        <div className="flex items-center justify-between">
          <span className="eyebrow">Current height</span>
          <Button
            variant="ghost"
            className="min-h-8 px-2"
            disabled={!state.device || !!state.busy}
            onClick={() => void controller.refresh()}
            aria-label="Refresh height"
          >
            <RefreshCw />
          </Button>
        </div>
        <div className="mb-3 flex items-baseline gap-2">
          <span className="text-5xl font-semibold tracking-tight tabular-nums">
            {height?.toFixed(1) ?? '—'}
          </span>
          <span className="text-sm font-bold text-subtle">cm</span>
        </div>
        {limits && (
          <>
            <div className="h-1.5 overflow-hidden rounded-full bg-track" aria-hidden>
              <div
                className="h-full rounded-full bg-accent motion-safe:transition-[width]"
                style={{
                  width: `${height === undefined ? 0 : Math.max(0, Math.min(100, ((height - limits.min) / (limits.max - limits.min)) * 100))}%`,
                }}
              />
            </div>
            <div className="mt-2 flex justify-between text-xs text-subtle">
              <span>{limits.min} cm</span>
              <span>{limits.max} cm</span>
            </div>
          </>
        )}
      </div>
      <HoldControls enabled={manual} />
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          void controller.moveTo(parseHeight(target));
        }}
      >
        <label htmlFor="target" className="text-xs font-semibold">
          Target height (cm)
        </label>
        <div className="flex gap-2">
          <Input
            id="target"
            inputMode="decimal"
            disabled={!state.device}
            value={target}
            onChange={(event) => setTarget(event.target.value)}
          />
          <Button type="submit" disabled={!manual}>
            Move
          </Button>
          <Button variant="danger" disabled={!canStop} onClick={() => void controller.stop()}>
            <Square /> Stop
          </Button>
        </div>
        {state.device && !state.simulated && (
          <p className="text-xs text-subtle">
            Keep the desk’s path clear. Use the physical control if Bluetooth Stop doesn’t respond.
          </p>
        )}
      </form>
      <SavedPositions
        state={state}
        canMove={manual}
        move={(height) => {
          setTarget(String(height));
          void controller.moveTo(height);
        }}
      />
    </Card>
  );
}
