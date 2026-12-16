use std::fmt;
use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::Arc;

const MAX_BYTES: u64 = 128 * 1024 * 1024;
const MIN_FRAMES: u64 = 48_000;
const MAX_FRAMES: u64 = 1_440_000;

#[derive(Debug)]
pub struct Clip {
    pub pcm: Arc<[i16]>,
    pub frames: usize,
    pub trimmed: bool,
}

#[derive(Debug)]
pub enum WavError {
    NotLocal,
    TooLarge,
    Malformed,
    Format,
    TooShort,
    Io(std::io::Error),
}

impl fmt::Display for WavError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotLocal => write!(
                f,
                "Este archivo no es un archivo local normal. Copia el WAV a una carpeta de este equipo y ábrelo de nuevo."
            ),
            Self::TooLarge => write!(
                f,
                "Este archivo pesa más de 128 MiB. Abre un WAV estéreo de 16 bits a 48 kHz de hasta 128 MiB."
            ),
            Self::Malformed => write!(
                f,
                "Este archivo WAV está incompleto o dañado. Expórtalo de nuevo como WAV estéreo de 16 bits a 48 kHz."
            ),
            Self::Format => write!(
                f,
                "Este archivo no es un WAV PCM estéreo de 16 bits a 48 kHz (por ejemplo, es mono, de 44,1 kHz o de coma flotante). Expórtalo con ese formato."
            ),
            Self::TooShort => write!(
                f,
                "Este archivo dura menos de 1 s. Abre un WAV estéreo de 16 bits a 48 kHz de al menos 1 s."
            ),
            Self::Io(e) => write!(
                f,
                "No se pudo leer el archivo ({e}). Comprueba que existe y que puedes abrirlo."
            ),
        }
    }
}

impl std::error::Error for WavError {}

impl From<std::io::Error> for WavError {
    fn from(e: std::io::Error) -> Self {
        if e.kind() == std::io::ErrorKind::UnexpectedEof {
            Self::Malformed
        } else {
            Self::Io(e)
        }
    }
}

/// Recorre los bloques RIFF con aritmética de 64 bits y devuelve la longitud del bloque `data`.
/// No reserva memoria según la cabecera: exige que todo quepa en el archivo.
fn data_len(f: &mut File, file_len: u64) -> Result<u64, WavError> {
    let mut h = [0u8; 12];
    f.read_exact(&mut h)?;
    if &h[0..4] != b"RIFF" || &h[8..12] != b"WAVE" {
        return Err(WavError::Malformed);
    }
    let riff_end = 8 + u32::from_le_bytes(h[4..8].try_into().unwrap()) as u64;
    if riff_end > file_len {
        return Err(WavError::Malformed);
    }
    let mut pos = 12u64;
    while pos + 8 <= riff_end {
        let mut c = [0u8; 8];
        f.seek(SeekFrom::Start(pos))?;
        f.read_exact(&mut c)?;
        let size = u32::from_le_bytes(c[4..8].try_into().unwrap()) as u64;
        let body = pos + 8;
        if body + size > riff_end {
            return Err(WavError::Malformed);
        }
        if &c[0..4] == b"data" {
            return Ok(size);
        }
        pos = body + size + (size & 1);
    }
    Err(WavError::Malformed)
}

pub fn read_preview(path: &Path) -> Result<Clip, WavError> {
    // shortcut: mapped network drives (Z:) are not detected with std only; use GetDriveTypeW if remote files become a risk
    let s = path.to_string_lossy();
    if s.starts_with("\\\\") || s.starts_with("//") {
        return Err(WavError::NotLocal); // UNC, \\?\ y \\.\
    }
    if !std::fs::metadata(path)?.is_file() {
        return Err(WavError::NotLocal);
    }
    let mut file = File::open(path)?;
    let meta = file.metadata()?;
    if !meta.is_file() {
        return Err(WavError::NotLocal);
    }
    let file_len = meta.len();
    if file_len > MAX_BYTES {
        return Err(WavError::TooLarge);
    }
    let bytes = data_len(&mut file, file_len)?;
    file.seek(SeekFrom::Start(0))?;

    let mut reader = hound::WavReader::new(BufReader::new(file)).map_err(|e| match e {
        hound::Error::IoError(e) => e.into(),
        _ => WavError::Format,
    })?;
    let sp = reader.spec();
    if (
        sp.channels,
        sp.sample_rate,
        sp.bits_per_sample,
        sp.sample_format,
    ) != (2, 48_000, 16, hound::SampleFormat::Int)
    {
        return Err(WavError::Format);
    }
    if bytes % 4 != 0 {
        return Err(WavError::Malformed);
    }
    let total = bytes / 4;
    if total < MIN_FRAMES {
        return Err(WavError::TooShort);
    }
    let frames = total.min(MAX_FRAMES) as usize;
    let mut pcm = Vec::with_capacity(frames * 2);
    for smp in reader.samples::<i16>().take(frames * 2) {
        pcm.push(smp.map_err(|e| match e {
            hound::Error::IoError(e) => WavError::from(e),
            _ => WavError::Malformed,
        })?);
    }
    if pcm.len() != frames * 2 {
        return Err(WavError::Malformed);
    }
    Ok(Clip {
        pcm: pcm.into(),
        frames,
        trimmed: total > MAX_FRAMES,
    })
}
