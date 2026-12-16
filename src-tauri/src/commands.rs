use std::sync::{Mutex, MutexGuard};

use tauri::ipc::Response;
use tauri::{AppHandle, Manager, State as Tauri};
use tauri_plugin_dialog::DialogExt;

use crate::session::{AppError, Info, Session, State};
use crate::{analysis, player, wav};

type Shared<'a> = Tauri<'a, Mutex<Session>>;

fn lock(m: &Mutex<Session>) -> MutexGuard<'_, Session> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Selector nativo, lectura y análisis fuera del bloqueo; JavaScript nunca envía rutas.
fn prepare(app: &AppHandle) -> Result<Option<(String, wav::Clip, Vec<u8>)>, AppError> {
    let Some(picked) = app
        .dialog()
        .file()
        .add_filter("WAV", &["wav"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|_| AppError::from(wav::WavError::NotLocal))?;
    let name = path
        .file_name()
        .map_or_else(String::new, |n| n.to_string_lossy().into_owned());
    let clip = wav::read_preview(&path)?;
    let volume = analysis::volume(&clip);
    Ok(Some((name, clip, volume)))
}

#[tauri::command]
pub async fn open_wav(app: AppHandle) -> Result<Option<Info>, AppError> {
    lock(&app.state::<Mutex<Session>>()).begin_open()?;
    let a = app.clone();
    let done = tauri::async_runtime::spawn_blocking(move || {
        let r = prepare(&a);
        let available = player::available();
        let state = a.state::<Mutex<Session>>();
        let mut s = lock(&state);
        match r {
            Ok(Some((name, clip, volume))) => Ok(Some(s.install(name, clip, volume, available))),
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
