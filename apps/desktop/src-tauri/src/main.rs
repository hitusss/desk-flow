#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use btleplug::{
    api::{Central, CharPropFlags, Manager as _, Peripheral as _, ScanFilter, WriteType},
    platform::{Manager, Peripheral},
};
use serde::Serialize;
use std::{collections::BTreeMap, future::Future, time::Duration};
use tauri::State;
use tokio::{
    sync::Mutex,
    time::{sleep, timeout},
};
use uuid::Uuid;

const COMMAND: &str = "99fa0002-338a-1024-8a49-009c0215f78a";
const PANEL: &str = "99fa0011-338a-1024-8a49-009c0215f78a";
const TARGET: &str = "99fa0031-338a-1024-8a49-009c0215f78a";

#[derive(Default)]
struct Bluetooth {
    adapters: Option<Manager>,
    found: BTreeMap<String, Peripheral>,
    connected: Option<Peripheral>,
}

type BleState = Mutex<Bluetooth>;

#[derive(Serialize)]
struct Device {
    id: String,
    name: String,
}

#[derive(Serialize)]
struct Capability {
    service: String,
    id: String,
    readable: bool,
    writable: bool,
}

async fn bounded<T>(ms: u64, op: impl Future<Output = btleplug::Result<T>>) -> Result<T, String> {
    timeout(Duration::from_millis(ms), op)
        .await
        .map_err(|_| "Bluetooth operation timed out.".to_string())?
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ble_scan(
    state: State<'_, BleState>,
    services: Vec<String>,
) -> Result<Vec<Device>, String> {
    let mut ble = state.lock().await;
    if ble.connected.is_some() {
        return Err("Disconnect your desk before scanning.".into());
    }
    ble.found.clear();
    if ble.adapters.is_none() {
        ble.adapters = Some(bounded(4000, Manager::new()).await?);
    }
    let adapters = bounded(4000, ble.adapters.as_ref().unwrap().adapters()).await?;
    let adapter = adapters
        .first()
        .ok_or("No Bluetooth adapter found. Turn on Bluetooth and try again.")?;
    let services = services
        .iter()
        .map(|value| parse_uuid(value))
        .collect::<Result<Vec<_>, _>>()?;
    if services.is_empty() {
        return Ok(Vec::new());
    }
    bounded(
        4000,
        adapter.start_scan(ScanFilter {
            services: services.clone(),
        }),
    )
    .await?;
    sleep(Duration::from_secs(5)).await;
    bounded(4000, adapter.stop_scan()).await?;

    let mut devices = Vec::new();
    for peripheral in bounded(4000, adapter.peripherals()).await? {
        let Ok(Some(properties)) = bounded(500, peripheral.properties()).await else {
            continue;
        };
        if properties
            .services
            .iter()
            .any(|service| services.contains(service))
        {
            let id = peripheral.id().to_string();
            devices.push(Device {
                id: id.clone(),
                name: properties
                    .local_name
                    .unwrap_or_else(|| "Bluetooth desk".into()),
            });
            ble.found.insert(id, peripheral);
        }
    }
    devices.sort_by(|a, b| (&a.name, &a.id).cmp(&(&b.name, &b.id)));
    Ok(devices)
}

#[tauri::command]
async fn ble_connect(state: State<'_, BleState>, id: String) -> Result<Vec<Capability>, String> {
    let mut ble = state.lock().await;
    if ble.connected.is_some() {
        return Err("A desk is already connected.".into());
    }
    let peripheral = ble
        .found
        .get(&id)
        .ok_or("Desk not found. Scan again.")?
        .clone();
    let result = async {
        if !bounded(2000, peripheral.is_connected()).await? {
            bounded(15_000, peripheral.connect()).await?;
        }
        bounded(12_000, peripheral.discover_services()).await?;
        Ok::<_, String>(
            peripheral
                .characteristics()
                .into_iter()
                .map(|item| Capability {
                    service: item.service_uuid.to_string(),
                    id: item.uuid.to_string(),
                    readable: item.properties.contains(CharPropFlags::READ),
                    writable: item
                        .properties
                        .intersects(CharPropFlags::WRITE | CharPropFlags::WRITE_WITHOUT_RESPONSE),
                })
                .collect(),
        )
    }
    .await;
    match result {
        Ok(characteristics) => {
            ble.connected = Some(peripheral);
            Ok(characteristics)
        }
        Err(error) => {
            let _ = bounded(3000, peripheral.disconnect()).await;
            Err(error)
        }
    }
}

fn parse_uuid(value: &str) -> Result<Uuid, String> {
    Uuid::parse_str(value).map_err(|_| "Invalid Bluetooth UUID.".into())
}

#[tauri::command]
async fn ble_read(
    state: State<'_, BleState>,
    service: String,
    id: String,
) -> Result<Vec<u8>, String> {
    let (service, id) = (parse_uuid(&service)?, parse_uuid(&id)?);
    let ble = state.lock().await;
    let desk = ble.connected.as_ref().ok_or("Desk is not connected.")?;
    let characteristic = desk
        .characteristics()
        .into_iter()
        .find(|c| {
            c.service_uuid == service && c.uuid == id && c.properties.contains(CharPropFlags::READ)
        })
        .ok_or("Readable desk characteristic is unavailable.")?;
    bounded(750, desk.read(&characteristic)).await
}

#[tauri::command]
async fn ble_write(
    state: State<'_, BleState>,
    service: String,
    id: String,
    bytes: Vec<u8>,
    prefer_response: bool,
) -> Result<(), String> {
    let ble = state.lock().await;
    let desk = ble.connected.as_ref().ok_or("Desk is not connected.")?;
    let allowed = match (service.as_str(), id.as_str(), bytes.as_slice()) {
        ("99fa0001-338a-1024-8a49-009c0215f78a", COMMAND, [0xfe | 0xff, 0x00]) => true,
        ("99fa0010-338a-1024-8a49-009c0215f78a", PANEL, [0x7f, 0x81, 0x00]) => true,
        ("99fa0030-338a-1024-8a49-009c0215f78a", TARGET, [0x01, 0x80]) => true,
        ("99fa0030-338a-1024-8a49-009c0215f78a", TARGET, [lo, hi]) => {
            u16::from_le_bytes([*lo, *hi]) <= 6500
        }
        _ => false,
    };
    if !allowed {
        return Err("Unsupported desk command.".into());
    }
    let (service, id) = (parse_uuid(&service)?, parse_uuid(&id)?);
    let characteristic = desk
        .characteristics()
        .into_iter()
        .find(|c| c.service_uuid == service && c.uuid == id)
        .ok_or("Desk control characteristic is unavailable.")?;
    let flags = characteristic.properties;
    let no_response = flags.contains(CharPropFlags::WRITE_WITHOUT_RESPONSE);
    let with_response = flags.contains(CharPropFlags::WRITE);
    let write_type = if with_response && (prefer_response || !no_response) {
        WriteType::WithResponse
    } else if no_response {
        WriteType::WithoutResponse
    } else {
        return Err("This desk characteristic is not writable.".into());
    };
    bounded(750, desk.write(&characteristic, &bytes, write_type)).await
}

#[tauri::command]
async fn ble_is_connected(state: State<'_, BleState>) -> Result<bool, String> {
    let ble = state.lock().await;
    match ble.connected.as_ref() {
        Some(device) => bounded(750, device.is_connected()).await,
        None => Ok(false),
    }
}

#[tauri::command]
async fn ble_disconnect(state: State<'_, BleState>) -> Result<(), String> {
    let mut ble = state.lock().await;
    if let Some(device) = ble.connected.take() {
        if bounded(1500, device.is_connected()).await.unwrap_or(true) {
            return bounded(3000, device.disconnect()).await;
        }
    }
    Ok(())
}

#[cfg(target_os = "linux")]
mod bar;
mod startup;
mod tray;

#[tauri::command]
async fn bar_start(_app: tauri::AppHandle) -> Result<bool, String> {
    #[cfg(target_os = "linux")]
    return bar::start(_app).map_err(|error| error.to_string());
    #[cfg(not(target_os = "linux"))]
    Ok(false)
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if !startup::silent_login(app, args) {
                tray::show(app);
            }
        }))
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .arg(startup::LOGIN_ARG)
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let tray_ready = match tray::install(app) {
                Ok(()) => true,
                Err(error) => {
                    eprintln!("Could not set up Desk Flow tray: {error}");
                    false
                }
            };
            if !tray_ready || !startup::silent_login(app.handle(), std::env::args_os()) {
                tray::show(app.handle());
            }
            Ok(())
        })
        .manage(BleState::default())
        .invoke_handler(tauri::generate_handler![
            bar_start,
            startup::startup_settings,
            startup::set_auto_start,
            startup::set_start_in_tray,
            tray::desk_delay,
            tray::quit_ready,
            ble_scan,
            ble_connect,
            ble_read,
            ble_write,
            ble_is_connected,
            ble_disconnect
        ])
        .build(tauri::generate_context!())
        .expect("could not start Desk Flow")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                tray::show(_app);
            }
        });
}
