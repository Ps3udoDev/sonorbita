use crate::wav::Clip;
use rubato::{FftFixedInOut, Resampler};

#[derive(Debug)]
pub enum ConvertError {
    Rate,
    TooShort,
    InvalidSample,
    Budget,
    Filter,
}

const OUT_RATE: u64 = 48_000;
const MAX_FRAMES: usize = 1_440_000;

pub struct Converter {
    rate: u64,
    /// `None` a 48 kHz: sin filtro, conversión bit a bit.
    filter: Option<FftFixedInOut<f32>>,
    chunk: [Vec<f32>; 2],
    out: Vec<Vec<f32>>,
    /// Tramas de demora aún por descartar (una sola vez).
    skip: usize,
    pcm: Vec<i16>,
    /// Tramas útiles recibidas; el relleno del filtro nunca cuenta.
    useful: u64,
    saturated: u64,
}

impl Converter {
    pub fn new(rate: u32) -> Result<Self, ConvertError> {
        let filter = match rate {
            48_000 => None,
            44_100 => Some(
                FftFixedInOut::new(44_100, 48_000, 1470, 2).map_err(|_| ConvertError::Filter)?,
            ),
            _ => return Err(ConvertError::Rate),
        };
        let (n_in, skip, out) = filter.as_ref().map_or((0, 0, vec![]), |f| {
            (
                f.input_frames_next(),
                f.output_delay(),
                f.output_buffer_allocate(true),
            )
        });
        Ok(Self {
            rate: rate.into(),
            filter,
            chunk: [Vec::with_capacity(n_in), Vec::with_capacity(n_in)],
            out,
            skip,
            pcm: Vec::with_capacity(MAX_FRAMES * 2),
            useful: 0,
            saturated: 0,
        })
    }

    fn full(&self) -> bool {
        self.pcm.len() >= MAX_FRAMES * 2
    }

    fn emit(&mut self, l: f32, r: f32) {
        if self.full() {
            return;
        }
        for x in [l, r] {
            let q = (x * 32_768.0).round();
            if !(-32_768.0..=32_767.0).contains(&q) {
                self.saturated += 1;
            }
            self.pcm.push(q.clamp(-32_768.0, 32_767.0) as i16);
        }
    }

    /// Procesa el bloque pendiente, completándolo antes con ceros si es parcial.
    fn run_chunk(&mut self) -> Result<(), ConvertError> {
        let Some(f) = self.filter.as_mut() else {
            return Ok(());
        };
        let n = f.input_frames_next();
        for ch in &mut self.chunk {
            ch.resize(n, 0.0);
        }
        let (_, produced) = f
            .process_into_buffer(&self.chunk, &mut self.out, None)
            .map_err(|_| ConvertError::Filter)?;
        for ch in &mut self.chunk {
            ch.clear();
        }
        let from = self.skip.min(produced);
        self.skip -= from;
        for i in from..produced {
            self.emit(self.out[0][i], self.out[1][i]);
        }
        Ok(())
    }

    pub fn push(&mut self, stereo: &[[f32; 2]]) -> Result<(), ConvertError> {
        if stereo.iter().flatten().any(|x| !x.is_finite()) {
            return Err(ConvertError::InvalidSample);
        }
        self.useful += stereo.len() as u64;
        let Some(n) = self.filter.as_ref().map(|f| f.input_frames_next()) else {
            for &[l, r] in stereo {
                self.emit(l, r);
            }
            return Ok(());
        };
        for &[l, r] in stereo {
            if self.full() {
                break; // lo que llega tras 1 440 000 tramas de salida solo se cuenta
            }
            self.chunk[0].push(l);
            self.chunk[1].push(r);
            if self.chunk[0].len() == n {
                self.run_chunk()?;
            }
        }
        Ok(())
    }

    pub fn ready(&self) -> bool {
        self.useful > 30 * self.rate && self.full()
    }

    pub fn finish(mut self, eof: bool) -> Result<(Clip, u64), ConvertError> {
        if !eof && !self.ready() {
            return Err(ConvertError::Budget);
        }
        if self.useful < self.rate {
            return Err(ConvertError::TooShort);
        }
        let target = (self.useful * OUT_RATE + self.rate / 2) / self.rate;
        let target = target.min(MAX_FRAMES as u64) as usize;
        if self.filter.is_some() {
            if !self.chunk[0].is_empty() {
                self.run_chunk()?;
            }
            while self.pcm.len() < target * 2 {
                self.run_chunk()?; // drenaje con bloques de ceros
            }
        }
        self.pcm.truncate(target * 2);
        let clip = Clip {
            pcm: self.pcm.into(),
            frames: target,
            trimmed: self.useful > 30 * self.rate,
        };
        Ok((clip, self.saturated))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn feed(c: &mut Converter, n: usize) {
        let zeros = [[0.0f32; 2]; 1024];
        let mut left = n;
        while left > 0 {
            let k = left.min(1024);
            c.push(&zeros[..k]).unwrap();
            left -= k;
        }
    }

    #[test]
    fn frontera_de_recorte() {
        for rate in [44_100u32, 48_000] {
            for extra in [0usize, 1] {
                let mut c = Converter::new(rate).unwrap();
                feed(&mut c, rate as usize * 30 + extra);
                let (clip, _) = c.finish(true).unwrap();
                assert_eq!((clip.frames, clip.trimmed), (1_440_000, extra == 1));
            }
        }
    }

    #[test]
    fn impulso_sin_desplazamiento() {
        let mut c = Converter::new(44_100).unwrap();
        feed(&mut c, 22_050);
        c.push(&[[0.5, 0.0]]).unwrap();
        feed(&mut c, 22_049);
        let (clip, _) = c.finish(true).unwrap();
        let peak = clip
            .pcm
            .as_chunks::<2>()
            .0
            .iter()
            .enumerate()
            .max_by_key(|(_, f)| f[0].unsigned_abs())
            .unwrap()
            .0;
        assert!(peak.abs_diff(24_000) <= 1);
        assert!(clip.pcm.iter().skip(1).step_by(2).all(|&x| x == 0));
    }

    #[test]
    fn rechaza_y_satura() {
        let mut c = Converter::new(48_000).unwrap();
        assert!(matches!(
            c.push(&[[f32::NAN, 0.0]]),
            Err(ConvertError::InvalidSample)
        ));
        let mut c = Converter::new(48_000).unwrap();
        c.push(&[[1.0, -1.0]]).unwrap();
        feed(&mut c, 47_999);
        let (clip, saturadas) = c.finish(true).unwrap();
        assert_eq!(&clip.pcm[..2], &[32767, -32768]);
        assert_eq!(saturadas, 1);
    }

    #[test]
    fn limites_de_finalizacion() {
        assert!(matches!(Converter::new(22_050), Err(ConvertError::Rate)));
        let mut c = Converter::new(44_100).unwrap();
        feed(&mut c, 44_099);
        assert!(matches!(c.finish(true), Err(ConvertError::TooShort)));
        let mut c = Converter::new(44_100).unwrap();
        feed(&mut c, 44_100);
        assert!(!c.ready());
        assert!(matches!(c.finish(false), Err(ConvertError::Budget)));
        let mut c = Converter::new(44_100).unwrap();
        feed(&mut c, 44_100 * 30 + 1_470); // un bloque más cubre la demora
        assert!(c.ready());
        let (clip, _) = c.finish(false).unwrap();
        assert_eq!((clip.frames, clip.trimmed), (1_440_000, true));
    }
}
