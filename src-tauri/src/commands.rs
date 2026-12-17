use std::sync::{Mutex, MutexGuard};

use tauri::ipc::Response;
use tauri::{AppHandle, Manager, State as Tauri};
use tauri_plugin_dialog::DialogExt;

use crate::import::{self, Preview};
use crate::session::{AppError, Info, Session, State};
use crate::{analysis, player};

type Shared<'a> = Tauri<'a, Mutex<Session>>;

fn lock(m: &Mutex<Session>) -> MutexGuard<'_, Session> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Selector nativo, lectura y análisis fuera del bloqueo; JavaScript nunca envía rutas.
fn prepare(app: &AppHandle) -> Result<Option<(String, Preview, Vec<u8>)>, AppError> {
    let Some(picked) = app
        .dialog()
        .file()
        .add_filter("Audio", &["wav", "mp3"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|_| AppError::from(import::ImportError::NotLocal))?;
    let name = path
        .file_name()
        .map_or_else(String::new, |n| n.to_string_lossy().into_owned());
    let preview = import::read_audio(&path)?;
    let volume = analysis::volume(&preview.clip);
    Ok(Some((name, preview, volume)))
}

#[tauri::command]
pub async fn open_audio(app: AppHandle) -> Result<Option<Info>, AppError> {
    lock(&app.state::<Mutex<Session>>()).begin_open()?;
    let a = app.clone();
    let done = tauri::async_runtime::spawn_blocking(move || {
        let r = prepare(&a);
        // Sondea la salida solo tras un éxito, fuera del bloqueo.
        let available = matches!(r, Ok(Some(_))) && player::available();
        let state = a.state::<Mutex<Session>>();
        let mut s = lock(&state);
        match r {
            Ok(Some((name, preview, volume))) => {
                Ok(Some(s.install(name, preview, volume, available)))
            }
            Ok(None) => {
                s.cancel_open();
                Ok(None)
            }
            Err(e) => {
                s.cancel_open();
                Err(e)
            }
        }
    })
    .await;
    done.unwrap_or_else(|_| {
        lock(&app.state::<Mutex<Session>>()).cancel_open();
        Err(AppError {
            code: "unknown".into(),
            message: "La apertura se interrumpió. Vuelve a intentarlo.".into(),
        })
    })
}

#[tauri::command]
pub fn get_volume(s: Shared, id: u32) -> Result<Response, AppError> {
    lock(&s).volume(id).map(Response::new)
}

#[tauri::command]
pub fn get_left(s: Shared, id: u32) -> Result<Response, AppError> {
    lock(&s).left(id).map(Response::new)
}

#[tauri::command]
pub fn play(s: Shared, id: u32) -> Result<State, AppError> {
    lock(&s).play(id)
}

#[tauri::command]
pub fn stop(s: Shared, id: u32, run: u32) -> Result<State, AppError> {
    lock(&s).stop(id, run)
}

#[tauri::command]
pub fn status(s: Shared, id: u32, run: u32) -> Result<State, AppError> {
    lock(&s).status(id, run)
}
