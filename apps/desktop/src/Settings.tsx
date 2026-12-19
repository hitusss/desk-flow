import { useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { Settings as SettingsIcon, Trash2 } from 'lucide-react';
import { Dialog as Primitive } from 'radix-ui';
import { messageOf } from '@desk-flow/core';
import type { Snapshot } from '@desk-flow/core';
import { deletionPrompt, savedDataSettings } from '@desk-flow/react';
import { controller } from './platform';
import { StartupSettings } from './StartupSettings';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from './ui';

export function Settings({ state }: { state: Snapshot }) {
  return (
    <Dialog>
      <Primitive.Trigger asChild>
        <Button variant="ghost" aria-label="Settings" title="Settings">
          <SettingsIcon aria-hidden />
        </Button>
      </Primitive.Trigger>
      <DialogContent>
        <DialogTitle className="text-xl font-bold">Settings</DialogTitle>
        <DialogDescription className="mt-1 text-sm text-subtle">
          {isTauri() ? 'Manage startup and saved data on this device.' : 'Manage saved data on this device.'}
          {' Deleting data won’t unpair a desk.'}
        </DialogDescription>
        {isTauri() && <StartupSettings />}
        <SavedData state={state} />
      </DialogContent>
    </Dialog>
  );
}

function SavedData({ state }: { state: Snapshot }) {
  const { desks, disabled, notice } = savedDataSettings(state);
  const [prompt, setPrompt] = useState<ReturnType<typeof deletionPrompt>>();
  const [error, setError] = useState('');

  function cancel() {
    if (state.saving) return;
    setPrompt(undefined);
    setError('');
  }

  return (
    <>
      <h2 className="eyebrow mt-6 mb-2">Saved data</h2>
      {state.loading ? (
        <p role="status">Loading saved data…</p>
      ) : !state.libraryReady ? (
        <Button variant="outline" onClick={() => void controller.load()}>
          Retry loading saved data
        </Button>
      ) : desks.length === 0 ? (
        <p role="status" className="text-sm text-subtle">
          No saved flows or positions on this device.
        </p>
      ) : (
        <>
          {notice && <p className="mb-2 text-sm text-warning">{notice}</p>}
          <ul className="divide-y divide-line border-y border-line">
            {desks.map((desk) => (
              <li key={desk.deskKey} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold wrap-anywhere">{desk.label}</p>
                  <p className="mt-1 text-xs text-subtle">
                    {desk.connected && 'Connected · '}
                    {desk.counts}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  className="text-warning"
                  aria-label={`Delete data for ${desk.label}`}
                  disabled={disabled}
                  onClick={() => setPrompt(deletionPrompt(desk))}
                >
                  <Trash2 aria-hidden /> Delete
                </Button>
              </li>
            ))}
          </ul>
          <Button
            className="mt-5"
            variant="danger"
            disabled={disabled}
            onClick={() => setPrompt(deletionPrompt('all'))}
          >
            <Trash2 aria-hidden /> Delete all saved data
          </Button>
        </>
      )}
      <Dialog open={!!prompt} onOpenChange={cancel}>
        <DialogContent>
          <DialogTitle className="text-lg font-bold">{prompt?.title}</DialogTitle>
          <DialogDescription className="mt-2 text-sm wrap-anywhere text-subtle">
            {prompt?.message}
          </DialogDescription>
          {error && (
            <p role="alert" className="mt-3 text-sm text-warning">
              {error}
            </p>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="outline" disabled={state.saving} onClick={cancel}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={disabled}
              onClick={async () => {
                if (!prompt) return;
                try {
                  await controller.deleteSavedData(prompt.target);
                  setPrompt(undefined);
                } catch (cause) {
                  setError(messageOf(cause));
                }
              }}
            >
              {prompt?.action}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
