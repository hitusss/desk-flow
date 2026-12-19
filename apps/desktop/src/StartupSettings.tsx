import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { messageOf } from '@desk-flow/core';
import { Button } from './ui';

type Preferences = { autoStart: boolean; startInTray: boolean };
const commands = { autoStart: 'set_auto_start', startInTray: 'set_start_in_tray' };

export function StartupSettings() {
  const [preferences, setPreferences] = useState<Preferences>();
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void invoke<Preferences>('startup_settings').then(
      (value) => {
        if (active) setPreferences(value);
      },
      (cause) => {
        if (active) setError(`Could not load startup settings: ${messageOf(cause)}`);
      },
    );
    return () => {
      active = false;
    };
  }, [attempt]);

  async function update(key: keyof Preferences, enabled: boolean) {
    if (!preferences || saving) return;
    setSaving(true);
    setError('');
    try {
      await invoke(commands[key], { enabled });
      setPreferences({ ...preferences, [key]: enabled });
    } catch (cause) {
      setError(`Could not update startup settings: ${messageOf(cause)}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <h2 className="eyebrow mt-6 mb-2">Startup</h2>
      {preferences ? (
        <fieldset disabled={saving} className="space-y-2">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="accent-accent"
              checked={preferences.autoStart}
              onChange={(event) => void update('autoStart', event.currentTarget.checked)}
            />
            Launch Desk Flow at login
          </label>
          <label className="flex items-center gap-2 text-sm has-disabled:opacity-60">
            <input
              type="checkbox"
              className="accent-accent"
              disabled={!preferences.autoStart}
              checked={preferences.startInTray}
              aria-describedby="start-in-tray-description"
              onChange={(event) => void update('startInTray', event.currentTarget.checked)}
            />
            Start in the system tray
          </label>
          <p id="start-in-tray-description" className="text-xs text-subtle">
            Keep the window hidden at login. Opening Desk Flow yourself still shows the window.
          </p>
        </fieldset>
      ) : !error ? (
        <p role="status" className="text-sm text-subtle">Loading startup settings…</p>
      ) : (
        <Button
          variant="outline"
          onClick={() => {
            setError('');
            setAttempt(attempt + 1);
          }}
        >
          Retry loading startup settings
        </Button>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-warning">{error}</p>}
    </>
  );
}
