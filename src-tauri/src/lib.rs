pub mod analysis;
pub mod clock;
pub mod commands;
pub mod convert;
pub mod import;
pub mod mp3;
pub mod player;
pub mod session;
pub mod wav;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(std::sync::Mutex::new(session::Session::default()))
        .invoke_handler(tauri::generate_handler![
            commands::open_audio,
            commands::get_volume,
            commands::get_left,
            commands::play,
            commands::stop,
            commands::status
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar Sonórbita");
}
