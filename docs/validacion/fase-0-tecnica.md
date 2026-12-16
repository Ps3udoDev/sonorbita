# Validación técnica de la fase 0 (A y B)

**Veredictos:** A = **pendiente** · B = **pendiente**. No se declara aprobación: faltan las mediciones de hardware y las comprobaciones manuales en ventana descritas abajo.

## 1. Entorno registrado

| Elemento | Referencia §5.B | Equipo usado |
|---|---|---|
| Sistema | Windows 11 x64 | Windows 11 Home 10.0.26300, 64 bits |
| CPU | i5-1135G7 o equivalente | AMD Ryzen 7 5800H (**no es la referencia**) |
| GPU | Iris Xe | AMD Radeon Graphics 31.0.21925.2001 + NVIDIA RTX 3050 Ti Laptop 32.0.16.1060 (**no es la referencia**; anotar cuál usa WebView2) |
| RAM | 8 GB | 23,4 GB |
| Disco | SSD | NVMe KDI 512 GB SSD |
| Pantalla | 1 920 × 1 080 | 1 920 × 1 080 |
| WebView2 | registrar versión | 159.0.4402.55 (registro de Windows) |
| Salida | cableada, 48 kHz | **pendiente**: anotar dispositivo y formato en Configuración de sonido |
| Rust / Cargo | — | 1.100.0 / 1.100.0 |
| Node | — | v24.16.0 |
| Bloqueos | — | tauri 2.13.1, cpal 0.18.2, rustfft 6.4.1 (`Cargo.lock`); three 0.180.0, vite 8.4.4, vitest 4.1.12, typescript 5.9.3, @tauri-apps/cli 2.13.1 (`package-lock.json`) |

El equipo no coincide con la referencia: el resultado B solo valdrá como viabilidad si se repite o se justifica la equivalencia. Anotarlo en el veredicto.

## 2. Compuerta automática (verificada)

| Comando | Resultado |
|---|---|
| `npm.cmd ci` | correcto, 0 vulnerabilidades |
| `npm.cmd test` | 4 archivos, 14 pruebas verdes |
| `cargo fmt … --check` | correcto |
| `cargo test --locked` | verde (analysis 5, calibracion 1, clock 2, session 6, wav 5, lib 2 + 1 ignorada) |
| `cargo clippy --locked --all-targets -- -D warnings` | sin avisos (se cambió `chunks_exact` por `as_chunks` en `tests/calibracion.rs`, mismo significado) |
| `tauri build --no-bundle` con `VITE_METRICS=1` | correcto, `sonorbita.exe` optimizado de 5,4 MB sin instalador |

## 3. A · Exactitud con señal conocida

Cobertura automática (pruebas que ejercen cada fila). Falta la comprobación en ventana: **pendiente**.

| Tramo | Esperado | Prueba automática | Observado en ventana | Evidencia |
|---|---|---|---|---|
| 0–5 s, 440 Hz L=R | Pico FFT ±1 intervalo, índice lateral 8, trazo elíptico | `tonos_y_balance`, `patron_de_treinta_segundos` (analysis/calibracion) | pendiente | pendiente |
| 5–10 s, barrido | X = −cos(πu); cruce del centro a 7,5 s ± 0,1 s | `barrido_y_rafagas` | pendiente | pendiente |
| 10–15 s, 220 Hz L / 880 Hz R | Picos < 23,44 Hz, extremos izq./der. | `tonos_y_balance` | pendiente | pendiente |
| 15–20 s, R invertido | Balance central, L+R = 0 | `patron_de_treinta_segundos` (L = −R) | pendiente | pendiente |
| 20–25 s, 10 ráfagas | Diez grupos en su intervalo de 100 ms | `barrido_y_rafagas`, `patron_de_treinta_segundos` (10 bloques) | pendiente | pendiente |
| 25–30 s, ceros | Volumen vacío, trazo en origen, sin no finitos | `dimensiones_y_silencio` | pendiente | pendiente |

### Casos inválidos y de sesión

| Caso | Prueba automática | Observado en ventana |
|---|---|---|
| 1 s y 30 s exactos, 31 s recortado, demasiado corto | `limites_y_recorte` | pendiente |
| Mono, 44,1 kHz, flotante | `formatos_excluidos` | pendiente |
| RIFF truncado / cabecera con longitud excesiva | `rechaza_sufijo_truncado`, `archivo_excesivo` | pendiente |
| Rutas no locales | `rechaza_rutas_no_locales` | pendiente |
| Cancelación y WAV inválido conservan escena | `conserva datos si el WAV es inválido o se cancela` (controller), `apertura_transaccional` | pendiente |
| Dispositivo incompatible / pérdida de salida | `fallo_al_iniciar_deja_error_y_conserva_la_escena`, `outputFailed…` | pendiente (desconectar la salida durante la reproducción) |
| Repetición tras detener | `detener_es_idempotente` | pendiente |
| Respuesta de sesión anterior | `stop_de_ejecucion_vieja_no_actua`, `ignora la posición de una ejecución anterior`, `descarta play tardío…` | pendiente |
| Original idéntico | huella antes/después | pendiente (`Get-FileHash -Algorithm SHA256 <wav>` antes y después) |
| Posición matemática vs. dibujo | — | pendiente: anotar cualquier diferencia |

## 4. B · Control nativo

Procedimiento común: abrir `src-tauri/target/release/sonorbita.exe` (compilación con `VITE_METRICS=1`), sin servidor de desarrollo y sin conexión, con `fixtures/calibracion.wav` (se regenera con el ejemplo `calibracion`).

### 4.1 Carga (cinco aperturas)

Captura externa desde confirmar en el selector hasta el primer cuadro con escena lista; no contar la elección del archivo.

| # | Carga (ms) |
|---|---|
| 1–5 | pendiente |

Mediana ≤ 2 000 ms: **pendiente**.

### 4.2 Intervalos (tres pasadas con giro continuo + una de alternar vistas)

El panel muestra intervalos, % ≤ 33,4 ms y p95 en vivo (se reinicia al recargar). Anotar el valor final de cada pasada.

| Pasada | Intervalos | % ≤ 33,4 ms | p95 (ms) | Cortes / errores / faltas |
|---|---|---|---|---|
| 1 | pendiente | pendiente | pendiente | pendiente |
| 2 | pendiente | pendiente | pendiente | pendiente |
| 3 | pendiente | pendiente | pendiente | pendiente |
| 4 (cambio de vistas) | pendiente | — | — | pendiente |

Meta: ≥ 95 % ≤ 33,4 ms y cero incidencias.

### 4.3 Sincronía (30 desfases)

Grabar audio y pantalla con referencia común a ≥ 60 cuadros/s. Por pasada, desfase = centro de energía de la ráfaga k − primer cuadro con contador ≥ 20,250 + 0,500 × k s (k = 0…9). Desfase propio de la captura e incertidumbre: **pendiente**.

| Pasada | k = 0 … 9 (ms) |
|---|---|
| 1 | pendiente |
| 2 | pendiente |
| 3 | pendiente |

Evaluación: copiar los tres conjuntos (cargas, intervalos, desfases) en un caso local de `src/metrics.test.ts`, ejecutar `npm.cmd test -- src/metrics.test.ts` y pegar aquí el resultado de `summarize`. Meta: p95 ≤ 50 ms. Resultado: **pendiente**.

### 4.4 R5 · Diez alternancias entre dos archivos

| Medida | Esperado | Observado |
|---|---|---|
| Sesiones activas | 1 | pendiente |
| Geometrías / texturas (panel) al repetir la misma escena | constantes | pendiente |
| Ciclos activos | 1 | pendiente |
| Memoria máxima (Administrador de tareas, `sonorbita.exe` + `msedgewebview2.exe`) | sin crecimiento acumulativo | pendiente |
| Teclado (flechas, +/−, R, Espacio) y diagnóstico sin WebGL 2 | funciona | pendiente |
| Cerrar la ventana | sin audio residual | pendiente |

## 5. Limitaciones conocidas

- cpal sobre WASAPI nunca informa de faltas de datos de salida (`Xrun` solo se genera en captura): el contador «faltas de datos» del panel no es concluyente; juzgarlas con la captura de audio externa.
- En modo de sincronía estimada el flujo puede descartarse unos ms antes de oír la cola; comprobarlo en la pasada manual.
- Manrope e IBM Plex no se empaquetan; se usan los sustitutos Segoe UI y Consolas.
- El equipo de medición (Ryzen 7 5800H, 23,4 GB) es más potente que la referencia §5.B.

## 6. Veredictos

- **A:** pendiente (pruebas automáticas verdes; falta verificación en ventana).
- **B:** pendiente (sin mediciones de hardware).
