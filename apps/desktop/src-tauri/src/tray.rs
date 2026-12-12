use std::time::Duration;
use tauri::{menu::MenuBuilder, tray::TrayIconBuilder, AppHandle, Emitter, Manager, WindowEvent};

pub fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn install(app: &tauri::App) -> tauri::Result<()> {
    let menu = MenuBuilder::new(app)
        .text("desk-show", "Show Desk Flow")
        .text("desk-stop", "Stop desk and pause flow")
        .separator()
        .text("desk-quit", "Quit Desk Flow")
        .build()?;
    let mut tray = TrayIconBuilder::with_id("desk-flow")
        .tooltip("Desk Flow")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "desk-show" => show(app),
            "desk-stop" => {
                let _ = app.emit("tray-stop", ());
            }
            "desk-quit" => quit(app),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;

    // Only intercept close once there is a way to restore the window.
    if let Some(window) = app.get_webview_window("main") {
        let main = window.clone();
        window.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = main.hide();
            }
        });
    }
    Ok(())
}

fn quit(app: &AppHandle) {
    // Let an active move issue its Bluetooth stop writes before tearing down the webview.
    let _ = app.emit("tray-quit", ());
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        // Quit must still work if the webview is unresponsive.
        tokio::time::sleep(Duration::from_secs(5)).await;
        app.exit(0);
    });
}

#[tauri::command]
pub async fn quit_ready(app: AppHandle) {
    let _ = super::ble_disconnect(app.state()).await;
    app.exit(0);
}

// JavaScript timeouts in a hidden webview can be throttled past a desk's keep-alive window.
#[tauri::command]
pub async fn desk_delay(ms: u32) {
    tokio::time::sleep(Duration::from_millis(ms.into())).await;
}
