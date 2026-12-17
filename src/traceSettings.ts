export type Delay = 12 | 24 | 48;
export type Length = 1200 | 2400 | 4800;

/** Estado del trazo: solo emite hacia `sink`; no toca PCM, controlador ni posición. */
export function createTraceSettings(sink: (delay: Delay, length: Length) => void) {
  let delay: Delay = 24, length: Length = 4800;
  const emit = () => sink(delay, length);
  return {
    get state() { return { delay, length }; },
    setDelay(v: Delay) { delay = v; emit(); },
    setLength(v: Length) { length = v; emit(); },
    reset() { delay = 24; length = 4800; emit(); },
  };
}
