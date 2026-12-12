import { invoke, isTauri } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { createBar } from './bar';
import { desktopLifecycle } from './lifecycle';
import { createController, io, LIBRARY_STORAGE_KEY } from '@desk-flow/core';
import { createBluetoothAdapter } from '@desk-flow/controllers';
import { createSimulator } from '@desk-flow/controllers/simulator';
import type { GattCapability } from '@desk-flow/controllers';
import type { Device } from '@desk-flow/core';
import { notifyFlow } from './notifications';

const real = createBluetoothAdapter({
  scan: (services) =>
    io(() =>
      isTauri()
        ? invoke<Device[]>('ble_scan', { services })
        : Promise.reject(new Error('Bluetooth needs the installed desktop app.')),
    ),
  connect: (id) =>
    io(async () => {
      const characteristics = await invoke<GattCapability[]>('ble_connect', { id });
      return {
        characteristics,
        read: ({ id, service }) =>
          io(async () => Uint8Array.from(await invoke<number[]>('ble_read', { id, service }))),
        write: (characteristic, bytes, preferResponse) =>
          io(() => invoke('ble_write', { ...characteristic, bytes, preferResponse })),
        isConnected: io(() => invoke<boolean>('ble_is_connected')),
        close: io(() => invoke('ble_disconnect')),
      };
    }),
});

export const controller = createController(
  import.meta.env.DEV ? { real, simulator: createSimulator() } : { real },
  {
    read: async () => localStorage.getItem(LIBRARY_STORAGE_KEY),
    write: async (value) => localStorage.setItem(LIBRARY_STORAGE_KEY, value),
  },
  notifyFlow,
  isTauri() ? (ms) => invoke<void>('desk_delay', { ms }) : undefined,
);

export const lifecycle = desktopLifecycle(
  controller,
  isTauri() ? async () => !(await getCurrentWindow().isVisible()) : undefined,
);

if (import.meta.env.DEV && !isTauri()) controller.setSimulated(true);

async function connectBar() {
  if (!(await invoke<boolean>('bar_start'))) return;
  const bar = createBar(controller);
  const unlisten = await listen<string>('bar-command', ({ payload }) => void bar.dispatch(payload));
  let previous = '';
  function publish() {
    const state = bar.state();
    const serialized = JSON.stringify(state);
    if (serialized === previous) return;
    previous = serialized;
    void emit('bar-state', state).catch(console.error);
  }
  const unsubscribe = controller.subscribe(publish);
  publish();
  import.meta.hot?.dispose(() => {
    unlisten();
    unsubscribe();
  });
}

if (isTauri()) {
  void connectBar().catch(console.error);
  const stop = listen('tray-stop', () => void controller.stop());
  const quit = listen('tray-quit', async () => {
    await lifecycle.quit();
    await invoke('quit_ready');
  });
  import.meta.hot?.dispose(async () => {
    (await stop)();
    (await quit)();
  });
}
