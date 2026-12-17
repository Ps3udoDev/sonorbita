mod common;
use sonorbita_lib::analysis::volume;
use sonorbita_lib::convert::ConvertError;
use sonorbita_lib::import::{ImportError, SourceFormat, SourceInfo, read_audio};
use sonorbita_lib::wav::Clip;

#[test]
fn duraciones_de_entrada() {
    for rate in [44_100u32, 48_000] {
        for ms in [990usize, 1000, 1050, 30000, 31000] {
            let n = rate as usize * ms / 1000;
            let b = common::wav_at(rate, &vec![0; 2 * n]);
            common::with_file(&b, |path| {
                let result = read_audio(path);
                if ms < 1000 {
                    assert!(result.is_err());
                    return;
                }
                let p = result.unwrap();
                assert_eq!(p.source.rate, rate);
                assert_eq!(p.clip.frames, (ms * 48).min(1_440_000));
                assert_eq!(p.clip.trimmed, ms > 30000);
                if ms == 1050 {
                    assert_eq!(volume(&p.clip).len(), 11 * 96 * 17);
                }
            });
        }
    }
}

#[test]
fn wav_48_identico() {
    let pcm = common::patron();
    let original = Clip {
        frames: pcm.len() / 2,
        pcm: pcm.clone().into(),
        trimmed: false,
    };
    common::with_file(&common::wav_at(48_000, &pcm), |path| {
        let p = read_audio(path).unwrap();
        assert_eq!(p.clip.pcm, original.pcm);
        assert_eq!(volume(&p.clip), volume(&original));
    });
}

#[test]
fn corto_44100() {
    let b = common::wav_at(44_100, &vec![0; 2 * 44_099]);
    common::with_file(&b, |path| {
        assert!(matches!(
            read_audio(path),
            Err(ImportError::Convert(ConvertError::TooShort))
        ));
    });
}

#[test]
fn tono_44100() {
    use rustfft::{FftPlanner, num_complex::Complex};
    let n = 2 * 44_100;
    let mut pcm = Vec::with_capacity(2 * n);
    for i in 0..n {
        let l = (2.0 * std::f64::consts::PI * 440.0 * i as f64 / 44_100.0).sin() * 16_384.0;
        pcm.extend([l.round() as i16, 0]);
    }
    common::with_file(&common::wav_at(44_100, &pcm), |path| {
        let p = read_audio(path).unwrap();
        assert_eq!(p.clip.frames, 96_000);
        assert!(p.clip.pcm.iter().skip(1).step_by(2).all(|&x| x == 0));
        let centro = p.clip.frames / 2 - 1024;
        let mut buf: Vec<Complex<f64>> = (0..2048)
            .map(|i| Complex::new(p.clip.pcm[2 * (centro + i)] as f64, 0.0))
            .collect();
        FftPlanner::new().plan_fft_forward(2048).process(&mut buf);
        let pico = (1..1024)
            .max_by(|&a, &b| buf[a].norm().total_cmp(&buf[b].norm()))
            .unwrap();
        let pico_hz = pico as f64 * 48_000.0 / 2048.0;
        assert!((pico_hz - 440.0_f64).abs() < 23.44, "{pico_hz}");
    });
}

#[test]
fn extension_y_contenido() {
    let riff = common::wav_at(48_000, &vec![0; 2 * 48_000]);
    for ext in ["WAV", "Wav"] {
        common::with_ext(&riff, ext, |p| assert!(read_audio(p).is_ok()));
    }
    for ext in ["mp3", "MP3"] {
        common::with_ext(&riff, ext, |p| {
            let e = read_audio(p).unwrap_err();
            assert!(matches!(e, ImportError::Mismatch));
            assert_eq!(
                e.to_string(),
                "El contenido no coincide con la extensión. Comprueba el formato del archivo."
            );
        });
    }
    let mut id3 = b"ID3\x04\x00\x00\x00\x00\x00\x00".to_vec();
    id3.resize(4096, 0);
    let mut sync = vec![0xFF, 0xFB, 0x90, 0x00];
    sync.resize(4096, 0);
    for mp3 in [id3, sync] {
        common::with_file(&mp3, |p| {
            assert!(matches!(read_audio(p), Err(ImportError::Mismatch)))
        });
    }
    common::with_file(b"OggS\0\0\0\0\0\0\0\0\0\0", |p| {
        assert!(matches!(read_audio(p), Err(ImportError::Unknown)))
    });
    // AAC ADTS no es MPEG-1 Layer III, tampoco tras una etiqueta ID3.
    let adts = [0xFF, 0xF1, 0x50, 0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    let mut id3_adts = b"ID3\x04\x00\x00\x00\x00\x00\x00".to_vec();
    id3_adts.extend(adts);
    for b in [adts.to_vec(), id3_adts] {
        common::with_ext(&b, "mp3", |p| {
            assert!(matches!(read_audio(p), Err(ImportError::Unknown)))
        });
    }
}

#[test]
fn metadatos_excesivos() {
    // Bloque `junk` de 4 MiB + 2 entre `fmt ` y `data`.
    let base = common::wav(48_000);
    let extra = 4 * 1024 * 1024 + 2;
    let mut b = base[..36].to_vec();
    b.extend(b"junk");
    b.extend((extra as u32).to_le_bytes());
    b.resize(b.len() + extra, 0);
    b.extend(&base[36..]);
    let riff = (b.len() - 8) as u32;
    b[4..8].copy_from_slice(&riff.to_le_bytes());
    common::with_file(&b, |p| {
        assert!(matches!(read_audio(p), Err(ImportError::Metadata)))
    });
    // Justo por debajo del límite sigue siendo válido.
    let mut c = base[..36].to_vec();
    let extra = 4 * 1024 * 1024 - 64;
    c.extend(b"junk");
    c.extend((extra as u32).to_le_bytes());
    c.resize(c.len() + extra, 0);
    c.extend(&base[36..]);
    let riff = (c.len() - 8) as u32;
    c[4..8].copy_from_slice(&riff.to_le_bytes());
    common::with_file(&c, |p| {
        assert_eq!(read_audio(p).unwrap().clip.frames, 48_000)
    });
}

#[test]
fn errores_de_archivo() {
    let mut b = common::wav(1_488_000);
    b.truncate(b.len() - 4);
    common::with_file(&b, |p| {
        assert!(matches!(read_audio(p), Err(ImportError::Decode)))
    });
    let mut c = common::wav(48_000);
    c[40..44].copy_from_slice(&u32::MAX.to_le_bytes());
    common::with_file(&c, |p| {
        assert!(matches!(read_audio(p), Err(ImportError::Decode)))
    });
    common::with_sparse_file(134_217_729, |p| {
        assert!(matches!(read_audio(p), Err(ImportError::TooLarge)))
    });
    for p in [r"\\servidor\recurso\a.wav", r"\\?\C:\a.wav", r"\\.\COM1"] {
        assert!(matches!(
            read_audio(std::path::Path::new(p)),
            Err(ImportError::NotLocal)
        ));
    }
    assert!(matches!(
        read_audio(&std::env::temp_dir()),
        Err(ImportError::NotLocal)
    ));
}

#[test]
fn informacion_de_origen() {
    let b = common::wav_at(44_100, &vec![0; 2 * 44_100]);
    common::with_file(&b, |p| {
        let s = read_audio(p).unwrap().source;
        assert_eq!(
            s,
            SourceInfo {
                format: SourceFormat::WavPcm16,
                rate: 44_100,
                channels: 2,
                saturated: 0,
                gapless: None,
            }
        );
    });
}
