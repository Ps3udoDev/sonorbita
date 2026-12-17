use serde::Serialize;

use crate::import::{ImportError, Preview, SourceInfo};
use crate::player::{AudioError, Player};
use crate::wav::{Clip, WavError};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct AppError {
    pub code: String,
    pub message: String,
}

impl AppError {
    fn new(code: &str, message: &str) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }
}

impl From<WavError> for AppError {
    fn from(e: WavError) -> Self {
        let code = match e {
            WavError::NotLocal => "not_local",
            WavError::TooLarge => "too_large",
            WavError::Malformed => "malformed",
            WavError::Format => "format",
            WavError::TooShort => "too_short",
            WavError::Io(_) => "io",
        };
        // El mensaje de Io puede nombrar la ruta del sistema operativo; se omite el detalle.
        let message = match e {
            WavError::Io(_) => {
                "No se pudo leer el archivo. Comprueba que existe y que puedes abrirlo.".to_string()
            }
            _ => e.to_string(),
        };
        Self {
            code: code.into(),
            message,
        }
    }
}

impl From<AudioError> for AppError {
    fn from(e: AudioError) -> Self {
        let code = if e == AudioError::NoOutput {
            "no_output"
        } else {
            "audio"
        };
        Self {
            code: code.into(),
            message: e.to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    pub id: u32,
    pub name: String,
    pub frames: usize,
    pub trimmed: bool,
    pub available: bool,
    pub source: SourceInfo,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Playing,
    Stopped,
    Ended,
    Error,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub id: u32,
    pub run: u32,
    pub frame: usize,
    pub estimated: bool,
    pub phase: Phase,
    pub underruns: u32,
    pub message: Option<String>,
}

struct Slot {
    info: Info,
    clip: Clip,
    volume: Vec<u8>,
}

#[derive(Default)]
pub struct Session {
    slot: Option<Slot>,
    next_id: u32,
    run: u32,
    preparing: bool,
    player: Option<Player>,
    last: Option<State>,
}

const RETRY: &str = "La salida de audio falló. Comprueba el dispositivo y pulsa Reproducir para intentarlo de nuevo.";

impl Session {
    /// Reserva la apertura. Falla si ya se prepara otra o si hay reproducción en curso.
    pub fn begin_open(&mut self) -> Result<(), AppError> {
        self.refresh();
        if self.preparing || self.player.is_some() {
            return Err(AppError::new(
                "busy",
                "Hay un archivo en preparación o sonando. Detén la reproducción y vuelve a abrir.",
            ));
        }
        self.preparing = true;
        Ok(())
    }

    pub fn cancel_open(&mut self) {
        self.preparing = false;
    }

    pub fn install(
        &mut self,
        name: String,
        preview: Preview,
        volume: Vec<u8>,
        available: bool,
    ) -> Info {
        let Preview { clip, source } = preview;
        self.next_id += 1;
        let info = Info {
            id: self.next_id,
            name,
            frames: clip.frames,
            trimmed: clip.trimmed,
            available,
            source,
        };
        self.player = None;
        self.run = 0;
        self.last = None;
        self.preparing = false;
        self.slot = Some(Slot {
            info: info.clone(),
            clip,
            volume,
        });
        info
    }

    pub fn info(&self) -> Option<Info> {
        self.slot.as_ref().map(|s| s.info.clone())
    }

    fn slot(&self, id: u32) -> Result<&Slot, AppError> {
        self.slot
            .as_ref()
            .filter(|s| s.info.id == id)
            .ok_or_else(|| {
                AppError::new(
                    "unknown_id",
                    "Esa sesión ya no existe. Abre el archivo de nuevo.",
                )
            })
    }

    pub fn volume(&self, id: u32) -> Result<Vec<u8>, AppError> {
        Ok(self.slot(id)?.volume.clone())
    }

    pub fn left(&self, id: u32) -> Result<Vec<u8>, AppError> {
        Ok(crate::analysis::left_le(&self.slot(id)?.clip))
    }

    fn state(
        &self,
        phase: Phase,
        frame: usize,
        estimated: bool,
        underruns: u32,
        message: Option<String>,
    ) -> State {
        let id = self.slot.as_ref().map_or(0, |s| s.info.id);
        State {
            id,
            run: self.run,
            frame,
            estimated,
            phase,
            underruns,
            message,
        }
    }

    /// Consulta el reproductor y lo libera si terminó o falló.
    fn refresh(&mut self) {
        let Some(p) = self.player.as_mut() else {
            return;
        };
        let b = p.snapshot();
        let (phase, message) = if b.failed {
            (Phase::Error, Some(RETRY.to_string()))
        } else if b.ended {
            (Phase::Ended, None)
        } else {
            (Phase::Playing, None)
        };
        if phase != Phase::Playing {
            self.player = None;
            if let Some(s) = self.slot.as_mut() {
                s.info.available = !b.failed;
            }
        }
        self.last = Some(self.state(phase, b.frame, b.estimated, b.underruns, message));
    }

    pub fn play(&mut self, id: u32) -> Result<State, AppError> {
        self.play_with(id, Player::start)
    }

    /// `start` se inyecta para probar el fallo de salida sin dispositivo.
    pub fn play_with(
        &mut self,
        id: u32,
        start: impl FnOnce(&Clip) -> Result<Player, AudioError>,
    ) -> Result<State, AppError> {
        self.slot(id)?;
        if self.preparing {
            return Err(AppError::new(
                "busy",
                "Hay un archivo en preparación. Espera a que termine para reproducir.",
            ));
        }
        self.refresh();
        self.player = None; // un segundo play reinicia desde cero
        let started = start(&self.slot(id)?.clip);
        if let Some(s) = self.slot.as_mut() {
            s.info.available = started.is_ok();
        }
        match started {
            Ok(p) => {
                self.player = Some(p);
                self.run += 1;
                let st = self.state(Phase::Playing, 0, false, 0, None);
                self.last = Some(st.clone());
                Ok(st)
            }
            Err(e) => {
                let err = AppError::from(e);
                self.last = Some(self.state(Phase::Error, 0, false, 0, Some(err.message.clone())));
                Err(err)
            }
        }
    }

    pub fn status(&mut self, id: u32, _run: u32) -> Result<State, AppError> {
        self.slot(id)?;
        self.refresh();
        Ok(self.current())
    }

    fn current(&self) -> State {
        self.last
            .clone()
            .unwrap_or_else(|| self.state(Phase::Stopped, 0, false, 0, None))
    }

    /// Una orden de otra ejecución no actúa: devuelve el estado vigente.
    pub fn stop(&mut self, id: u32, run: u32) -> Result<State, AppError> {
        self.slot(id)?;
        if run != self.run {
            return Ok(self.current());
        }
        if let Some(mut p) = self.player.take() {
            let b = p.stop();
            let (phase, message) = if b.failed {
                (Phase::Error, Some(RETRY.to_string()))
            } else if b.ended {
                (Phase::Ended, None)
            } else {
                (Phase::Stopped, None)
            };
            self.last = Some(self.state(phase, b.frame, b.estimated, b.underruns, message));
        }
        Ok(self.current())
    }
}

impl From<ImportError> for AppError {
    fn from(e: ImportError) -> Self {
        let code = match &e {
            ImportError::NotLocal => "not_local",
            ImportError::Io(_) => "io",
            ImportError::TooLarge => "too_large",
            ImportError::Mismatch => "mismatch",
            ImportError::Metadata => "metadata",
            ImportError::Format { .. } => "format",
            ImportError::Unknown => "unknown_format",
            ImportError::Decode => "decode",
            ImportError::Convert(crate::convert::ConvertError::TooShort) => "too_short",
            ImportError::Convert(_) => "convert",
        };
        // Display nunca incluye la ruta del sistema operativo.
        Self::new(code, &e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn error_de_es_no_expone_la_ruta() {
        let io = std::io::Error::other(r"C:\Users\secreto\a.wav");
        let e = AppError::from(ImportError::Io(io));
        assert_eq!(e.code, "io");
        assert!(!e.message.contains("secreto"));
    }

    #[test]
    fn mono_informa_tasa_y_canales() {
        let e = AppError::from(ImportError::Format {
            channels: 1,
            rate: 44_100,
            bits: 16,
            float: false,
        });
        assert_eq!(e.code, "format");
        assert!(e.message.contains("mono") && e.message.contains("44,1 kHz"));
    }
}
