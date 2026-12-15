import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules, PermissionsAndroid, Platform } from 'react-native';
import type { BleManager, Characteristic } from 'react-native-ble-plx';
import { fromByteArray, toByteArray } from 'base64-js';
import { createController, io, LIBRARY_STORAGE_KEY } from '@desk-flow/core';
import type { Device } from '@desk-flow/core';
import { createBluetoothAdapter } from '@desk-flow/controllers';
import type { GattCharacteristic } from '@desk-flow/controllers';
import { notifyFlow } from './notifications';

let manager: BleManager | undefined;
let transactionNo = 0;

async function getManager() {
  if (!NativeModules.BlePlx) throw new Error('Bluetooth needs a native build of Desk Flow.');
  if (Platform.OS === 'android') {
    const permissions =
      Number(Platform.Version) >= 31
        ? [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]
        : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
    const grants = await PermissionsAndroid.requestMultiple(permissions);
    if (!permissions.every((permission) => grants[permission] === PermissionsAndroid.RESULTS.GRANTED)) {
      throw new Error('Allow Bluetooth access in Settings to find your desk.');
    }
  }
  if (!manager) {
    const { BleManager } = await import('react-native-ble-plx');
    manager = new BleManager();
  }
  const ble = manager;
  if ((await ble.state()) !== 'PoweredOn') {
    await new Promise<void>((resolve, reject) => {
      const subscription = ble.onStateChange((state) => {
        if (state === 'PoweredOn') {
          cleanup();
          resolve();
        }
        if (state === 'Unauthorized' || state === 'Unsupported') {
          cleanup();
          reject(new Error('Bluetooth is unavailable or not permitted.'));
        }
      }, true);
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('Bluetooth is off. Turn it on and try again.'));
      }, 5000);
      function cleanup() {
        clearTimeout(timer);
        subscription.remove();
      }
    });
  }
  return ble;
}

async function transaction<A>(ble: BleManager, operation: (id: string) => Promise<A>, ms = 750) {
  const id = `desk-flow-${++transactionNo}`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let bleTimeout = false;
  try {
    return await Promise.race([
      operation(id),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          bleTimeout = true;
          reject(new Error('Bluetooth operation timed out.'));
        }, ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (bleTimeout) await ble.cancelTransaction(id).catch(() => undefined);
  }
}

const real = createBluetoothAdapter({
  scan: (services) =>
    io('Bluetooth.scan', async () => {
      const ble = await getManager();
      const found = new Map<string, Device>();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await new Promise<void>((resolve, reject) => {
          timer = setTimeout(resolve, 5000);
          void ble
            .startDeviceScan([...services], { allowDuplicates: false }, (error, device) => {
              if (error) reject(error);
              if (device)
                found.set(device.id, {
                  id: device.id,
                  name: device.localName || device.name || 'Bluetooth desk',
                });
            })
            .catch(reject);
        });
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        await ble.stopDeviceScan();
      }
      return [...found.values()];
    }),
  connect: (id) =>
    io('Bluetooth.connect', async () => {
      const ble = await getManager();
      try {
        const device = await ble.connectToDevice(id, { timeout: 15_000 });
        await transaction(ble, (tx) => device.discoverAllServicesAndCharacteristics(tx), 12_000);
        const inventory = new Map<string, Characteristic>();
        const characteristics = [];
        for (const service of await device.services()) {
          for (const characteristic of await service.characteristics()) {
            const descriptor = {
              service: service.uuid.toLowerCase(),
              id: characteristic.uuid.toLowerCase(),
              readable: characteristic.isReadable,
              writable: characteristic.isWritableWithResponse || characteristic.isWritableWithoutResponse,
            };
            characteristics.push(descriptor);
            inventory.set(`${descriptor.service}/${descriptor.id}`, characteristic);
          }
        }
        const get = ({ service, id }: GattCharacteristic) => {
          const characteristic = inventory.get(`${service}/${id}`);
          if (!characteristic) throw new Error('The desk characteristic is unavailable.');
          return characteristic;
        };
        return {
          characteristics,
          read: (characteristic) =>
            io('Bluetooth.read', async () => {
              const result = await transaction(ble, (tx) => get(characteristic).read(tx));
              if (!result.value) throw new Error('No position data from the desk.');
              return toByteArray(result.value);
            }),
          write: (characteristic, data, preferResponse) =>
            io('Bluetooth.write', async () => {
              const item = get(characteristic);
              const bytes = fromByteArray(Uint8Array.from(data));
              if (item.isWritableWithResponse && (preferResponse || !item.isWritableWithoutResponse)) {
                await transaction(ble, (tx) => item.writeWithResponse(bytes, tx));
              } else if (item.isWritableWithoutResponse) {
                await transaction(ble, (tx) => item.writeWithoutResponse(bytes, tx));
              } else throw new Error('The desk characteristic is not writable.');
            }),
          isConnected: io('Bluetooth.isConnected', () => device.isConnected()),
          close: io('Bluetooth.disconnect', async () => {
            if (await device.isConnected()) await device.cancelConnection();
          }),
        };
      } catch (error) {
        await ble.cancelDeviceConnection(id).catch(() => undefined);
        throw error;
      }
    }),
});

export const controller = createController(
  __DEV__
    ? {
        real,
        simulator: (
          require('@desk-flow/controllers/simulator') as typeof import('@desk-flow/controllers/simulator')
        ).createSimulator(),
      }
    : { real },
  {
    read: () => AsyncStorage.getItem(LIBRARY_STORAGE_KEY),
    write: (value) => AsyncStorage.setItem(LIBRARY_STORAGE_KEY, value),
  },
  notifyFlow,
);
if (__DEV__ && !NativeModules.BlePlx) controller.setSimulated(true);
