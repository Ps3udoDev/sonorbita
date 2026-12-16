pub mod analysis;
pub mod clock;
pub mod player;
pub mod wav;
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error al iniciar Sonórbita");
}
