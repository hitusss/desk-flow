# Desk Flow

Desk Flow is a desktop and mobile app for controlling a Bluetooth standing desk. Adjust the height manually, save your favorite positions, or build a **flow** that alternates between sitting, standing, and breaks.

A flow is a sequence of timed **steps**. Each step can use a saved position, move to a custom height, or leave the desk where it is. When a step moves the desk, its timer starts **after** the desk reaches the target height.

## Try it without a desk

The browser simulator needs no Bluetooth hardware or native build tools. From the repository root, using [Bun](https://bun.sh/) 1.4.5 and Node.js 24:

```sh
bun install --frozen-lockfile
bun run --filter @desk-flow/desktop dev
```

Open the URL Vite prints (usually <http://localhost:5173>), then:

1. Select **Find virtual desk** → **Virtual desk**.
2. Open **Flow** → **New flow** and name it `Sit and stand`.
3. Use **Add step** to build the sequence below. Choose **Custom** to enter a height.

   | Step | Duration (min) | Height |
   | --- | ---: | --- |
   | Sit | 25 | 72 cm |
   | Stand | 10 | 110 cm |
   | Stretch | 5 | No change |

4. Select **Save flow**, then **Start flow**. To repeat the sequence, turn on **Loop flow** before starting.

For a quick test, enter `0.1` minutes per step. That's six seconds at each position. Keep the tab visible: hiding it pauses the flow, and you must select **Resume** to continue.

## Connect a physical desk

Desk Flow supports the LINAK Bluetooth Low Energy protocol used by the IKEA IDÅSEN, with a height range of **62–127 cm**. The app checks the controller's Bluetooth capabilities when connecting. A matching device name alone doesn't establish compatibility.

Bluetooth requires a native app. After installing dependencies as above, choose a platform:

| Platform | Setup | Run from the repository root |
| --- | --- | --- |
| Desktop | Install Rust and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) | `bun run dev:desktop` |
| Android | Set up [Android Studio and the Android SDK](https://docs.expo.dev/get-started/set-up-your-environment/) | `bun run --filter @desk-flow/mobile android --device` |
| iOS | Set up [Xcode on macOS](https://docs.expo.dev/get-started/set-up-your-environment/) | `bun run --filter @desk-flow/mobile ios --device` |

On mobile, use a physical device and a native development build. Expo Go doesn't include the Bluetooth module. Once the development build is installed, `bun run dev:mobile` starts the Expo development server.

1. Turn on Bluetooth and put the desk in pairing mode. Disconnect any other app controlling the desk.
2. Select **Find nearby desks**, grant the requested permissions, and select your desk.
3. Open **Desk** to raise or lower the desk, enter a target height, or save the current position.

**Keep the desk's path clear.** A flow can move the desk automatically at each step. If **Stop** doesn't respond over Bluetooth, use the desk's physical controls.

## Running flows

- Keep the app in the foreground. Backgrounding pauses the flow; returning doesn't restart it automatically.
- **Pause** preserves the remaining time. **Resume** returns the desk to the step's target height, if set, before continuing. **End** exits the flow and restores manual control.
- Enable flow notifications for step changes and completion alerts.
- Flows and saved positions stay local to each device and are stored separately for each desk. The simulator has its own library.

## Development

The [Tauri desktop app](apps/desktop) and [Expo mobile app](apps/mobile) share three TypeScript packages:

- [`packages/core`](packages/core) — desk control, flow execution, validation, and local library management.
- [`packages/controllers`](packages/controllers) — Bluetooth controller detection, the IDÅSEN protocol, and the development simulator.
- [`packages/react`](packages/react) — React hooks for controller state and notification permissions.

Run the workspace checks and the separate Rust check used by [CI](.github/workflows/check.yml):

```sh
bun run check  # Type checks, tests, Vite build, and Expo exports
cargo check --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
```

The Rust check requires the desktop prerequisites. To run just the shared package tests, use `bun run test`.

## License

[MIT](LICENSE)
