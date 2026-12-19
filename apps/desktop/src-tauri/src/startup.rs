use serde::Serialize;
use std::{ffi::OsStr, fs, io, path::PathBuf};
use tauri::{AppHandle, Manager};
use tauri_plugin_autostart::ManagerExt;

pub const LOGIN_ARG: &str = "--autostart";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupSettings {
    auto_start: bool,
    start_in_tray: bool,
}

fn tray_preference(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join("start-in-tray"))
        .map_err(|error| error.to_string())
}

fn start_in_tray(app: &AppHandle) -> Result<bool, String> {
    tray_preference(app)?
        .try_exists()
        .map_err(|error| error.to_string())
}

pub fn silent_login(app: &AppHandle, args: impl IntoIterator<Item = impl AsRef<OsStr>>) -> bool {
    if !args
        .into_iter()
        .skip(1)
        .any(|arg| arg.as_ref() == LOGIN_ARG)
    {
        return false;
    }
    match start_in_tray(app) {
        Ok(enabled) => enabled,
        Err(error) => {
            eprintln!("Could not read Desk Flow startup preference: {error}");
            false
        }
    }
}

#[tauri::command]
pub fn startup_settings(app: AppHandle) -> Result<StartupSettings, String> {
    Ok(StartupSettings {
        auto_start: app
            .autolaunch()
            .is_enabled()
            .map_err(|error| error.to_string())?,
        start_in_tray: start_in_tray(&app)?,
    })
}

#[tauri::command]
pub fn set_auto_start(app: AppHandle, enabled: bool) -> Result<(), String> {
    let launch = app.autolaunch();
    let result = if enabled {
        launch.enable()
    } else {
        launch.disable()
    };
    result.map_err(|error| error.to_string())
}

#[tauri::command]
pub fn set_start_in_tray(app: AppHandle, enabled: bool) -> Result<(), String> {
    let path = tray_preference(&app)?;
    let result = if enabled {
        let dir = path
            .parent()
            .ok_or("Startup configuration directory is missing.")?;
        fs::create_dir_all(dir).and_then(|()| fs::File::create(path).map(drop))
    } else {
        match fs::remove_file(path) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            result => result,
        }
    };
    result.map_err(|error| error.to_string())
}
