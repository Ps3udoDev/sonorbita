mod common;
use sonorbita_lib::wav::{WavError, read_preview};

#[test]
fn limites_y_recorte() {
    for (n, esperado, recorte) in [
        (48_000, 48_000, false),
        (1_440_000, 1_440_000, false),
        (1_488_000, 1_440_000, true),
    ] {
        let bytes = common::wav(n);
        common::with_file(&bytes, |p| {
            let antes = std::fs::read(p).unwrap();
            let c = read_preview(p).unwrap();
            assert_eq!(
                (c.frames, c.trimmed, c.pcm.len()),
                (esperado, recorte, 2 * esperado)
            );
            assert_eq!(std::fs::read(p).unwrap(), antes);
        });
    }
    common::with_file(&common::wav(47_999), |p| {
        assert!(matches!(read_preview(p), Err(WavError::TooShort)))
    });
}

#[test]
fn rechaza_sufijo_truncado() {
    let mut b = common::wav(1_488_000);
    b.truncate(b.len() - 4);
    common::with_file(&b, |p| {
        assert!(matches!(read_preview(p), Err(WavError::Malformed)))
    });
    b[40..44].copy_from_slice(&u32::MAX.to_le_bytes());
    common::with_file(&b, |p| assert!(read_preview(p).is_err()));
    // RIFF consistente con el archivo; solo el tamaño de `data` desborda
    let mut c = common::wav(48_000);
    c[40..44].copy_from_slice(&u32::MAX.to_le_bytes());
    common::with_file(&c, |p| {
        assert!(matches!(read_preview(p), Err(WavError::Malformed)))
    });
}

#[test]
fn formatos_excluidos() {
    use hound::{SampleFormat::*, WavSpec, WavWriter};
    use sonorbita_lib::import::{ImportError, read_audio};
    for (channels, sample_rate, bits, sample_format, texto) in [
        (1, 44_100, 16, Int, "mono PCM de 16 bits a 44,1 kHz"),
        (1, 48_000, 16, Int, "mono PCM de 16 bits a 48 kHz"),
        (2, 32_000, 16, Int, "estéreo PCM de 16 bits a 32 kHz"),
        (
            2,
            48_000,
            32,
            Float,
            "estéreo de coma flotante de 32 bits a 48 kHz",
        ),
        (2, 48_000, 24, Int, "estéreo PCM de 24 bits a 48 kHz"),
    ] {
        let mut cur = std::io::Cursor::new(Vec::new());
        let mut w = WavWriter::new(
            &mut cur,
            WavSpec {
                channels,
                sample_rate,
                bits_per_sample: bits,
                sample_format,
            },
        )
        .unwrap();
        for _ in 0..100 {
            match (sample_format, bits) {
                (Float, _) => w.write_sample(0f32).unwrap(),
                (_, 24) => w.write_sample(0i32).unwrap(),
                _ => w.write_sample(0i16).unwrap(),
            }
        }
        w.finalize().unwrap();
        common::with_file(cur.get_ref(), |p| {
            assert!(matches!(read_preview(p), Err(WavError::Format)));
            let e = read_audio(p).unwrap_err();
            assert!(
                matches!(e, ImportError::Format { channels: c, rate: r, .. } if (c, r) == (channels, sample_rate))
            );
            let m = e.to_string();
            assert!(m.contains(texto), "{m}");
            assert!(!m.contains(&*p.to_string_lossy()));
        });
    }
}

#[test]
fn archivo_excesivo() {
    common::with_sparse_file(134_217_729, |p| {
        assert!(matches!(read_preview(p), Err(WavError::TooLarge)))
    });
}

#[test]
fn rechaza_rutas_no_locales() {
    for p in [r"\\servidor\recurso\a.wav", r"\\?\C:\a.wav", r"\\.\COM1"] {
        assert!(matches!(
            read_preview(std::path::Path::new(p)),
            Err(WavError::NotLocal)
        ));
    }
    assert!(matches!(
        read_preview(&std::env::temp_dir()),
        Err(WavError::NotLocal)
    ));
}
