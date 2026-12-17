//! Requiere `fixtures/fase-0-5`: `cargo run --example calibracion` y `scripts/generar-pruebas-mp3.ps1`.
use std::path::PathBuf;

use sonorbita_lib::import::read_audio;
use sonorbita_lib::wav::Clip;

fn carpeta() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../fixtures/fase-0-5")
}

fn fixture(rate: u32, mode: &str, tag: &str, ext: &str) -> PathBuf {
    carpeta().join(format!("patron-{rate}-{mode}-{tag}.{ext}"))
}

/// Centro de energía (L²+R²) de cada ráfaga, en ±100 ms alrededor de `972000 + k*24000`.
fn centros(c: &Clip) -> [usize; 10] {
    std::array::from_fn(|k| {
        let mid = 972_000 + k * 24_000;
        let (mut e, mut m) = (0f64, 0f64);
        for n in mid - 4_800..=mid + 4_800 {
            let (l, r) = (c.pcm[2 * n] as f64, c.pcm[2 * n + 1] as f64);
            e += l * l + r * r;
            m += (l * l + r * r) * n as f64;
        }
        assert!(e > 0.0, "ráfaga {k} sin señal");
        (m / e).round() as usize
    })
}

#[test]
fn centros_de_validacion() {
    let mut casos = vec![
        (
            "calibracion-48000-wav".to_string(),
            carpeta().join("../calibracion.wav"),
        ),
        (
            "patron-44100-wav".to_string(),
            carpeta().join("patron-44100.wav"),
        ),
    ];
    for rate in [44_100, 48_000] {
        for mode in ["cbr", "vbr"] {
            for tag in ["xing", "raw"] {
                casos.push((
                    format!("patron-{rate}-{mode}-{tag}"),
                    fixture(rate, mode, tag, "mp3"),
                ));
            }
        }
    }
    for (etiqueta, ruta) in casos {
        let p = read_audio(&ruta).unwrap();
        println!("{etiqueta}: {:?}", centros(&p.clip));
    }
}

#[test]
fn matriz_mp3() {
    for rate in [44_100, 48_000] {
        for mode in ["cbr", "vbr"] {
            for tag in ["xing", "raw"] {
                let p = read_audio(&fixture(rate, mode, tag, "mp3")).unwrap();
                assert_eq!((p.source.rate, p.source.channels), (rate, 2));
                assert_eq!(p.clip.frames, 1_440_000);
                if tag == "xing" {
                    let r = read_audio(&fixture(rate, mode, tag, "wav")).unwrap();
                    assert_eq!(p.clip.frames, r.clip.frames);
                    assert!(!p.clip.trimmed);
                    assert_eq!(p.source.gapless, Some(true));
                    for (a, b) in centros(&p.clip).into_iter().zip(centros(&r.clip)) {
                        assert!(a.abs_diff(b) <= 480);
                    }
                } else {
                    assert_eq!(p.source.gapless, Some(false));
                }
            }
        }
    }
}

/// R4: sin márgenes declarados el retardo del codificador se conserva una sola vez; con ellos,
/// desaparece una sola vez.
#[test]
fn retardo_sin_duplicar() {
    for rate in [44_100u32, 48_000] {
        for mode in ["cbr", "vbr"] {
            let con = centros(
                &read_audio(&fixture(rate, mode, "xing", "mp3"))
                    .unwrap()
                    .clip,
            );
            let sin = centros(&read_audio(&fixture(rate, mode, "raw", "mp3")).unwrap().clip);
            // LAME: 576 de codificador + 529 de decodificador, a la tasa de origen.
            let esperado = (1_105 * 48_000 / rate) as i64;
            for (a, b) in con.into_iter().zip(sin) {
                assert!(
                    (b as i64 - a as i64).abs_diff(esperado) <= 48,
                    "{rate} {mode}: {a} {b}"
                );
            }
        }
    }
}

fn inicio(c: &Clip) -> usize {
    c.pcm.iter().position(|x| x.unsigned_abs() > 100).unwrap() / 2
}

/// Correlación normalizada entre un canal del clip y uno de la referencia.
fn parecido(a: &Clip, ca: usize, b: &Clip, cb: usize) -> f64 {
    let (mut ab, mut aa, mut bb) = (0f64, 0f64, 0f64);
    for n in 0..a.frames {
        let (x, y) = (a.pcm[2 * n + ca] as f64, b.pcm[2 * n + cb] as f64);
        ab += x * y;
        aa += x * x;
        bb += y * y;
    }
    ab / (aa * bb).sqrt()
}

#[test]
fn silencio_inicial_conservado() {
    let p = read_audio(&carpeta().join("corto-44100-cbr-xing.mp3")).unwrap();
    let r = read_audio(&carpeta().join("corto-44100-cbr-xing.wav")).unwrap();
    assert_eq!(p.source.gapless, Some(true));
    assert_eq!((p.clip.frames, r.clip.frames), (120_000, 120_000));
    assert!(
        inicio(&p.clip).abs_diff(24_000) <= 480,
        "{}",
        inicio(&p.clip)
    );
    assert!(inicio(&p.clip).abs_diff(inicio(&r.clip)) <= 48);
    for (ca, cb) in [(0, 1), (1, 0)] {
        assert!(parecido(&p.clip, ca, &r.clip, ca) > 0.9);
        assert!(parecido(&p.clip, ca, &r.clip, cb).abs() < 0.1);
    }
}
