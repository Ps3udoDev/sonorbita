//! Volumen STFT estéreo (balance × banda × tiempo) y bytes del canal izquierdo.
use crate::wav::Clip;
use rustfft::{Fft, FftPlanner, num_complex::Complex};
use std::sync::Arc;

const N: usize = 2048;
const HOP: usize = 512;
const BINS: usize = N / 2 + 1;
const BANDAS: usize = 96;
const LADOS: usize = 17;
const TRAMO: usize = 4800; // 100 ms
const HZ: f64 = 48_000.0 / N as f64;

/// Posición de una celda: balance contiguo, luego banda, luego tiempo.
pub fn index(t: usize, band: usize, side: usize) -> usize {
    (t * BANDAS + band) * LADOS + side
}

/// Canal izquierdo como i16 little-endian (`frames * 2` bytes).
pub fn left_le(clip: &Clip) -> Vec<u8> {
    clip.pcm
        .as_chunks::<2>()
        .0
        .iter()
        .take(clip.frames)
        .flat_map(|f| f[0].to_le_bytes())
        .collect()
}

struct Stft {
    fft: Arc<dyn Fft<f64>>,
    ventana: Vec<f64>,
    buf: Vec<Complex<f64>>,
    scratch: Vec<Complex<f64>>,
}

impl Stft {
    fn new() -> Self {
        let fft = FftPlanner::new().plan_fft_forward(N);
        let scratch = vec![Complex::new(0.0, 0.0); fft.get_inplace_scratch_len()];
        let ventana = (0..N)
            .map(|n| 0.5 - 0.5 * (2.0 * std::f64::consts::PI * n as f64 / N as f64).cos())
            .collect();
        Stft {
            fft,
            ventana,
            buf: vec![Complex::new(0.0, 0.0); N],
            scratch,
        }
    }

    /// Potencia |X|² de los 1025 coeficientes del canal `ch` alrededor de `centro`, con ceros fuera del fragmento.
    fn potencia(&mut self, clip: &Clip, ch: usize, centro: usize, out: &mut [f64; BINS]) {
        for n in 0..N {
            let i = (centro + n).wrapping_sub(N / 2);
            let s = if i < clip.frames {
                clip.pcm[2 * i + ch] as f64 / 32_768.0
            } else {
                0.0
            };
            self.buf[n] = Complex::new(s * self.ventana[n], 0.0);
        }
        self.fft
            .process_with_scratch(&mut self.buf, &mut self.scratch);
        for (o, c) in out.iter_mut().zip(&self.buf) {
            *o = c.norm_sqr();
        }
    }
}

/// Matriz `bloques × 96 × 17` en u8: 0 ausencia, 1…255 entre −60 dB y el máximo.
pub fn volume(clip: &Clip) -> Vec<u8> {
    let bloques = clip.frames.div_ceil(TRAMO);
    let mut e = vec![0f64; bloques * BANDAS * LADOS];
    let banda: Vec<Option<usize>> = (0..BINS)
        .map(|k| {
            let f = k as f64 * HZ;
            (k > 0 && (20.0..=20_000.0).contains(&f)).then(|| {
                (((BANDAS as f64) * (f / 20.0).log2() / 1000f64.log2()).floor() as usize)
                    .min(BANDAS - 1)
            })
        })
        .collect();
    let mut stft = Stft::new();
    let (mut l, mut r) = ([0f64; BINS], [0f64; BINS]);
    for centro in (0..clip.frames).step_by(HOP) {
        stft.potencia(clip, 0, centro, &mut l);
        stft.potencia(clip, 1, centro, &mut r);
        let t = centro / TRAMO;
        for k in 0..BINS {
            let Some(b) = banda[k] else { continue };
            let suma = l[k] + r[k];
            if suma == 0.0 {
                continue;
            }
            let x = (r[k] - l[k]) / suma;
            let lado = (8.0 * (x + 1.0) + 0.5).floor() as usize; // empate al índice mayor
            e[index(t, b, lado.min(LADOS - 1))] += suma;
        }
    }
    let max = e.iter().cloned().fold(0.0, f64::max);
    e.iter()
        .map(|&v| {
            if v == 0.0 || max == 0.0 {
                return 0;
            }
            let db = 10.0 * (v / max).log10();
            if db < -60.0 {
                0
            } else {
                1 + (254.0 * (db + 60.0) / 60.0).round() as u8
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picos_finos() {
        let mut stft = Stft::new();
        for (f, objetivo) in [(220.0, 210.9375), (440.0, 445.3125), (880.0, 890.625)] {
            let pcm: Vec<i16> = (0..48_000)
                .flat_map(|n| {
                    let v = ((2.0 * std::f64::consts::PI * f * n as f64 / 48_000.0).sin() * 8_192.0)
                        as i16;
                    [v, v]
                })
                .collect();
            let clip = Clip {
                pcm: pcm.into(),
                frames: 48_000,
                trimmed: false,
            };
            let mut p = [0f64; BINS];
            stft.potencia(&clip, 0, 24_000, &mut p);
            let k = (1..BINS).max_by(|&a, &b| p[a].total_cmp(&p[b])).unwrap();
            assert!(
                (k as f64 * HZ - objetivo).abs() < 23.44,
                "f={f} pico={}",
                k as f64 * HZ
            );
        }
    }
}
