/** Estado del filtro y el enfoque: su única salida es `sink`; no recibe ni toca controlador, PCM ni posición. */
export function createSpectrum(sink: (db: number, focus: boolean) => void) {
  let db = -60, focus = false;
  const emit = () => sink(db, focus);
  return {
    get state() { return { db, focus }; },
    setDb(v: number) { db = Math.min(0, Math.max(-60, Math.round(v))); emit(); },
    toggleFocus() { focus = !focus; emit(); },
    reset() { db = -60; focus = false; emit(); },
  };
}
