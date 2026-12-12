import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Controller } from '@desk-flow/core';

export function useDeskFlow(controller: Controller) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  useEffect(() => {
    void controller.load();
  }, [controller]);
  useEffect(() => {
    if (!state.device || state.simulated || !state.foreground) return;
    void controller.checkConnection();
    const timer = setInterval(() => void controller.checkConnection(), 3000);
    return () => clearInterval(timer);
  }, [controller, state.device, state.simulated, state.foreground]);
  return state;
}

export function useNotificationPermission(
  permissions: { available: boolean; enabled(): Promise<boolean>; request(): Promise<boolean> },
  foreground: boolean,
) {
  const [enabled, setEnabled] = useState<boolean>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!permissions.available || !foreground) return;
    let cancelled = false;
    void permissions.enabled().then(
      (value) => {
        if (!cancelled) setEnabled(value);
      },
      () => {
        if (!cancelled) setEnabled(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [permissions, foreground]);

  async function enable() {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      const granted = await permissions.request();
      setEnabled(granted);
      if (!granted) setError('Allow Desk Flow notifications in your system settings.');
    } catch {
      setError('Could not enable notifications. Check your system settings.');
    } finally {
      setPending(false);
    }
  }
  return { showEnable: permissions.available && enabled === false, pending, error, enable };
}

export type HoldDirection = Parameters<Controller['holdMove']>[0];

export function useHoldMove(controller: Controller) {
  const press = useRef<{ direction: HoldDirection; stop: () => void } | null>(null);
  const [held, setHeld] = useState<HoldDirection>();
  useEffect(() => () => press.current?.stop(), []);

  function begin(direction: HoldDirection) {
    if (press.current) return false;
    const stop = controller.holdMove(direction);
    if (!stop) return false;
    press.current = { direction, stop };
    setHeld(direction);
    return true;
  }

  const release = useCallback((direction?: HoldDirection) => {
    if (!press.current || (direction && press.current.direction !== direction)) return;
    press.current.stop();
    press.current = null;
    setHeld(undefined);
  }, []);

  return { held, begin, release };
}
