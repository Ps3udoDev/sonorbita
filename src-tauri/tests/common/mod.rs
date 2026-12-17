#![allow(dead_code)]
use std::f64::consts::PI;

const FS: f64 = 48_000.0;
const TRAMO: usize = 240_000; // tramas por tramo de 5 s
const RAMPA: usize = 240; // 5 ms
const PICO: f64 = 8_192.0; // 0,25 de escala completa

fn seno(f: f64, n: usize) -> f64 {
    (2.0 * PI * f * n as f64 / FS).sin()
}

fn rampa(n: usize) -> f64 {
    n.min(TRAMO - 1 - n).min(RAMPA) as f64 / RAMPA as f64
}

fn q(x: f64) -> i16 {
    (x * PICO).round() as i16
}

/// Señal patrón de 30 s intercalada L,R (2 880 000 muestras).
pub fn patron() -> Vec<i16> {
    let mut p = Vec::with_capacity(TRAMO * 6 * 2);
    for n in 0..TRAMO {
        let v = q(seno(440.0, n) * rampa(n));
        p.extend([v, v]);
    }
    for n in 0..TRAMO {
        let u = n as f64 / (TRAMO - 1) as f64;
        let s = seno(440.0, n) * rampa(n);
        p.extend([q(s * (PI * u / 2.0).cos()), q(s * (PI * u / 2.0).sin())]);
    }
    for n in 0..TRAMO {
        p.extend([q(seno(220.0, n) * rampa(n)), q(seno(880.0, n) * rampa(n))]);
    }
    for n in 0..TRAMO {
        let v = q(seno(440.0, n) * rampa(n));
        p.extend([v, -v]);
    }
    // diez ráfagas de 1 kHz, 960 muestras con Hann, centradas a 0,25 s de cada bloque de 0,5 s
    let mut r = vec![0i16; TRAMO * 2];
    for k in 0..10 {
        let ini = k * 24_000 + 12_000 - 480;
        for i in 0..960 {
            let hann = 0.5 - 0.5 * (2.0 * PI * i as f64 / 959.0).cos();
            let v = q(seno(1000.0, i) * hann);
            r[2 * (ini + i)] = v;
            r[2 * (ini + i) + 1] = v;
        }
    }
    p.extend(r);
    p.resize(TRAMO * 6 * 2, 0);
    p
}

/// WAV PCM16 estéreo 48 kHz silencioso, cabecera estándar de 44 bytes.
pub fn wav(frames: usize) -> Vec<u8> {
    let data = (frames * 4) as u32;
    let mut b = Vec::with_capacity(44 + data as usize);
    b.extend(b"RIFF");
    b.extend((36 + data).to_le_bytes());
    b.extend(b"WAVEfmt ");
    b.extend(16u32.to_le_bytes());
    b.extend(1u16.to_le_bytes());
    b.extend(2u16.to_le_bytes());
    b.extend(48_000u32.to_le_bytes());
    b.extend((48_000u32 * 4).to_le_bytes());
    b.extend(4u16.to_le_bytes());
    b.extend(16u16.to_le_bytes());
    b.extend(b"data");
    b.extend(data.to_le_bytes());
    b.resize(44 + data as usize, 0);
    b
}

struct Temporal(std::path::PathBuf);

impl Drop for Temporal {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn temporal(ext: &str) -> Temporal {
    use std::sync::atomic::{AtomicUsize, Ordering};
    static N: AtomicUsize = AtomicUsize::new(0);
    let n = N.fetch_add(1, Ordering::Relaxed);
    Temporal(std::env::temp_dir().join(format!("sonorbita-{}-{}.{ext}", std::process::id(), n)))
}

/// Escribe `bytes` en un archivo temporal único, ejecuta `test` y lo borra aunque falle.
pub fn with_file(bytes: &[u8], test: impl FnOnce(&std::path::Path)) {
    with_ext(bytes, "wav", test);
}

/// Como `with_file`, con la extensión indicada.
pub fn with_ext(bytes: &[u8], ext: &str, test: impl FnOnce(&std::path::Path)) {
    let t = temporal(ext);
    std::fs::write(&t.0, bytes).unwrap();
    test(&t.0);
}

/// WAV PCM16 estéreo a `rate`, con `pcm` intercalado L,R.
pub fn wav_at(rate: u32, pcm: &[i16]) -> Vec<u8> {
    let spec = hound::WavSpec {
        channels: 2,
        sample_rate: rate,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut cur = std::io::Cursor::new(Vec::new());
    let mut w = hound::WavWriter::new(&mut cur, spec).unwrap();
    for &s in pcm {
        w.write_sample(s).unwrap();
    }
    w.finalize().unwrap();
    cur.into_inner()
}

/// Como `with_file`, pero con un archivo disperso de `len` bytes (sin escribirlos).
pub fn with_sparse_file(len: u64, test: impl FnOnce(&std::path::Path)) {
    let t = temporal("wav");
    std::fs::File::create(&t.0).unwrap().set_len(len).unwrap();
    test(&t.0);
}

pub fn escribir(path: &std::path::Path) -> Result<(), hound::Error> {
    let spec = hound::WavSpec {
        channels: 2,
        sample_rate: 48_000,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut w = hound::WavWriter::create(path, spec)?;
    for s in patron() {
        w.write_sample(s)?;
    }
    w.finalize()
}
