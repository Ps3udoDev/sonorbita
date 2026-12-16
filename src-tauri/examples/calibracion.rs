#[path = "../tests/common/mod.rs"]
mod common;

fn main() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures");
    std::fs::create_dir_all(&dir).expect("no se pudo crear fixtures/");
    let ruta = dir.join("calibracion.wav");
    common::escribir(&ruta).expect("no se pudo escribir el WAV");
    println!("{}", ruta.display());
}
