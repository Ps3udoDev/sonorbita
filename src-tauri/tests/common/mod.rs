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
