use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::panic::{AssertUnwindSafe, catch_unwind};

use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::Decoder;
use symphonia::core::errors::Error as SymError;
use symphonia::core::formats::{FormatOptions, FormatReader};
use symphonia::core::io::{MediaSource, MediaSourceStream};
use symphonia::default::codecs::MpaDecoder;
use symphonia::default::formats::MpaReader;

use crate::convert::Converter;
use crate::import::{ImportError, Preview, SourceFormat, SourceInfo};

const MAX_META: u64 = 4 * 1024 * 1024;
/// Tramas por cuadro MPEG-1 Layer III, antes de cualquier recorte.
const FRAME: usize = 1_152;
const KBPS: [u32; 15] = [
    0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320,
];

/// Cabecera MPEG-1 Layer III de dos canales a 44,1 o 48 kHz: (tasa, bytes del cuadro).
pub(crate) fn header(h: [u8; 4]) -> Option<(u32, usize)> {
    if h[0] != 0xFF || h[1] & 0xFE != 0xFA || h[3] >> 6 == 0b11 {
        return None; // otra versión o capa, o mono
    }
    let kbps = *KBPS.get(usize::from(h[2] >> 4)).filter(|&&k| k != 0)?;
    let rate = match (h[2] >> 2) & 3 {
        0 => 44_100,
        1 => 48_000,
        _ => return None,
    };
    Some((
        rate,
        (144_000 * kbps / rate) as usize + usize::from((h[2] >> 1) & 1),
    ))
}

/// Salida del decodificador antes de recortes: como máximo 31 s.
#[derive(Default)]
pub(crate) struct Budget(u64);

impl Budget {
    pub(crate) fn consume(
        &mut self,
        raw_frames: usize,
        rate: u32,
        channels: u16,
    ) -> Result<(), ImportError> {
        self.0 += raw_frames as u64 * u64::from(channels);
        if self.0 > 31 * u64::from(rate) * u64::from(channels) {
            return Err(ImportError::Decode);
        }
        Ok(())
    }
}

/// Salta las etiquetas ID3v2 iniciales (tamaño declarado con relleno y pie) sin leerlas.
fn audio_start(file: &mut File, len: u64) -> Result<u64, ImportError> {
    let mut pos = 0u64;
    loop {
        let mut h = [0u8; 10];
        file.seek(SeekFrom::Start(pos))?;
        file.read_exact(&mut h)?;
        if &h[..3] != b"ID3" {
            return Ok(pos);
        }
        if h[6..].iter().any(|b| b & 0x80 != 0) {
            return Err(ImportError::Decode);
        }
        let size = h[6..].iter().fold(0u64, |a, &b| (a << 7) | u64::from(b));
        pos += 10 + size + if h[5] & 0x10 != 0 { 10 } else { 0 };
        if pos > len {
            return Err(ImportError::Decode);
        }
        if pos > MAX_META {
            return Err(ImportError::Metadata);
        }
    }
}

/// Presenta el archivo a partir del primer cuadro MPEG, que el lector ve como byte 0.
struct Acotada {
    file: File,
    start: u64,
    len: u64,
}

impl Read for Acotada {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        self.file.read(buf)
    }
}

impl Seek for Acotada {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        let abs = match to {
            SeekFrom::Start(n) => self.start.checked_add(n),
            SeekFrom::End(d) => (self.start + self.len).checked_add_signed(d),
            SeekFrom::Current(d) => self.file.stream_position()?.checked_add_signed(d),
        }
        .filter(|&p| p >= self.start)
        .ok_or(io::ErrorKind::InvalidInput)?;
        Ok(self.file.seek(SeekFrom::Start(abs))? - self.start)
    }
}

impl MediaSource for Acotada {
    fn is_seekable(&self) -> bool {
        true
    }

    fn byte_len(&self) -> Option<u64> {
        Some(self.len)
    }
}

/// Decodifica un MP3 estéreo ya abierto y validado como archivo local.
pub fn decode(mut file: File) -> Result<Preview, ImportError> {
    let len = file.metadata()?.len();
    let start = audio_start(&mut file, len)?;
    let mut h = [0u8; 4];
    file.seek(SeekFrom::Start(start))?;
    file.read_exact(&mut h)?;
    let (rate, first_len) = header(h).ok_or(ImportError::Unknown)?;
    let mut first = vec![0u8; first_len];
    file.seek(SeekFrom::Start(start))?;
    file.read_exact(&mut first)?;
    file.seek(SeekFrom::Start(start))?;
    let mut tail = file.try_clone()?;

    let source = Acotada {
        file,
        start,
        len: len - start,
    };
    let mss = MediaSourceStream::new(Box::new(source), Default::default());
    let opts = FormatOptions {
        enable_gapless: true,
        ..Default::default()
    };
    // symphonia 0.5.5 calcula num_frames·1152 − retardo − relleno sin comprobar. Con un Xing
    // incoherente eso entra en pánico en depuración y da la vuelta en release (overflow-checks
    // desactivado), dejando un n_frames imposible para un recuento u32. Release desenrolla la
    // pila (sin panic = "abort"): catch_unwind lo convierte en error aquí y, en el bucle de
    // paquetes, el JoinError de spawn_blocking en open_audio libera la apertura.
    let mut reader = catch_unwind(AssertUnwindSafe(|| MpaReader::try_new(mss, &opts)))
        .map_err(|_| ImportError::Decode)?
        .map_err(|_| ImportError::Decode)?;
    let params = reader.tracks()[0].codec_params.clone();
    if params
        .n_frames
        .is_some_and(|n| n > u64::from(u32::MAX) * FRAME as u64)
    {
        return Err(ImportError::Decode);
    }
    // Solo una etiqueta LAME/Lavc reconocida declara retardo (> 0) y relleno fiables.
    let gapless = params.delay.is_some_and(|d| d > 0);
    let mut decoder =
        MpaDecoder::try_new(&params, &Default::default()).map_err(|_| ImportError::Decode)?;

    let mut conv = Converter::new(rate)?;
    let mut budget = Budget::default();
    let mut samples: Option<SampleBuffer<f32>> = None;
    let mut end = start; // byte tras el último paquete leído
    let mut primero = true;
    let eof = loop {
        if conv.ready() {
            break false;
        }
        let mut packet = match reader.next_packet() {
            Ok(p) => p,
            Err(SymError::IoError(e)) if e.kind() == io::ErrorKind::UnexpectedEof => break true,
            Err(_) => return Err(ImportError::Decode),
        };
        if primero && *packet.data != *first {
            end += first_len as u64; // el lector consumió el cuadro Xing/Info
        }
        primero = false;
        end += packet.data.len() as u64;
        let ph = packet.data.first_chunk::<4>().ok_or(ImportError::Decode)?;
        if header(*ph) != Some((rate, packet.data.len())) {
            return Err(ImportError::Decode); // cambio de tasa, canales, capa o longitud
        }
        budget.consume(FRAME, rate, 2)?;
        if !gapless {
            // Sin márgenes declarados no se recorta nada, tampoco según la duración estimada.
            packet.trim_start = 0;
            packet.trim_end = 0;
        }
        let decoded = decoder.decode(&packet).map_err(|_| ImportError::Decode)?;
        let buf = samples.get_or_insert_with(|| SampleBuffer::new(FRAME as u64, *decoded.spec()));
        buf.copy_interleaved_ref(decoded);
        conv.push(buf.samples().as_chunks::<2>().0)?;
    };
    // shortcut: asume cuadros contiguos (symphonia salta basura y resincroniza; una cola truncada
    // a 1–3 bytes puede aceptarse); cambiar a un escaneo de sincronía si aparece un MP3 real así.
    if eof && len.saturating_sub(end) >= 4 {
        // Un cuadro compatible que no cabe en lo que queda es un paquete truncado.
        let mut h = [0u8; 4];
        tail.seek(SeekFrom::Start(end))?;
        tail.read_exact(&mut h)?;
        if header(h).is_some_and(|(r, n)| r == rate && n as u64 > len - end) {
            return Err(ImportError::Decode);
        }
    }
    let (clip, saturated) = conv.finish(eof)?;
    Ok(Preview {
        clip,
        source: SourceInfo {
            format: SourceFormat::Mp3,
            rate,
            channels: 2,
            saturated,
            gapless: Some(gapless),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::convert::ConvertError;
    use std::ops::Range;
    use std::path::Path;

    /// Requiere `scripts/generar-pruebas-mp3.ps1`; sin datos generados la prueba falla.
    fn fixture(nombre: &str) -> Vec<u8> {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/fase-0-5");
        std::fs::read(dir.join(nombre)).unwrap()
    }

    fn decodificar(b: &[u8]) -> Result<Preview, ImportError> {
        use std::sync::atomic::{AtomicUsize, Ordering};
        static N: AtomicUsize = AtomicUsize::new(0);
        let n = N.fetch_add(1, Ordering::Relaxed);
        let ruta =
            std::env::temp_dir().join(format!("sonorbita-mp3-{}-{n}.mp3", std::process::id()));
        std::fs::write(&ruta, b).unwrap();
        let r = decode(File::open(&ruta).unwrap());
        let _ = std::fs::remove_file(&ruta);
        r
    }

    /// Cuadros contiguos tras la etiqueta ID3 inicial.
    fn cuadros(b: &[u8]) -> Vec<Range<usize>> {
        let mut pos = 0;
        if b.starts_with(b"ID3") {
            pos = 10 + b[6..10].iter().fold(0, |a, &x| (a << 7) | x as usize);
        }
        let mut v = vec![];
        while let Some((_, n)) = b
            .get(pos..pos + 4)
            .and_then(|h| header(h.try_into().unwrap()))
        {
            if pos + n > b.len() {
                break;
            }
            v.push(pos..pos + n);
            pos += n;
        }
        v
    }

    fn id3(size: usize) -> Vec<u8> {
        let mut v = b"ID3\x04\x00\x00".to_vec();
        v.extend((0..4).rev().map(|i| ((size >> (7 * i)) & 0x7F) as u8));
        v
    }

    #[test]
    fn presupuesto() {
        let mut budget = Budget::default();
        assert!(budget.consume(31 * 48_000, 48_000, 2).is_ok());
        assert!(budget.consume(1, 48_000, 2).is_err());
    }

    #[test]
    fn cabeceras() {
        assert_eq!(header([0xFF, 0xFB, 0xB0, 0x64]), Some((44_100, 626)));
        assert_eq!(header([0xFF, 0xFB, 0xB2, 0x64]), Some((44_100, 627)));
        assert_eq!(header([0xFF, 0xFA, 0xB4, 0x04]), Some((48_000, 576)));
        assert_eq!(header([0xFF, 0xFB, 0xB0, 0xC4]), None); // mono
        assert_eq!(header([0xFF, 0xFB, 0xB8, 0x64]), None); // 32 kHz
        assert_eq!(header([0xFF, 0xF3, 0xB0, 0x64]), None); // MPEG-2
        assert_eq!(header([0xFF, 0xFD, 0xB0, 0x64]), None); // Layer II
        assert_eq!(header([0xFF, 0xF1, 0x50, 0x80]), None); // AAC ADTS
        assert_eq!(header([0xFF, 0xFB, 0x00, 0x64]), None); // tasa libre
    }

    #[test]
    fn limites_mp3() {
        let corto = fixture("corto-44100-cbr-xing.mp3");
        let c = cuadros(&corto);
        assert_eq!(c.last().unwrap().end, corto.len());
        let audio = &corto[c[0].start..];
        let es_decode = |r: Result<Preview, ImportError>| matches!(r, Err(ImportError::Decode));

        // Etiquetas: 4 MiB con relleno se saltan sin leerlas; un byte más no.
        let mut b = id3(4 * 1024 * 1024 - 10);
        b.resize(4 * 1024 * 1024, 0);
        b.extend(audio);
        assert_eq!(decodificar(&b).unwrap().clip.frames, 120_000);
        let mut b = id3(4 * 1024 * 1024 - 9);
        b.resize(4 * 1024 * 1024 + 1, 0);
        b.extend(audio);
        assert!(matches!(decodificar(&b), Err(ImportError::Metadata)));
        let mut b = id3(corto.len());
        b.extend(audio);
        assert!(es_decode(decodificar(&b)));

        // Fin entre paquetes frente a paquete truncado de longitud conocida.
        let ultimo = c.last().unwrap().clone();
        assert!(decodificar(&corto[..ultimo.start]).is_ok());
        assert!(es_decode(decodificar(&corto[..ultimo.end - 100])));

        // Cambio de tasa o de canales a mitad del flujo.
        let otro = fixture("patron-48000-cbr-raw.mp3");
        let o = cuadros(&otro);
        let mut b = corto[..c[20].start].to_vec();
        b.extend(&otro[o[100].clone()]);
        b.extend(&corto[c[20].start..]);
        assert!(es_decode(decodificar(&b)));
        let mut b = corto.clone();
        b[c[20].start + 3] |= 0xC0;
        assert!(es_decode(decodificar(&b)));

        // Avance bloqueado: el Xing declara 4 cuadros y todo lo demás se recorta. Sin presupuesto
        // se leería hasta el final; con él, 60 s de cuadros fallan en 31 s.
        let raw = fixture("patron-44100-cbr-raw.mp3");
        let r = cuadros(&raw);
        let mut b = corto[c[0].clone()].to_vec();
        assert_eq!(&b[36..40], b"Info");
        assert_eq!(b[43] & 1, 1);
        b[44..48].copy_from_slice(&4u32.to_be_bytes());
        b.extend(&raw[r[0].start..]);
        assert!(matches!(
            decodificar(&b),
            Err(ImportError::Convert(ConvertError::TooShort))
        ));
        b.extend(&raw[r[0].start..]);
        assert!(es_decode(decodificar(&b)));
        // Xing con menos tramas que retardo + relleno: error, no pánico.
        let mut b = corto.clone();
        b[c[0].start + 44..c[0].start + 48].copy_from_slice(&0u32.to_be_bytes());
        assert!(es_decode(decodificar(&b)));
    }

    /// Sin márgenes declarados, el comienzo es el del decodificador y la duración estimada por
    /// tasa de bits no recorta nada.
    #[test]
    fn raw_sin_recortes() {
        let b = fixture("patron-48000-vbr-raw.mp3");
        let c = cuadros(&b);
        let p = decodificar(&b).unwrap();
        assert_eq!((p.source.gapless, p.clip.frames), (Some(false), 1_440_000));

        let audio = std::io::Cursor::new(b[c[0].start..].to_vec());
        let mss = MediaSourceStream::new(Box::new(audio), Default::default());
        let mut reader = MpaReader::try_new(mss, &Default::default()).unwrap();
        let params = reader.tracks()[0].codec_params.clone();
        assert!(params.n_frames.unwrap() < (c.len() * FRAME) as u64); // la estimación cortaría
        let mut dec = MpaDecoder::try_new(&params, &Default::default()).unwrap();
        let mut pcm = vec![];
        while pcm.len() < 2 * 4 * FRAME {
            let packet = reader.next_packet().unwrap();
            let d = dec.decode(&packet).unwrap();
            let mut s = SampleBuffer::<f32>::new(FRAME as u64, *d.spec());
            s.copy_interleaved_ref(d);
            pcm.extend(
                s.samples()
                    .iter()
                    .map(|x| (x * 32_768.0).round().clamp(-32_768.0, 32_767.0) as i16),
            );
        }
        assert_eq!(&p.clip.pcm[..pcm.len()], &pcm[..]);
    }
}
