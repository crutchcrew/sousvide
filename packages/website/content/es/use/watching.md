---
title: Ver vídeos
description: Los controles del reproductor, la calidad y la velocidad, los capítulos, los subtítulos y la transcripción, SponsorBlock, los comentarios, la cola, los directos, AirPlay e imagen en imagen.
---

Abre un vídeo desde el feed de inicio, la página de un canal, los resultados de búsqueda o una lista
de reproducción. La página muestra el reproductor, el título y las acciones del vídeo, la cola, la
descripción y los comentarios.

## Controles del reproductor

La barra de controles tiene reproducir y pausar, volumen, el indicador de tiempo, la barra de
progreso y estos botones:

- **Autoplay** reproduce un vídeo relacionado cuando el vídeo termina y no hay nada a continuación
  en la cola ni en la lista de reproducción. Está desactivado por defecto; el siguiente elemento de
  la cola o de la lista se reproduce en cualquier caso. Una tarjeta con una cuenta atrás de cinco
  segundos ofrece el siguiente vídeo, con **Play now** y **Cancel**.
- **Settings** abre el menú que se describe más abajo. Una insignia en su icono muestra la calidad
  que se está reproduciendo cuando es HD o superior.
- **AirPlay** y **Picture-in-picture** aparecen cuando el navegador los admite.
- **Fullscreen**, que también se activa o desactiva con un doble clic en el vídeo.

Los atajos de teclado funcionan en toda la página de reproducción, salvo mientras escribes en un
campo o tienes abierto un menú o un diálogo:

| Tecla                                          | Acción                                                                          |
| ---------------------------------------------- | ------------------------------------------------------------------------------- |
| Espacio o K                                    | Reproducir o pausar                                                             |
| J y L                                          | Retroceder o avanzar 10 segundos                                                |
| Izquierda y derecha                            | Retroceder o avanzar el salto de las teclas de flecha (10 segundos por defecto) |
| 0 a 9                                          | Ir del 0 % al 90 % del vídeo                                                    |
| Inicio y Fin                                   | Ir al principio o al final, o al directo en una emisión                         |
| Ctrl (Option en macOS) con izquierda y derecha | Ir al capítulo anterior o siguiente                                             |
| , y .                                          | Retroceder o avanzar un fotograma en pausa                                      |
| < y >                                          | Reducir o aumentar la velocidad                                                 |
| Arriba y abajo                                 | Cambiar el volumen                                                              |
| M                                              | Silenciar o activar el sonido                                                   |
| F                                              | Entrar o salir de pantalla completa                                             |
| C                                              | Activar o desactivar los subtítulos                                             |
| /                                              | Buscar                                                                          |
| ?                                              | Mostrar la lista de atajos, que también está en el menú de ajustes              |

La opción **Keyboard shortcuts** de los [ajustes del reproductor](settings.md#reproductor) desactiva
las teclas de letras, números y signos de puntuación. Mientras el control de volumen tiene el foco,
solo Espacio actúa sobre el reproductor.

Toca dos veces o haz doble clic en el lado izquierdo o derecho del vídeo para retroceder o avanzar
la misma cantidad. Sigue tocando en rápida sucesión para seguir saltando; el vídeo muestra el salto
total, por ejemplo +20 sec.
El 35 % exterior de la imagen a cada lado hace saltar, y un solo toque ahí sigue reproduciendo o
pausando tras una breve espera. La parte central reproduce o pausa con un clic y activa o desactiva
la pantalla completa con un doble clic. Los streams en los que no se puede avanzar o retroceder no
tienen zonas laterales.

Mantén pulsado el vídeo mientras se reproduce para verlo a velocidad 2x hasta que lo sueltes. No se
activa en el borde en directo de un directo.
Cambia la distancia del salto en los [ajustes del reproductor](settings.md#reproductor).

## El menú de ajustes

- **Quality** es un control deslizante con las resoluciones disponibles que termina en Auto.
- **Playback speed** ofrece de 0.25x a 2x en pasos de 0.25.
- **Stream** cambia entre los protocolos disponibles (DASH, SABR o HLS) cuando se ofrece más de uno.
- **Captions** y **Audio language** aparecen cuando el vídeo los tiene.
- **Ambient light**, cuando está disponible, y **Loop**, que se oculta en los directos.

Tu calidad preferida se configura en los [ajustes del reproductor](settings.md#reproductor). Auto elige
la calidad por sí solo. Con una conexión de datos móviles se aplica una preferencia aparte.

## Capítulos

Cuando el vídeo tiene capítulos, la barra de progreso muestra marcadores y su información emergente
muestra el título del capítulo. Los capítulos también aparecen bajo la descripción. Proceden de la
descripción del creador o de los capítulos automáticos de YouTube. Al pasar el cursor sobre la barra
de progreso también se ve una imagen de vista previa de ese momento, cuando el vídeo las tiene.

## Subtítulos y transcripción

Elige una pista de subtítulos en **Captions** dentro del menú de ajustes; también aparecen las
pistas generadas automáticamente. Los subtítulos se dibujan sobre la parte inferior de la imagen,
con un máximo de dos líneas a la vez, y suben mientras se muestran los controles. Los directos no
tienen subtítulos.

**Show transcript**, en el menú de más acciones bajo el reproductor, muestra una pista de subtítulos
como texto con marcas de tiempo. **Copy transcript** copia el texto, y aparece un menú de idioma
cuando el vídeo tiene más de una pista. El servidor obtiene los subtítulos y la transcripción, así
que tu navegador nunca contacta con YouTube para ello.

## SponsorBlock

SponsorBlock marca las secciones que han señalado otros espectadores, como menciones de
patrocinadores, autopromoción y recordatorios de interacción. Cada categoría tiene dos casillas en
los ajustes del reproductor:

| Casilla     | Comportamiento                                                                                                  |
| ----------- | --------------------------------------------------------------------------------------------------------------- |
| Segment     | La categoría se dibuja en la barra de progreso                                                                  |
| Skip button | Aparece un botón mientras la reproducción está dentro del segmento (un botón de silencio para los de silenciar) |

Con ambas desactivadas, la categoría no se usa. Nada se salta ni se silencia automáticamente. Cuando
empieza un segmento de patrocinio, aparece un botón **Skip sponsor**; selecciónalo, pulsa la tecla
de flecha derecha o L, o toca dos veces el lado derecho del vídeo para saltar el segmento. Un salto
que cae dentro de un segmento ofrece el mismo botón. Los momentos destacados ofrecen un botón **Jump
to highlight** cerca del inicio del vídeo, y las etiquetas de acceso exclusivo muestran una
insignia. El acceso exclusivo no tiene casilla Segment, porque etiqueta el vídeo completo.

Los segmentos aparecen en la barra de progreso como capítulos propios, con un tono amarillo
apagado, y al pasar el cursor sobre uno se muestra su categoría. Un segmento que cubre el borde de
un capítulo del creador sustituye ese límite de capítulo. Activa **Show segments only on hover** para
mantenerlos ocultos hasta que pases el cursor sobre la barra de progreso, le des el foco con el
teclado o la arrastres. En una pantalla táctil, los segmentos se muestran siempre que se muestran
los controles del reproductor.

El servidor consulta los segmentos, y tu navegador nunca contacta con SponsorBlock. Un operador
puede apuntar el servidor a otro servidor de SponsorBlock o desactivar la función con
[`SOUSVIDE_SPONSORBLOCK_URL`](../reference/environment-variables.md#sponsorblock). Cuando está
desactivada, la sección SponsorBlock desaparece de los ajustes del reproductor. Elige las categorías
en los [ajustes del reproductor](settings.md#reproductor).

## Comentarios

Los comentarios del vídeo están bajo la descripción. Ordénalos por **Top** o **Newest** y abre las
respuestas de un comentario debajo de él; se cargan más a medida que te desplazas. En una ventana
estrecha, la sección empieza como una tarjeta con el número de comentarios y el comentario
principal; selecciónala para abrir la lista. Los comentarios son solo para leer: no puedes publicar,
responder ni dar me gusta. No se muestran durante un directo. El servidor los obtiene, y tu
navegador nunca contacta con YouTube.

## Cola y listas de reproducción

La cola está junto al reproductor. Muestra la lista de reproducción desde la que abriste el vídeo,
con **Shuffle** y **Loop playlist**, detrás de los vídeos que añadiste con **Add to queue** desde el
menú de un vídeo. Los vídeos añadidos se conservan durante la sesión del navegador. Quita un
elemento con su botón de eliminar.

## Directos

Un botón **Live** indica si estás en el borde en directo; selecciónalo para saltar ahí. Los directos
mantienen una ventana DVR de hasta 12 horas, así que puedes retroceder. Los streams 24/7 se
etiquetan como **Station**. Si las URL de un directo caducan, el reproductor recarga el stream por sí
solo.

## AirPlay e imagen en imagen

AirPlay se ofrece en Safari cuando un vídeo tiene un stream de AirPlay. Al elegir un receptor, la
reproducción pasa a él, y al terminar AirPlay se vuelve a la posición actual. Una transmisión dura
como máximo seis horas; vuelve a transmitir para continuar. Los vídeos que solo usan SABR, o que
tienen DRM, no tienen stream de AirPlay. Imagen en imagen usa la compatibilidad propia del
navegador.

## Acciones sobre un vídeo

Bajo el reproductor puedes dar me gusta a un vídeo, guardarlo en Watch later o en una lista de
reproducción, compartirlo y copiar su enlace de YouTube. El menú de más acciones también tiene
**Show transcript**, y **Not interested** y **Don't recommend channel** cuando has iniciado sesión.
Consulta [biblioteca](library.md) y [contenido oculto](library.md#contenido-oculto).

### Recuento de no me gusta

El botón de no me gusta muestra un recuento. YouTube ya no publica los no me gusta, así que el
recuento es una estimación de [Return YouTube Dislike](https://returnyoutubedislike.com). El servidor
lo consulta con el ID del vídeo y nada más, y tu navegador nunca contacta con ese servicio.
Desactiva **Show dislikes** en los [ajustes del reproductor](settings.md#reproductor) para detener la
consulta y ocultar el recuento; el botón sigue registrando tu valoración. Un operador puede usar
otra fuente o desactivar los recuentos con
[`SOUSVIDE_YOUTUBE_DISLIKES_ENABLED` y `SOUSVIDE_YOUTUBE_DISLIKES_URL_OVERRIDE`](../reference/environment-variables.md#no-me-gusta-de-youtube),
y al desactivar los recuentos desaparece el ajuste.

## Ver sin iniciar sesión

En una instancia con el modo de acceso público, los visitantes pueden ver vídeos sin cuenta.
Guardar, dar me gusta y suscribirse requieren iniciar sesión. Consulta
[modos de acceso](../configure/access.md#modos-de-acceso).
