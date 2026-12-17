use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::sync::Arc;

use crate::convert::{ConvertError, Converter};
use crate::import::{ImportError, Preview, SourceFormat, SourceInfo};

const MIN_FRAMES: u64 = 48_000;
const MAX_FRAMES: u64 = 1_440_000;
const MAX_META: u64 = 4 * 1024 * 1024;
/// Bloque de entrada a 44,1 kHz (30 ms), el que espera el conversor.
const BLOCK: usize = 1_470;

#[derive(Debug)]
pub struct Clip {
    pub pcm: Arc<[i16]>,
    pub frames: usize,
    pub trimmed: bool,
}

fn hound_err(e: hound::Error) -> ImportError {
    match e {
        hound::Error::IoError(e) => e.into(),
        hound::Error::Unsupported => ImportError::Unknown,
        _ => ImportError::Decode,
    }
}

/// Recorre los bloques RIFF con aritmética de 64 bits y devuelve la longitud del bloque `data`.
/// No reserva memoria según la cabecera: exige que todo quepa en el archivo y limita los
/// metadatos previos al audio a 4 MiB.
fn data_len(f: &mut File, file_len: u64) -> Result<u64, ImportError> {
    let mut h = [0u8; 12];
    f.read_exact(&mut h)?;
    if &h[0..4] != b"RIFF" || &h[8..12] != b"WAVE" {
        return Err(ImportError::Decode);
    }
    let riff_end = 8 + u32::from_le_bytes(h[4..8].try_into().unwrap()) as u64;
    if riff_end > file_len {
        return Err(ImportError::Decode);
    }
    let mut pos = 12u64;
    while pos + 8 <= riff_end {
        if pos > MAX_META {
            return Err(ImportError::Metadata);
        }
        let mut c = [0u8; 8];
        f.seek(SeekFrom::Start(pos))?;
        f.read_exact(&mut c)?;
        let size = u32::from_le_bytes(c[4..8].try_into().unwrap()) as u64;
        let body = pos + 8;
        if body + size > riff_end {
            return Err(ImportError::Decode);
        }
        if &c[0..4] == b"data" {
            return Ok(size);
        }
        pos = body + size + (size & 1);
    }
    Err(ImportError::Decode)
}

/// Decodifica un WAV PCM16 estéreo a 44,1 o 48 kHz ya abierto y validado como archivo local.
pub(crate) fn decode(mut file: File, file_len: u64) -> Result<Preview, ImportError> {
    let bytes = data_len(&mut file, file_len)?;
    file.seek(SeekFrom::Start(0))?;

    let mut reader = hound::WavReader::new(BufReader::new(file)).map_err(hound_err)?;
    let sp = reader.spec();
    if (sp.channels, sp.bits_per_sample, sp.sample_format) != (2, 16, hound::SampleFormat::Int)
        || !matches!(sp.sample_rate, 44_100 | 48_000)
    {
        return Err(ImportError::Format {
            channels: sp.channels,
            rate: sp.sample_rate,
            bits: sp.bits_per_sample,
            float: sp.sample_format == hound::SampleFormat::Float,
        });
    }
    if bytes % 4 != 0 {
        return Err(ImportError::Decode);
    }
    let total = bytes / 4;
    let mut samples = reader.samples::<i16>().map(|s| s.map_err(hound_err));
    let (clip, saturated) = if sp.sample_rate == 48_000 {
        // Copia directa: el PCM de fase 0 se conserva bit a bit.
        if total < MIN_FRAMES {
            return Err(ConvertError::TooShort.into());
        }
        let frames = total.min(MAX_FRAMES) as usize;
        let pcm = samples.take(frames * 2).collect::<Result<Vec<_>, _>>()?;
        if pcm.len() != frames * 2 {
            return Err(ImportError::Decode);
        }
        let clip = Clip {
            pcm: pcm.into(),
            frames,
            trimmed: total > MAX_FRAMES,
        };
        (clip, 0)
    } else {
        let mut conv = Converter::new(sp.sample_rate)?;
        let mut block = Vec::with_capacity(BLOCK);
        let mut eof = false;
        // Hasta que el conversor cubra la demora del filtro y sepa si hay recorte, o hasta el final.
        while !eof && !conv.ready() {
            block.clear();
            while block.len() < BLOCK {
                let Some(l) = samples.next() else {
                    eof = true;
                    break;
                };
                let r = samples.next().ok_or(ImportError::Decode)?;
                block.push([l? as f32 / 32_768.0, r? as f32 / 32_768.0]);
            }
            conv.push(&block)?; // incluye la última fracción del archivo
        }
        conv.finish(eof)?
    };
    Ok(Preview {
        clip,
        source: SourceInfo {
            format: SourceFormat::WavPcm16,
            rate: sp.sample_rate,
            channels: sp.channels,
            saturated,
            gapless: None,
        },
    })
}
