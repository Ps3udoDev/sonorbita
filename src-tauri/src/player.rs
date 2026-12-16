//! Salida nativa por CPAL. La función de audio solo copia muestras y publica el anclaje en atómicos.

use std::fmt;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering::*, fence};
use std::time::Instant;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{
    Device, ErrorKind, OutputCallbackInfo, SampleFormat, SizedSample, Stream, StreamConfig,
};

use crate::clock::{Clock, RATE};
use crate::wav::Clip;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Playback {
    pub frame: usize,
    pub estimated: bool,
    pub ended: bool,
    pub failed: bool,
    pub underruns: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AudioError {
    NoOutput,
    Unsupported,
    Device,
}

impl fmt::Display for AudioError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            AudioError::NoOutput => "No hay salida de audio. Conecta o activa un dispositivo de salida y vuelve a intentarlo.",
            AudioError::Unsupported => "La salida predeterminada no admite estéreo a 48 000 Hz en f32 ni i16. Configúrala a 48 000 Hz y vuelve a intentarlo.",
            AudioError::Device => "No se pudo abrir la salida de audio. Revisa el dispositivo y vuelve a intentarlo.",
        })
    }
}

impl std::error::Error for AudioError {}

/// Copia tramas intercaladas desde `first` y rellena con ceros. Devuelve las tramas reales copiadas.
pub fn fill_i16(pcm: &[i16], first: usize, dst: &mut [i16]) -> usize {
    let src = pcm.get(first * 2..).unwrap_or(&[]);
    let n = src.len().min(dst.len()) / 2 * 2;
    dst[..n].copy_from_slice(&src[..n]);
    dst[n..].fill(0);
    n / 2
}

/// Como `fill_i16`, convirtiendo a f32 con división por 32 768.
pub fn fill_f32(pcm: &[i16], first: usize, dst: &mut [f32]) -> usize {
    let src = pcm.get(first * 2..).unwrap_or(&[]);
    let n = src.len().min(dst.len()) / 2 * 2;
    for (d, &s) in dst.iter_mut().zip(&src[..n]) {
        *d = s as f32 / 32_768.0;
    }
    dst[n..].fill(0.0);
    n / 2
}

/// Estado compartido con la función de audio. `seq` es un seqlock: impar mientras se escribe.
#[derive(Default)]
struct Shared {
    seq: AtomicU64,
    first: AtomicUsize,
    count: AtomicUsize,
    at: AtomicU64,
    estimated: AtomicBool,
    failed: AtomicBool,
    underruns: AtomicU32,
}

impl Shared {
    fn publish(&self, (first, count, at): (usize, usize, u64), estimated: bool) {
        let s = self.seq.load(Relaxed);
        self.seq.store(s + 1, Relaxed);
        fence(Release);
        self.first.store(first, Relaxed);
        self.count.store(count, Relaxed);
        self.at.store(at, Relaxed);
        self.estimated.store(estimated, Relaxed);
        self.seq.store(s + 2, Release);
    }

    /// Lectura coherente fuera del hilo de audio: `(generación, anclaje, estimado)`.
    fn read(&self) -> (u64, (usize, usize, u64), bool) {
        loop {
            let s1 = self.seq.load(Acquire);
            if s1 % 2 == 1 {
                std::hint::spin_loop();
                continue;
            }
            let v = (
                self.first.load(Relaxed),
                self.count.load(Relaxed),
                self.at.load(Relaxed),
            );
            let e = self.estimated.load(Relaxed);
            fence(Acquire);
            if self.seq.load(Relaxed) == s1 {
                return (s1, v, e);
            }
        }
    }
}

fn pick() -> Result<(Device, SampleFormat), AudioError> {
    let dev = cpal::default_host()
        .default_output_device()
        .ok_or(AudioError::NoOutput)?;
    let formats: Vec<SampleFormat> = dev
        .supported_output_configs()
        .map_err(|_| AudioError::Device)?
        .filter(|r| {
            r.channels() == 2
                && r.min_sample_rate() <= RATE as u32
                && RATE as u32 <= r.max_sample_rate()
        })
        .map(|r| r.sample_format())
        .collect();
    [SampleFormat::F32, SampleFormat::I16]
        .into_iter()
        .find(|f| formats.contains(f))
        .map(|f| (dev, f))
        .ok_or(AudioError::Unsupported)
}

/// Hay salida predeterminada estéreo a 48 kHz en f32 o i16. No abre ningún stream.
pub fn available() -> bool {
    pick().is_ok()
}

pub struct Player {
    stream: Option<Stream>,
    shared: Arc<Shared>,
    clock: Clock,
    origin: Instant,
    frames: usize,
    seen: u64,
    last: Playback,
}

// `cpal::Stream` es Send en 0.18 (WASAPI incluido), así que Player puede vivir tras un Mutex de Tauri.
const _: () = {
    const fn send<T: Send>() {}
    send::<Player>()
};

fn build<T: SizedSample + Default + Send + 'static>(
    dev: &Device,
    pcm: Arc<[i16]>,
    frames: usize,
    shared: Arc<Shared>,
    origin: Instant,
    fill: fn(&[i16], usize, &mut [T]) -> usize,
) -> Result<Stream, cpal::Error> {
    let config = StreamConfig {
        channels: 2,
        sample_rate: RATE as u32,
        buffer_size: cpal::BufferSize::Default,
    };
    let mut clock = Clock::new(frames);
    let mut next = 0usize;
    let errors = shared.clone();
    dev.build_output_stream(
        config,
        move |data: &mut [T], info: &OutputCallbackInfo| {
            let cb_us = origin.elapsed().as_micros() as u64;
            let ts = info.timestamp();
            // Una predicción anterior a la llamada llega como None: el reloj la trata igual (modo estimado).
            let predicted = ts
                .playback
                .checked_duration_since(ts.callback)
                .map(|d| cb_us + d.as_micros() as u64);
            let copied = fill(&pcm, next, data);
            // Tras agotar el PCM no se ancla: el último anclaje válido queda congelado.
            if copied > 0 {
                clock.anchor(next, copied, cb_us, predicted);
                next += copied;
                if let Some(a) = clock.last_anchor() {
                    shared.publish(a, clock.estimated());
                }
            }
        },
        move |e: cpal::Error| {
            if e.kind() == ErrorKind::Xrun {
                errors.underruns.fetch_add(1, Relaxed);
            } else {
                errors.failed.store(true, Relaxed);
            }
        },
        None,
    )
}

impl Player {
    pub fn start(clip: &Clip) -> Result<Player, AudioError> {
        let (dev, format) = pick()?;
        let shared = Arc::new(Shared::default());
        let origin = Instant::now();
        let (pcm, frames) = (clip.pcm.clone(), clip.frames);
        let stream = match format {
            SampleFormat::F32 => build(&dev, pcm, frames, shared.clone(), origin, fill_f32),
            _ => build(&dev, pcm, frames, shared.clone(), origin, fill_i16),
        }
        .map_err(|_| AudioError::Device)?;
        stream.play().map_err(|_| AudioError::Device)?;
        Ok(Player {
            stream: Some(stream),
            shared,
            clock: Clock::new(frames),
            origin,
            frames,
            seen: 0,
            last: Playback::default(),
        })
    }

    /// Posición presentada y estado. Destruye el stream al presentarse el final o al fallar.
    pub fn snapshot(&mut self) -> Playback {
        if self.stream.is_none() {
            return self.last;
        }
        let (generation, (first, count, at), estimated) = self.shared.read();
        if generation != self.seen {
            self.seen = generation;
            // El anclaje ya viene resuelto por el reloj del hilo de audio; aquí la demora es cero.
            self.clock.anchor(first, count, at, Some(at));
        }
        let frame = self
            .clock
            .position(self.origin.elapsed().as_micros() as u64);
        self.last = Playback {
            frame,
            estimated: estimated || self.clock.estimated(),
            ended: frame >= self.frames,
            failed: self.shared.failed.load(Relaxed),
            underruns: self.shared.underruns.load(Relaxed),
        };
        if self.last.ended || self.last.failed {
            self.stream = None;
        }
        self.last
    }

    /// Detiene conservando la posición estimada al pedir la detención. Idempotente.
    pub fn stop(&mut self) -> Playback {
        let p = self.snapshot();
        self.stream = None;
        p
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cola_y_conversion() {
        let mut out = [1i16; 4];
        assert_eq!(fill_i16(&[100, -100], 0, &mut out), 1);
        assert_eq!(out, [100, -100, 0, 0]);
        let mut f = [1.0f32; 4];
        assert_eq!(fill_f32(&[-32768, 16384], 0, &mut f), 1);
        assert_eq!(f, [-1.0, 0.5, 0.0, 0.0]);
    }

    /// Necesita salida de audio; reproduce 0,25 s de silencio. `cargo test --lib -- --ignored silencio`.
    #[test]
    #[ignore]
    fn silencio_en_dispositivo() {
        let clip = Clip {
            pcm: vec![0i16; 24_000].into(),
            frames: 12_000,
            trimmed: false,
        };
        let mut p = Player::start(&clip).expect("salida");
        std::thread::sleep(std::time::Duration::from_millis(800));
        let s = p.snapshot();
        assert!(s.ended && !s.failed, "{s:?}");
        assert_eq!(s.frame, 12_000);
        assert_eq!(p.stop(), s);
    }
}
