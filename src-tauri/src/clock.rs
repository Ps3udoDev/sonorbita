//! Reloj de presentación: interpola la trama que suena a partir del último bloque anclado.

pub const RATE: u64 = 48_000;

#[derive(Debug, Clone)]
pub struct Clock {
    total: usize,
    first: usize,
    count: usize,
    /// Instante de presentación (µs) de `first`; `None` antes del primer bloque.
    at: Option<u64>,
    delay: Option<u64>,
    estimated: bool,
    pos: usize,
}

impl Clock {
    pub fn new(total: usize) -> Clock {
        Clock {
            total,
            first: 0,
            count: 0,
            at: None,
            delay: None,
            estimated: false,
            pos: 0,
        }
    }

    /// Ancla el bloque `[first, first + count)` que se pidió en `callback_us` y CPAL predice presentar en `predicted_us`.
    pub fn anchor(
        &mut self,
        first: usize,
        count: usize,
        callback_us: u64,
        predicted_us: Option<u64>,
    ) {
        let valid = predicted_us.filter(|&p| p >= callback_us && self.at.is_none_or(|a| p >= a));
        let at = match valid {
            Some(p) => {
                self.delay = Some(p - callback_us);
                p
            }
            None => {
                self.estimated = true;
                callback_us + self.delay.unwrap_or(count as u64 * 1_000_000 / RATE)
            }
        };
        self.first = first;
        self.count = count;
        self.at = Some(at);
    }

    /// Trama presentada en `now_us`, sin retroceder ni pasar de la última trama enviada.
    pub fn position(&mut self, now_us: u64) -> usize {
        let Some(at) = self.at else { return self.pos };
        let diff = now_us as i128 - at as i128;
        let p = self.first as i128 + diff * RATE as i128 / 1_000_000;
        let hi = (self.first + self.count).min(self.total).max(self.pos);
        self.pos = p.clamp(self.pos as i128, hi as i128) as usize;
        self.pos
    }

    pub fn estimated(&self) -> bool {
        self.estimated
    }

    /// Último anclaje `(first, count, at_us)` para publicarlo fuera del hilo de audio.
    pub(crate) fn last_anchor(&self) -> Option<(usize, usize, u64)> {
        self.at.map(|at| (self.first, self.count, at))
    }
}
