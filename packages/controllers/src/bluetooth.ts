import * as Effect from 'effect/Effect';
import * as Result from 'effect/Result';
import { attempt } from '@desk-flow/core';
import type { DeskAdapter, DeskLink, DeskProfile, Device } from '@desk-flow/core';
import { linakController } from './idasen';

export type GattCharacteristic = { service: string; id: string };
export type GattCapability = GattCharacteristic & { readable: boolean; writable: boolean };
export type GattConnection = {
  characteristics: ReadonlyArray<GattCapability>;
  read(characteristic: GattCharacteristic): Effect.Effect<Uint8Array, Error>;
  write(
    characteristic: GattCharacteristic,
    bytes: ReadonlyArray<number>,
    preferResponse: boolean,
  ): Effect.Effect<void, Error>;
  close: Effect.Effect<void, Error>;
  isConnected?: Effect.Effect<boolean, Error>;
};
export type BluetoothTransport = {
  scan(services: ReadonlyArray<string>): Effect.Effect<ReadonlyArray<Device>, Error>;
  connect(id: string): Effect.Effect<GattConnection, Error>;
};
export type DeskController = {
  advertisements: ReadonlyArray<string>;
  profile: DeskProfile;
  matches(characteristics: GattConnection['characteristics']): boolean;
  open(gatt: GattConnection): DeskLink;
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
  return {
    scan: services.length ? transport.scan(services) : Effect.succeed([]),
    connect: (id) =>
      Effect.gen(function* () {
        const gatt = yield* transport.connect(id);
        // Advertisements narrow discovery; only the discovered GATT capabilities select a controller.
        const matches = controllers.filter((controller) => controller.matches(gatt.characteristics));
        if (matches.length !== 1) {
          yield* gatt.close.pipe(Effect.ignore);
          return yield* Effect.fail(
            new Error(
              matches.length
                ? 'This desk matches more than one supported controller.'
                : 'This desk does not expose a supported Bluetooth controller.',
            ),
          );
        }
        const controller = matches[0];
        const reportedModel = gatt.characteristics.find(
          (entry) =>
            entry.readable &&
            entry.id.toLowerCase() === modelNumber.id &&
            entry.service.toLowerCase() === modelNumber.service,
        );
        if (reportedModel) {
          const model = yield* gatt.read(reportedModel).pipe(
            Effect.flatMap((bytes) => attempt(() => decodeModel(bytes))),
            Effect.result,
          );
          if (Result.isSuccess(model) && model.success) {
            return { profile: { ...controller.profile, model: model.success }, link: controller.open(gatt) };
          }
        }
        return { profile: controller.profile, link: controller.open(gatt) };
      }),
  };
}
