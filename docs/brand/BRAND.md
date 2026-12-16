# Sonórbita · Guía de marca

![Sonórbita en sus versiones oscura y clara, con el icono y la paleta](./presentacion.svg)

**Una señal que se puede recorrer.** La curva continua dibuja una S a partir de dos arcos inclinados. El punto naranja marca la posición de escucha. En la interfaz, ese mismo punto puede indicar dónde está sonando la canción.

Esta guía es independiente de las especificaciones técnicas. Reúne las piezas gráficas y las reglas para usarlas en la aplicación, documentación y presentaciones.

## 1. Qué archivo usar

| Situación | Recurso vectorial | Tamaño mínimo recomendado |
|---|---|---|
| Encabezado sobre fondo claro | [Logo principal](./sonorbita.svg) | 144 px de ancho |
| Inicio o presentación sobre fondo oscuro | [Logo inverso](./sonorbita-inverso.svg) | 144 px de ancho |
| Barra compacta sobre fondo claro | [Símbolo principal](./simbolo.svg) | 24 × 24 px |
| Barra compacta sobre fondo oscuro | [Símbolo inverso](./simbolo-inverso.svg) | 24 × 24 px |
| Aplicación, acceso directo o pestaña | [Icono con fondo](./icono.svg) | 16 × 16 px, preferiblemente 32 px o más |
| Impresión a una tinta o interfaz monocroma | [Logo monocromo](./sonorbita-mono.svg) | 144 px de ancho |
| Compartir la identidad en una lámina | [Presentación](./presentacion.svg) | Mantener la composición completa |

Los logos y símbolos tienen fondo transparente. El icono incorpora su propio fondo y un punto un poco mayor para conservar legibilidad en pequeño. Todos los SVG contienen trazados independientes de las fuentes instaladas. La presentación sirve de referencia visual, usa los archivos individuales para producción.

## 2. Composición

- Escribir **Sonórbita**, con S inicial mayúscula y tilde en la segunda o. Reservar `sonorbita` para archivos, identificadores y rutas.
- Usar el nombre dibujado que acompaña al símbolo. Conservar la tilde, el punto de la i, la separación entre letras y la proporción de la firma. Evitar reconstruir el logo escribiendo el nombre con una fuente.
- Reservar alrededor del logo un margen libre de al menos un cuarto de su altura. Para una firma de 180 × 39,6 px, redondear el margen a 10 px por lado. En el símbolo aislado, dejar un margen exterior equivalente al diámetro del punto. El icono ya incluye espacio interior.
- Colocar la firma en horizontal y alinear su centro óptico con los controles vecinos. Si el espacio disponible baja de 144 px, pasar al símbolo. Mantener siempre la orientación del punto arriba a la derecha.
- Evitar sombras, brillos, contornos añadidos, estiramientos y degradados sobre la firma. Si hay una visualización densa detrás, colocar el logo en una superficie lisa.
- En el archivo monocromo, `currentColor` permite heredar la tinta al insertar el SVG en línea. Al cargarlo como imagen independiente se verá negro por defecto. Para una copia blanca, fijar `color="#FFFFFF"` en la raíz de esa copia.

## 3. Paleta

El fondo oscuro deja la mayor parte del campo visual a la música. La versión clara se recomienda para documentos y pantallas de lectura. Elegir una columna completa según la superficie.

| Función | Tema claro | Tema oscuro |
|---|---|---|
| Fondo | Niebla · `#F6F7FC` | Noche · `#15152D` |
| Texto, ejes y números | Noche · `#15152D` | Niebla · `#F6F7FC` |
| Trayectoria, enlaces y foco | Iris · `#5943EB` | Lavanda · `#ADA5FF` |
| Punto de reproducción | Mandarina · `#F65C28` | Melocotón · `#FF9666` |
| Botón principal | Fondo Iris, texto Niebla | Fondo Lavanda, texto Noche |

**El punto indica tiempo.** Reservar el naranja para el instante actual y su marcador. Mantener el brillo de los datos ligado a la energía de la señal. Para distinguir selección y reproducción, usar un contorno violeta para la primera y una línea con punto naranja para la segunda. Así ambas siguen siendo reconocibles sin distinguir los colores.

### Contraste comprobado

Relaciones aproximadas de luminancia para colores opacos sobre los fondos especificados, calculadas según [WCAG 2.2](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html).

| Par | Contraste | Uso recomendado |
|---|---:|---|
| Noche y Niebla | 16,68∶1 | Texto principal y cifras |
| Iris y Niebla | 5,73∶1 | Enlaces, botones y controles en claro |
| Lavanda y Noche | 8,16∶1 | Enlaces, botones y controles en oscuro |
| Mandarina sobre Niebla | 3,03∶1 | Marcador opaco. Mantener el tiempo escrito en Noche |
| Melocotón sobre Noche | 8,33∶1 | Marcador en oscuro |

Evitar Iris sobre Noche y Lavanda sobre Niebla para texto y controles. Cuando el marcador cruce datos de brillo variable, añadir un borde del color de fondo a la línea del cursor y conservar el contador legible fuera del gráfico.

## 4. Tipografía de interfaz

**[Manrope](https://fonts.google.com/specimen/Manrope)** para títulos, texto y controles. Sus curvas dialogan con el nombre dibujado. **[IBM Plex Mono](https://fonts.google.com/specimen/IBM+Plex+Mono)** para tiempos, frecuencias y mediciones que cambian durante la reproducción. El ancho constante evita que el contador se desplace.

| Elemento | Familia | Peso | Tamaño / interlínea |
|---|---|---:|---:|
| Título de pantalla | Manrope | 700 | 32 / 40 px |
| Título de sección | Manrope | 700 | 20 / 28 px |
| Texto y ayuda | Manrope | 400 | 16 / 24 px |
| Botones y pestañas | Manrope | 600 | 14 / 20 px |
| Contador principal | IBM Plex Mono | 500 | 16 / 24 px |
| Ejes y unidades | IBM Plex Mono | 400 | 13 / 18 px |

Usar mayúscula inicial en controles. Alinear las cifras a la derecha en columnas y mantener un espacio entre cantidad y unidad, por ejemplo **440 Hz**. Para duración, usar **00:12,400** en español. Respetar el escalado de texto del sistema.

Las fuentes son recomendaciones de interfaz. Los archivos tipográficos no se incluyen en esta carpeta. Si se adoptan, empaquetar localmente los pesos utilizados junto con sus licencias. Para trabajar sin ellas, usar Segoe UI y Consolas.

## 5. Referencia para desarrollo

Los valores siguientes documentan los dos temas sin instalar estilos ni cambiar la aplicación.

```css
:root {
  --fondo: #F6F7FC;
  --texto: #15152D;
  --trayectoria: #5943EB;
  --posicion: #F65C28;
  --sobre-trayectoria: #F6F7FC;
  --tipo-interfaz: "Manrope", "Segoe UI", sans-serif;
  --tipo-datos: "IBM Plex Mono", Consolas, monospace;
}

[data-tema="oscuro"] {
  --fondo: #15152D;
  --texto: #F6F7FC;
  --trayectoria: #ADA5FF;
  --posicion: #FF9666;
  --sobre-trayectoria: #15152D;
}
```

Para una firma que identifica la aplicación, usar `alt="Sonórbita"`. Si el nombre ya aparece como texto adyacente, usar `alt=""` en la imagen decorativa. Si el símbolo es un botón, nombrar la acción, por ejemplo «Volver al inicio».

## 6. Voz y movimiento

La interfaz acompaña a quien escucha. Usar verbos breves y describir lo observable. Un mensaje de error debe ofrecer una salida concreta.

| Situación | Texto sugerido |
|---|---|
| Entrada | Abrir WAV |
| Recorte | Vista previa de los primeros 30 s |
| Lectura | Balance hacia la derecha · 440 Hz |
| Formato incompatible | Este archivo es mono. Abre un WAV estéreo de 16 bits a 48 kHz. |

La firma permanece quieta durante la escucha. En la visualización, el movimiento sigue al audio o a una acción de la persona. Evitar pulsaciones decorativas que puedan confundirse con datos y respetar la preferencia de movimiento reducido.
