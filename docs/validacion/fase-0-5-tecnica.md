# Validación técnica de la fase 0.5 (A: exactitud y recorrido · B: rendimiento · C: utilidad)

## Veredictos

| Veredicto | Estado | Motivo |
|---|---|---|
| **0.5A** (exactitud) | **pendiente** | Controles automáticos y compilación de producción verificados; ninguna comprobación en ventana ni captura externa realizada (§5). |
| **0.5B** (rendimiento) | **pendiente** | Solo hay tiempos de backend (§4.3), que no equivalen a «confirmar selector → primer cuadro». Sin medianas de carga, memoria, órbita ni sincronía. |
| **0.5C** (utilidad) | **utilidad pendiente** | Sin participantes. |

Esta hoja no acredita mediciones físicas ni el piloto C. 0.5A y 0.5B son entregas de software distintas. Los resultados de §2–§4 los produjo una ejecución automática sin persona, sin hardware de captura, sin música personal y sin acceso a la ventana; toda fila que requiere eso queda «pendiente».

## 1. Versión y equipo

| Elemento | Valor |
|---|---|
| Revisión probada | rama `fase-0-5`, `aae8112` (hash de esta hoja: el commit `docs: registrar validación técnica de Sonórbita 0.5` que la contiene) |
| Sistema | Windows 11 Home 10.0.26300, 64 bits |
| CPU / GPU | AMD Ryzen 7 5800H / NVIDIA RTX 3050 Ti Laptop. **Distinto del equipo de referencia de la especificación**: sirve como viabilidad; para aceptar B hay que justificar equivalencia o repetir en el equipo de referencia |
| GPU de WebView2 | pendiente (comprobar en `edge://gpu` / diagnóstico de la app) |
| Salida / modo de reloj | pendiente (no se abrió la ventana) |
| Pantalla | pendiente (verificar 1 920 × 1 080, 1 280 × 800 y 1 304 × 848) |
| Node / Rust | v24.16.0 / 1.100.0 |

## 2. Datos de prueba (sintéticos)

Generados antes de probar Rust: `cargo run --locked --manifest-path src-tauri/Cargo.toml --example calibracion` → `fixtures/calibracion.wav` (5 760 044 bytes, WAV 48 kHz, 30 s). `fixtures/fase-0-5/` ya existía y completo (8 MP3 sintéticos: 44,1 y 48 kHz × CBR/VBR × con y sin Xing; 4 WAV de referencia `*-xing.wav`; `patron-44100.wav` de 5 292 078 bytes; casos `corto-44100-cbr-xing.*`) y se conservó. Todo está ignorado por Git.

## 3. Evidencia automática (ejecutada sobre `aae8112`, en este orden, ninguna falló)

| Comando | Exit | Resultado |
|---|---|---|
| `npm.cmd test` | 0 | 7 archivos, 33 pruebas verdes |
| `npm.cmd run build` | 0 | correcto (solo el aviso de tamaño de chunk > 500 kB) |
| `cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check` | 0 | limpio |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml` | 0 | 45 pasadas, 0 fallos, **1 ignorada** |
| `cargo clippy --locked … --all-targets -- -D warnings` | 0 | cero avisos |
| `git diff --check` | 0 | limpio |

Desglose Rust: lib 12 (+1 ignorada), `analysis` 5, `calibracion` 1, `clock` 2, `import` 8, `mp3` 4, `session` 8, `wav` 5, `main` 0. **Prueba de dispositivo omitida**: `player::tests::silencio_en_dispositivo` (`#[ignore]`, requiere dispositivo de salida; **no se ejecutó**, pendiente de ejecución manual con `cargo test -- --ignored`).

Primera ejecución: sin fallos, por lo que no hay revisión correctora que registrar para esta hoja (fallo previo de A4: `createIntervals is not a function`, corregido en A4).

### 3.1 Diez centros de ráfaga (`mp3 centros_de_validacion`, en tramas a 48 kHz)

| Entrada | Centros |
|---|---|
| calibracion-48000-wav (referencia) | 972000, 996000, 1020000, 1044000, 1068000, 1092000, 1116000, 1140000, 1164000, 1188000 |
| patron-44100-wav | idénticos a la referencia |
| patron-44100-cbr-xing | 972000, 995999, 1019999, 1044000, 1067999, 1092000, 1115999, 1139999, 1163999, 1188000 |
| patron-44100-vbr-xing | 971999, 995999, 1019999, 1043999, 1068000, 1092000, 1115999, 1139999, 1164000, 1188000 |
| patron-48000-cbr-xing | 972000, 995999, 1019999, 1044000, 1067999, 1091999, 1116000, 1139999, 1163999, 1188000 |
| patron-48000-vbr-xing | 971999, 995999, 1019999, 1043999, 1068000, 1092000, 1115999, 1139999, 1163999, 1187999 |
| patron-44100-cbr-raw / vbr-raw | +1 202 tramas (≈ 25 ms) sobre la referencia |
| patron-48000-cbr-raw / vbr-raw | +1 104–1 105 tramas (≈ 23 ms) sobre la referencia |

Con información de retardo (Xing) cada centro difiere ≤ 1 trama (≈ 0,02 ms) de la referencia: cumple ≤ 10 ms. Sin información fiable (`raw`) no se elimina el silencio inicial (R4, comportamiento previsto), de modo que el desplazamiento de ≈ 25 ms **no** tiene referencia fiable y queda fuera del criterio de ≤ 10 ms; es el valor que hay que descontar al medir por captura externa.

## 4. Compilación de producción

### 4.1 Con métricas (`VITE_METRICS=1`, `npm.cmd run tauri -- build --no-bundle`)

Exit 0, `src-tauri/target/release/sonorbita.exe` de 6 508 032 bytes; el bundle contiene el panel («Iniciar pasada»). **No se ejecutó el binario** (requiere persona): pendiente.

### 4.2 Ordinaria (variable restaurada, último artefacto)

Exit 0, `sonorbita.exe` de 6 507 008 bytes, el bundle **no** contiene el panel de mediciones (comprobado por búsqueda de texto en `dist/assets`). Es el ejecutable que queda en `target/release`. Que el panel no aparece en la ventana, abrir WAV/MP3, reproducir, cambiar vista y detener: pendiente.

### 4.3 Tiempos de backend (NO es la métrica «confirmar selector → primer cuadro»)

`import::read_audio` en modo release, entrada sintética de 30 s, cinco ejecuciones seguidas en un proceso (archivo en caché del SO; sin IPC, WebView ni primer cuadro). Ejemplo temporal no incluido en el repositorio.

| Entrada | Mín. | Mediana | Máx. |
|---|---|---|---|
| WAV 48 (`calibracion.wav`) | 45 ms | 52 ms | 57 ms |
| WAV 44,1 (`patron-44100.wav`) | 77 ms | 83 ms | 84 ms |
| MP3 (`patron-44100-cbr-xing.mp3`) | 71 ms | 79 ms | 81 ms |

Orientativo: deja un margen amplio frente a 2 000 ms / 3 000 ms, pero el criterio de cierre sigue **pendiente** hasta medir por la interfaz.

## 5. Casos manuales y de captura (todos pendientes)

Procedimiento común: ejecutable con métricas (§4.1) o `npm.cmd run tauri -- dev` con `VITE_METRICS=1`; archivos de §2. Las columnas «Revisión», «Equipo», «GPU WebView2», «Salida» y «Reloj» de cada fila son §1 salvo anotación. Veredicto de todas las filas: pendiente.

### 5.1 Producción y recorrido (A4, B2–B5)

| Caso | Esperado | Observado | Evidencia |
|---|---|---|---|
| Recorrido Microscopio → 2D → Volumen → Microscopio en el exe | Sin errores; al volver, cámara anterior del volumen (R1) | pendiente | pendiente |
| Comando de importación con la capacidad de producción | Sin errores de CSP ni permisos en consola/registro | pendiente | pendiente |
| Estados B5: confirmación, error de lectura (conserva escena), error de transferencia (elimina escena anterior), segundo intento simultáneo | Según Review Focus R5 | pendiente | pendiente |
| Sin dispositivo de audio y recuperación | Mensaje y recuperación sin reinicio | pendiente | pendiente |
| Archivos renombrados, inválidos y límites de B2/B3 (128 MiB, <1 s, 4 MiB de metadatos, mono, otra tasa) | Rechazo claro; exactamente 30 s frente a 30 s + 1 trama (R3) | pendiente | pendiente |
| Teclado: R1, R2, flechas, rueda, polos, foco, Enter, espacio y R | Cada control actúa sin afectar a otros | pendiente | pendiente |
| Diagnóstico sin WebGL 2 | Mensaje de diagnóstico | pendiente | pendiente |
| Final audible, detención y cierre | Sin sonido residual | pendiente | pendiente |
| Tres originales reales (MP3, WAV 44,1, WAV 48 completos): nombres, tamaños y SHA-256 antes y después, inventario de archivos nuevos en la carpeta | Tres éxitos, 1 440 000 tramas y recorte en cada uno; originales intactos; sin escritura | pendiente (requiere archivos personales del usuario; sin rutas privadas en la hoja) | pendiente |

### 5.2 Veredicto A

| Caso | Esperado | Observado | Evidencia |
|---|---|---|---|
| Seis tramos del patrón de fase 0 (tono central, barrido, canales separados, oposición de fase, diez ráfagas, silencio) | Igual que en `fase-0-tecnica.md` (casos y unidades iguales; desfase = pantalla − audio, como allí) | pendiente | pendiente |
| Tres umbrales de §6 y nueve combinaciones del trazo | Cumplen | pendiente | pendiente |
| Foco al principio, centro y fin | Foco correcto; al finalizar, índice 10 (R2) | pendiente | pendiente |
| Anchura final de 50 ms en ambas proyecciones (clip de 1,05 s) | 50 ms (R2) | pendiente | pendiente |
| Contador y número de ejecución antes/después de alternar vistas y filtros | Sin cambio | pendiente | pendiente |
| 1 280 × 800 y 1 304 × 848; panel plegado/desplegado; pasada con Iniciar/Terminar | Margen ≥ 8 %; sin solapes; ≤ 4 refrescos/s | pendiente | pendiente |

### 5.3 Veredicto B

Aplicar `summarize(loadMs, intervalsMs, offsetsMs)` de `src/metrics.ts` por entrada con cinco cargas, todos los intervalos activos y treinta desfases. Hoy no hay ninguna muestra: todos los indicadores quedan pendientes.

| Medida | Criterio de cierre | Observado |
|---|---|---|
| WAV 48 del patrón: mediana de cinco aperturas (confirmar selector → primer cuadro) | ≤ 2 000 ms; PCM y matriz idénticos | pendiente (backend solo: 52 ms, §4.3) |
| WAV 44,1: ídem | ≤ 3 000 ms (provisional) | pendiente (backend solo: 83 ms) |
| MP3: ídem | ≤ 3 000 ms (provisional) | pendiente (backend solo: 79 ms) |
| Ráfagas MP3 con referencia fiable | Cada centro ≤ 10 ms de su referencia | §3.1: cumple con Xing (≤ 1 trama); `raw` sin referencia fiable. Cálculo automático, no medición en ventana |
| Memoria máxima conjunta (app + procesos WebView2) | Sin crecimiento acumulativo | pendiente |
| Órbita (intervalos de órbita activa, diez alternancias de A4) | ≥ 95 % de intervalos ≤ 33,4 ms | pendiente |
| Audio y pantalla: salida cableada, captura externa de audio y pantalla ≥ 60 fps, tres pasadas de diez ráfagas por entrada, centros de §3.1; interrupciones en la captura externa aunque el contador interno marque cero | Cero interrupciones y p95 absoluto ≤ 50 ms; pendiente si la incertidumbre cruza el límite | pendiente (no inferir sincronía del video original a 30 fps) |
| Diez alternancias | Una sesión y un ciclo; geometrías y texturas estables; memoria sin crecimiento | pendiente |

### 5.4 Veredicto C

**Utilidad pendiente.** Sin participantes. Al realizarlo: contrabalanceo y reglas de fase 0 §5.C, umbral inicial −60 dB y enfoque apagado. No atribuir una ventaja de 3D al número de puntos filtrados.

## 6. Limitaciones

- Equipo distinto al de referencia; sin observaciones en ventana ni capturas externas, ni A ni B pueden declararse aprobadas.
- Los tiempos de §4.3 no incluyen IPC, WebView ni primer cuadro y se tomaron con el archivo ya en caché.
- La prueba `silencio_en_dispositivo` no se ejecutó.
