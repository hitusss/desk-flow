//! Local, newline-delimited JSON bridge. The webview remains the sole desk controller.
use std::{
    fs, io,
    os::unix::fs::{FileTypeExt, MetadataExt},
    sync::Arc,
};
use tauri::{AppHandle, Emitter, Listener, Manager};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{UnixListener, UnixStream},
    sync::{watch, Semaphore},
};

struct Bar;

pub fn start(app: AppHandle) -> io::Result<bool> {
    if app.try_state::<Bar>().is_some() {
        return Ok(true); // Webview reload.
    }
    let paths = app.path();
    let config = paths.config_dir().map_err(io::Error::other)?;
    if !config
        .join("omarchy/plugins/hitusss.desk-flow/manifest.json")
        .is_file()
    {
        return Ok(false);
    }
    let runtime = paths.runtime_dir().map_err(io::Error::other)?;
    let dir = runtime.metadata()?;
    if !dir.is_dir() || dir.mode() & 0o077 != 0 || dir.uid() != fs::metadata("/proc/self")?.uid() {
        return Err(io::Error::other(
            "Desk Flow needs a private XDG_RUNTIME_DIR",
        ));
    }

    // Only the owning instance may remove a stale socket from a previous run.
    let lock = fs::File::options()
        .create(true)
        .write(true)
        .truncate(false)
        .open(runtime.join("desk-flow.lock"))?;
    lock.try_lock()?;
    let path = runtime.join("desk-flow.sock");
    if path
        .symlink_metadata()
        .is_ok_and(|m| m.file_type().is_socket())
    {
        fs::remove_file(&path)?;
    }
    let listener = UnixListener::bind(path)?;
    // Wake an already-running bar without polling for the app.
    lock.set_modified(std::time::SystemTime::now())?;
    let (updates, latest) = watch::channel(String::new());
    app.listen("bar-state", move |event| {
        updates.send_replace(format!("{}\n", event.payload()));
    });
    app.manage(Bar);
    tauri::async_runtime::spawn(async move {
        let _lock = lock;
        let slots = Arc::new(Semaphore::new(16));
        while let Ok((stream, _)) = listener.accept().await {
            let Ok(slot) = slots.clone().try_acquire_owned() else {
                continue;
            };
            let app = app.clone();
            let latest = latest.clone();
            tokio::spawn(async move {
                let _slot = slot;
                client(stream, latest, app).await;
            });
        }
    });
    Ok(true)
}

async fn client(stream: UnixStream, mut latest: watch::Receiver<String>, app: AppHandle) {
    let (read, mut write) = stream.into_split();
    let mut reader = BufReader::new(read);
    // Never queue a history of heights or let a slow reader block Stop.
    let publish = async {
        loop {
            let state = latest.borrow_and_update().clone();
            if write.write_all(state.as_bytes()).await.is_err() || latest.changed().await.is_err() {
                break;
            }
        }
    };
    let commands = async {
        let mut line = String::new();
        loop {
            line.clear();
            let mut input = (&mut reader).take(2048);
            if input.read_line(&mut line).await.is_err() || !line.ends_with('\n') {
                break;
            }
            if app.emit("bar-command", &line).is_err() {
                break;
            }
        }
    };
    tokio::select! { _ = publish => (), _ = commands => () }
}
