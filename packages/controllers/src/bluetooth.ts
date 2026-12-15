import * as Effect from 'effect/Effect';
import { attempt, DeskAdapter, DeskError } from '@desk-flow/core';
import type { DeskControls, DeskLimits, DeskSession, Device } from '@desk-flow/core';
import { linakController } from './idasen';

export type GattCharacteristic = { service: string; id: string };
export type GattCapability = GattCharacteristic & { readable: boolean; writable: boolean };
export type GattConnection = {
  characteristics: ReadonlyArray<GattCapability>;
  read(characteristic: GattCharacteristic): Effect.Effect<Uint8Array, DeskError>;
  write(
    characteristic: GattCharacteristic,
    bytes: ReadonlyArray<number>,
    preferResponse: boolean,
  ): Effect.Effect<void, DeskError>;
  close: Effect.Effect<void, DeskError>;
  isConnected?: Effect.Effect<boolean, DeskError>;
};
export type BluetoothTransport = {
  scan(services: ReadonlyArray<string>): Effect.Effect<ReadonlyArray<Device>, DeskError>;
  connect(id: string): Effect.Effect<GattConnection, DeskError>;
};
export type DeskController = {
  advertisements: ReadonlyArray<string>;
  matches(characteristics: GattConnection['characteristics']): boolean;
  controller: string;
  readLimits(gatt: GattConnection): Effect.Effect<DeskLimits, DeskError>;
  defaultLimits?: DeskLimits;
  controls(gatt: GattConnection, limits: DeskLimits): DeskControls;
};

const supportedControllers = [linakController];
const modelNumber = {
  service: '0000180a-0000-1000-8000-00805f9b34fb',
  id: '00002a24-0000-1000-8000-00805f9b34fb',
};

function decodeModel(bytes: Uint8Array) {
  const encoded = Array.from(bytes.subarray(0, 120), (byte) => `%${byte.toString(16).padStart(2, '0')}`).join(
    '',
  );
  return decodeURIComponent(encoded)
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim();
}

export function createBluetoothAdapter(
  transport: BluetoothTransport,
  controllers: ReadonlyArray<DeskController> = supportedControllers,
): DeskAdapter {
  const services = [...new Set(controllers.flatMap((controller) => controller.advertisements))];
  const open = Effect.fn('Bluetooth.open')(function* (id: string) {
      const gatt = yield* transport.connect(id);
      const matches = controllers.filter((controller) => controller.matches(gatt.characteristics));
      if (matches.length !== 1) {
        yield* gatt.close.pipe(Effect.ignore);
        return yield* new DeskError({
          operation: 'Bluetooth.open',
          message: matches.length
            ? 'This desk matches more than one supported controller.'
            : 'This desk does not expose a supported Bluetooth controller.',
        });
      }
      const selected = matches[0];
      const reportedModel = gatt.characteristics.find(
        (entry) =>
          entry.readable &&
          entry.id.toLowerCase() === modelNumber.id &&
          entry.service.toLowerCase() === modelNumber.service,
      );
      const model = reportedModel
        ? yield* gatt.read(reportedModel).pipe(
            Effect.flatMap((bytes) => attempt('Bluetooth.decodeModel', () => decodeModel(bytes))),
            Effect.orElseSucceed(() => undefined),
          )
        : undefined;
      const session: DeskSession = {
        controller: selected.controller,
        model: model || undefined,
        readLimits: selected.readLimits(gatt),
        defaultLimits: selected.defaultLimits,
        controls: (limits: DeskLimits) => selected.controls(gatt, limits),
        close: gatt.close,
      };
      return session;
  });
  return new DeskAdapter(services.length ? transport.scan(services) : Effect.succeed([]), open);
}
