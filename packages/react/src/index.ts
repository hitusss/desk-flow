import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { deskKeyFor, formatDuration, formatTime } from '@desk-flow/core';
import type { Controller, Flow, Snapshot } from '@desk-flow/core';

export function flowSummary(flow: Flow) {
  const total = flow.steps.reduce((sum, item) => sum + item.durationSeconds, 0);
  return `${flow.steps.length} ${flow.steps.length === 1 ? 'step' : 'steps'} · ${formatDuration(total)} total`;
}

export function flowPlayback(flow: Flow, state: Snapshot) {
  const session = state.session?.flow.id === flow.id ? state.session : null;
  const complete = session?.phase === 'complete';
  const active = session !== null && !complete;
  const stepIndex = active ? session.index : 0;
  const step = flow.steps[stepIndex];
  const duration = step.durationSeconds * 1000;
  const remaining = session?.remainingMs ?? duration;
  const label = {
    complete: 'Flow complete',
    positioning: 'Setting height',
    paused: 'Paused',
    running: `Step ${stepIndex + 1} of ${flow.steps.length}`,
  }[session?.phase ?? 'running'];

  return {
    active,
    complete,
    paused: session?.phase === 'paused',
    looping: active && session.loop,
    canStart: !!state.device && !state.busy && state.foreground,
    current: complete ? flow.steps.length : session?.index,
    summary: flowSummary(flow),
    countdown: {
      label,
      time: formatTime(remaining),
      fraction: remaining / duration,
      caption: complete ? 'All steps finished' : step.name,
    },
  };
}

export function useDeskFlow(controller: Controller) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  useEffect(() => {
    void controller.startup();
  }, [controller]);
  useEffect(() => {
    if (!state.device || state.simulated || !state.foreground) return;
    void controller.checkConnection();
    const timer = setInterval(() => void controller.checkConnection(), 3000);
    return () => clearInterval(timer);
  }, [controller, state.device, state.simulated, state.foreground]);
  return state;
}

export function savedDataSettings(state: Snapshot) {
  const active = state.session && state.session.phase !== 'complete';
  const { device, simulated } = state;
  const connectedKey = device && deskKeyFor(device, simulated);
  const desks = state.savedDesks.map(({ deskKey, flowCount, positionCount }) => {
    const id = deskKey.replace(/^(bluetooth|simulator):/, '');
    const connected = deskKey === connectedKey;
    const name = deskKey.startsWith('simulator:') ? 'Simulator' : 'Bluetooth desk';
    return {
      deskKey,
      label: `${connected && device ? device.name : name} · ${id}`,
      connected,
      counts: `${flowCount} flow${flowCount === 1 ? '' : 's'} · ${positionCount} position${positionCount === 1 ? '' : 's'}`,
    };
  });
  return {
    desks,
    disabled: !!active || !!state.busy || state.saving || !state.libraryReady,
    notice: active ? 'End the flow before deleting saved data.' : null,
  };
}

export function deletionPrompt(target: 'all' | { deskKey: string; label: string }) {
  const action = target === 'all' ? 'Delete all saved data' : 'Delete desk data';
  const scope = target === 'all' ? 'every desk (including the simulator)' : target.label;
  return {
    target,
    title: `${action}?`,
    message: `This removes flows, saved positions and automatic connection data for ${scope} from this device. This can’t be undone.`,
    action,
  };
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
