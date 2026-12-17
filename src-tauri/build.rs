fn main() {
    let commands = &[
        "open_audio",
        "get_volume",
        "get_left",
        "play",
        "stop",
        "status",
    ];
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(commands)),
    )
    .expect("error al generar permisos de Tauri");
}
