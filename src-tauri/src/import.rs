use std::fmt;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use serde::Serialize;

use crate::convert::ConvertError;
use crate::wav::{self, Clip};

const MAX_BYTES: u64 = 128 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SourceFormat {
    WavPcm16,
    Mp3,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceInfo {
    pub format: SourceFormat,
    pub rate: u32,
    pub channels: u16,
    pub saturated: u64,
    /// `None` para WAV; en MP3 indica si se conocen los márgenes del codificador.
    pub gapless: Option<bool>,
}

#[derive(Debug)]
pub struct Preview {
    pub clip: Clip,
    pub source: SourceInfo,
}

#[derive(Debug)]
pub enum ImportError {
    /// Archivo: no es un archivo local normal.
    NotLocal,
    /// Archivo: fallo de lectura del sistema.
    Io(std::io::Error),
    /// Límite: más de 128 MiB.
    TooLarge,
    /// Discrepancia entre extensión y contenido.
    Mismatch,
    /// Metadatos: más de 4 MiB antes del audio.
    Metadata,
    /// Formato detectado fuera del contrato.
    Format {
        channels: u16,
        rate: u32,
        bits: u16,
        float: bool,
    },
    /// Contenido no reconocido (ni WAV PCM ni MP3).
    Unknown,
    /// Decodificación: datos incompletos o dañados.
    Decode,
    Convert(ConvertError),
}

fn khz(rate: u32) -> String {
    let s = format!("{}", rate as f64 / 1000.0);
    s.replace('.', ",")
}

impl fmt::Display for ImportError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        const ABRE: &str = "Abre un MP3 o WAV PCM de 16 bits con dos canales a 44,1 o 48 kHz.";
        match self {
            Self::NotLocal => write!(
                f,
                "Este archivo no es un archivo local normal. Cópialo a una carpeta de este equipo y ábrelo de nuevo."
            ),
            Self::Io(_) => write!(
                f,
                "No se pudo leer el archivo. Comprueba que existe y que puedes abrirlo."
            ),
            Self::TooLarge => write!(f, "Este archivo pesa más de 128 MiB. {ABRE}"),
            Self::Mismatch => write!(
                f,
                "El contenido no coincide con la extensión. Comprueba el formato del archivo."
            ),
            Self::Metadata => write!(
                f,
                "El archivo tiene más de 4 MiB de metadatos antes del audio. Expórtalo de nuevo sin carátula ni etiquetas extensas."
            ),
            Self::Format {
                channels,
                rate,
                bits,
                float,
            } => {
                let canales = match channels {
                    1 => "mono".to_string(),
                    2 => "estéreo".to_string(),
                    n => format!("de {n} canales"),
                };
                let tipo = if *float { "de coma flotante" } else { "PCM" };
                write!(
                    f,
                    "Detectamos un WAV {canales} {tipo} de {bits} bits a {} kHz. {ABRE}",
                    khz(*rate)
                )
            }
            Self::Unknown => write!(f, "No reconocemos el formato de este archivo. {ABRE}"),
            Self::Decode => write!(
                f,
                "No se pudo decodificar el fragmento. Prueba con otra copia."
            ),
            Self::Convert(ConvertError::TooShort) => write!(
                f,
                "El audio dura menos de 1 s. Abre un archivo con al menos 1 s de audio."
            ),
            Self::Convert(_) => write!(
                f,
                "No se pudo convertir el fragmento a 48 kHz. Prueba con otra copia."
            ),
        }
    }
}

impl std::error::Error for ImportError {}

impl From<std::io::Error> for ImportError {
    fn from(e: std::io::Error) -> Self {
        if e.kind() == std::io::ErrorKind::UnexpectedEof {
            Self::Decode
        } else {
            Self::Io(e)
        }
    }
}

impl From<ConvertError> for ImportError {
    fn from(e: ConvertError) -> Self {
        Self::Convert(e)
    }
}

/// Rechaza unidades mapeadas y otras raíces no locales tras resolver la ruta.
#[cfg(windows)]
fn check_drive(path: &Path) -> Result<(), ImportError> {
    use std::path::{Component, Prefix};
    use windows_sys::Win32::Storage::FileSystem::GetDriveTypeW;
    const DRIVE_REMOTE: u32 = 4; // 0 y 1: raíz desconocida o inexistente

    let canon = std::fs::canonicalize(path)?;
    let Some(Component::Prefix(p)) = canon.components().next() else {
        return Err(ImportError::NotLocal);
    };
    let (Prefix::Disk(d) | Prefix::VerbatimDisk(d)) = p.kind() else {
        return Err(ImportError::NotLocal); // UNC resuelto, p. ej. una unidad de red
    };
    let root: Vec<u16> = format!("{}:\\", d as char)
        .encode_utf16()
        .chain([0])
        .collect();
    // SAFETY: `root` es una cadena UTF-16 terminada en cero que vive durante la llamada.
    let t = unsafe { GetDriveTypeW(root.as_ptr()) };
    if t <= 1 || t == DRIVE_REMOTE {
        return Err(ImportError::NotLocal);
    }
    Ok(())
}

#[cfg(not(windows))]
fn check_drive(_: &Path) -> Result<(), ImportError> {
    Ok(())
}

/// Validación común: ruta local, archivo regular y límite de 128 MiB.
pub(crate) fn open_local(path: &Path) -> Result<(File, u64), ImportError> {
    let s = path.to_string_lossy();
    if s.starts_with("\\\\") || s.starts_with("//") {
        return Err(ImportError::NotLocal); // UNC, \\?\ y \\.\
    }
    if !std::fs::metadata(path)?.is_file() {
        return Err(ImportError::NotLocal);
    }
    check_drive(path)?;
    let file = File::open(path)?;
    let meta = file.metadata()?;
    if !meta.is_file() {
        return Err(ImportError::NotLocal);
    }
    if meta.len() > MAX_BYTES {
        return Err(ImportError::TooLarge);
    }
    Ok((file, meta.len()))
}

fn detect(h: &[u8]) -> Option<SourceFormat> {
    if h.len() >= 12 && &h[..4] == b"RIFF" && &h[8..12] == b"WAVE" {
        Some(SourceFormat::WavPcm16)
    } else if h.starts_with(b"ID3") || matches!(h, [0xFF, b, ..] if b & 0xE0 == 0xE0) {
        Some(SourceFormat::Mp3)
    } else {
        None
    }
}

/// Lee una fuente local WAV o MP3 y produce la vista previa a 48 kHz.
pub fn read_audio(path: &Path) -> Result<Preview, ImportError> {
    let (mut file, len) = open_local(path)?;
    let mut head = Vec::with_capacity(12);
    file.by_ref().take(12).read_to_end(&mut head)?;
    file.seek(SeekFrom::Start(0))?;
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase());
    let expected = match ext.as_deref() {
        Some("wav") => Some(SourceFormat::WavPcm16),
        Some("mp3") => Some(SourceFormat::Mp3),
        _ => None,
    };
    match (detect(&head), expected) {
        (Some(found), Some(e)) if found != e => Err(ImportError::Mismatch),
        (Some(SourceFormat::WavPcm16), _) => wav::decode(file, len),
        // shortcut: el MP3 se detecta pero aún no se decodifica; B3 sustituye esta rama.
        (Some(SourceFormat::Mp3), _) => Err(ImportError::Decode),
        (None, _) => Err(ImportError::Unknown),
    }
}
