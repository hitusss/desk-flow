import { invoke, isTauri } from '@tauri-apps/api/core';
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
);

if (import.meta.env.DEV && !isTauri()) controller.setSimulated(true);
