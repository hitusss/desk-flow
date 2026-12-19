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

Desk Flow supports the LINAK Bluetooth Low Energy protocol used by the IKEA IDÅSEN. The app checks the controller's Bluetooth capabilities when connecting. A matching device name alone doesn't establish compatibility.

On startup, Desk Flow scans once for the last Bluetooth desk you connected to. If you’re upgrading and have saved data for just one Bluetooth desk, it tries that desk. If the desk isn’t found, choose one from the scan results or scan again. Connecting never starts a flow or moves the desk. **Disconnect** keeps you disconnected until you choose a desk or restart the app. Deleting a desk’s data in **Settings** also forgets it for automatic connection.

On each connection, Desk Flow reads the controller's stored base height when available. It uses that height for both the display and movement targets, with the IDÅSEN's **65 cm of travel**. For example, a 62.36 cm base gives a range of 62.36–127.36 cm. The upper endpoint is calculated, not read from the desk. If calibration is unavailable or invalid, the range defaults to **62–127 cm**. Saved heights stay in centimetres; check them before running a flow after calibration changes.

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

- **Windows, macOS and Linux:** Close the window to keep Desk Flow running in the system tray (menu bar on macOS). Flows can still move the desk while the window is closed. Use **Show Desk Flow** or launch the app again to reopen it. The tray menu also lets you stop the desk and pause a flow, or **Quit Desk Flow** to disconnect and exit.
- **Browser and mobile:** Backgrounding pauses the flow; returning doesn't restart it automatically.
- **Pause** preserves the remaining time. **Resume** returns the desk to the step's target height, if set, before continuing. **End** exits the flow and restores manual control.
- Enable flow notifications for step changes and completion alerts.

## Desktop startup

In the installed desktop app, open **Settings → Startup** and enable **Launch Desk Flow at login**. You can also enable **Start in the system tray** to keep the window hidden at login (in the menu bar on macOS). To open it, choose **Show Desk Flow** from the tray menu or launch the app normally. Both options are off by default.

## Managing saved data

To reorder saved positions, drag the handle on the left of a position up or down. The order saves automatically for that desk and appears in the bar widget.

Open **Settings** in the header, even without a desk connected. Select **Delete** next to one desk to remove its flows and saved positions, or **Delete all saved data** to clear every desk, including the simulator. Both actions require confirmation and affect only this device. They don’t unpair your desk.

## Omarchy bar widget

The [Desk Flow widget](apps/omarchy/hitusss.desk-flow) controls the native Linux app. Install the desktop prerequisites above, then run these commands from the repository root:

```sh
bun run --filter @desk-flow/desktop tauri build --no-bundle
install -Dm755 apps/desktop/src-tauri/target/release/desk-flow ~/.local/bin/desk-flow
mkdir -p ~/.config/omarchy/plugins
cp -R apps/omarchy/hitusss.desk-flow ~/.config/omarchy/plugins/
omarchy-shell shell reloadPlugins
omarchy bar put hitusss.desk-flow --section right
```

If the bar still shows old labels after updating the plugin, run `omarchy restart shell` to clear cached widget code.

Click the desk icon → **Open Desk Flow**, then connect your desk and save positions or flows in the app. Restart the app if it was already running when you installed the widget. You can then close the window to the tray and keep using the widget.

- Use **−** and **+** to adjust the target by 1 cm, then **Move**. Selecting a saved position under **Desk** moves the desk immediately.
- Under **Flow**, optionally enable **Loop flow**, then select a flow to start it. The bar shows the step countdown. Open the widget to pause, resume or end the flow.
- **Right-click the desk icon** or select **Stop** to interrupt movement and pause a running flow.

When the plugin is installed, the app opens `$XDG_RUNTIME_DIR/desk-flow.sock`. Other processes running as your user can also read desk status and send controls. To remove the integration, run `omarchy plugin remove hitusss.desk-flow` and restart Desk Flow.

## Development

The [Tauri desktop app](apps/desktop) and [Expo mobile app](apps/mobile) share three TypeScript packages:

- [`packages/core`](packages/core) — desk control, flow execution, validation, and local library management.
- [`packages/controllers`](packages/controllers) — Bluetooth controller detection, the IDÅSEN protocol, and the development simulator.
- [`packages/react`](packages/react) — React hooks for controller state and notification permissions.

Every desk adapter must supply `readLimits` for the connected desk. `DeskAdapter.connect` runs it on every connection before creating movement controls. A controller can declare `defaultLimits` for failed or invalid readings. If neither source provides a valid range in centimetres (`0 < min < max`, both finite), the adapter closes the connection. The profile and controls use the same resolved limits.

Run the workspace checks and the separate Rust check used by [CI](.github/workflows/check.yml) on Linux, macOS and Windows:

```sh
bun run check  # Type checks, tests, Vite build, and Expo exports
cargo check --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
```

The Rust check requires the desktop prerequisites. To run the shared package and desktop widget tests, use `bun run test`.

## License

[MIT](LICENSE)
