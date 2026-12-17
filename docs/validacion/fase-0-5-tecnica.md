# Validación técnica de la fase 0.5A (recorrido del video)

**Veredicto 0.5A:** **pendiente**. Las pruebas automáticas, la compilación y el patrón de calibración están verificados; **ninguna** comprobación en ventana (`npm.cmd run tauri -- dev`) se ha realizado. Esta hoja no acredita mediciones físicas ni el piloto C; 0.5B es una entrega distinta.

## 1. Versión y equipo

| Elemento | Valor |
|---|---|
| Versión | rama `fase-0-5`, base `2a98f38` + cambios de A4 (anotar el hash final del commit de cierre: **pendiente**) |
| Sistema | Windows 11 Home 10.0.26300, 64 bits |
| CPU / GPU | AMD Ryzen 7 5800H / NVIDIA RTX 3050 Ti Laptop (**no es el equipo de referencia de la especificación**) |
| Pantalla | 1 920 × 1 080 (verificar además 1 280 × 800 y 1 304 × 848) |
| Node / Rust | v24.16.0 / 1.100.0 |

## 2. Evidencia automática (ejecutada)

| Comando | Resultado |
|---|---|
| `npm.cmd test -- src/metrics.test.ts` (antes de implementar) | **rojo**: `createIntervals is not a function` |
| `npm.cmd test` | 7 archivos, 26 pruebas verdes |
| `npm.cmd run build` | correcto (solo el aviso de tamaño de chunk) |
| `cargo run --locked --manifest-path src-tauri/Cargo.toml --example calibracion` | generó `fixtures/calibracion.wav` (5 760 044 bytes, ignorado por Git) |

Registrador: `createIntervals()` guarda intervalos solo entre `start()` y `stop()`, sin tope de 3 600, y el primer cuadro tras `start()` solo fija la referencia. El panel (`VITE_METRICS=1`) es un `<details>` plegable dentro del flujo, con botones «Iniciar pasada» / «Terminar pasada», y refresca estadísticas como máximo cada 250 ms.

## 3. Casos manuales (todos pendientes)

Procedimiento común: `npm.cmd run tauri -- dev` (con `VITE_METRICS=1` para el panel) y abrir `fixtures/calibracion.wav`.

| Caso | Esperado | Observado | Evidencia |
|---|---|---|---|
| Ensayo Microscopio → 2D → Volumen → Microscopio | Recorrido sin errores; al volver, cámara anterior del volumen (R1) | pendiente | pendiente |
| R1, R2, flechas, rueda, polos, foco, Enter, espacio y R | Cada control actúa y no afecta a otros | pendiente | pendiente |
| 1 280 × 800 y 1 304 × 848 | Margen inicial ≥ 8 %; rótulos sin recortes ni superposición | pendiente | pendiente |
| Panel de mediciones plegado / desplegado | No cubre barra, texto, ejes ni controles | pendiente | pendiente |
| Panel: una pasada con Iniciar/Terminar | Cuenta solo la pasada; sin reposo; estadísticas ≤ 4 por segundo | pendiente | pendiente |
| 10–15 s: 220 Hz izq. y 880 Hz der., delante y detrás | Identificación correcta en ambas lecturas | pendiente | pendiente |
| Silencio final (25–30 s) | Volumen vacío, trazo en origen | pendiente | pendiente |
| Diez aperturas alternadas de dos archivos | Una sesión; geometrías y texturas (panel) constantes | pendiente | pendiente |
| Una sola animación | Un solo ciclo activo | pendiente | pendiente |
| Salir de la aplicación | Liberación de recursos; sin audio residual; memoria sin crecimiento acumulativo (Administrador de tareas) | pendiente | pendiente |

## 4. Limitaciones

- Equipo distinto al de referencia: los resultados valdrán como viabilidad, no como aceptación.
- Sin observaciones en ventana, 0.5A no puede declararse aprobada.
