---
title: Biblioteca
description: Historial de reproducción, vídeos que te gustan, Watch Later, listas de reproducción y contenido oculto.
---

La barra lateral enlaza a tu biblioteca: **Playlists**, **Watch later** y **History**. **Liked**
encabeza la página Playlists, junto a Watch later. Necesitan una cuenta.

## Historial

**History** muestra los vídeos que has visto, agrupados por día. El cuadro de búsqueda sobre la lista
encuentra vídeos por título o por nombre del canal. **Mark as watched**, en el menú de un vídeo,
añade un vídeo que viste en otro sitio. Quita un vídeo con su botón de eliminar o usa
**Clear all history**. El reproductor recuerda tu posición para que un vídeo continúe donde lo
dejaste.
Para traer el historial de otra app, consulta [importa tus datos](subscriptions.md#importa-tus-datos).
Una instancia guarda como máximo 50 000 entradas de historial por usuario, conservando las más
recientes; consulta [límites de frecuencia y tamaño](../operate/limits.md).

## Sesión privada

Para ver algo sin que quede registrado, abre el menú de la cuenta y elige **Start private session**.
Se aplica solo a esa pestaña, aunque cambies de página o la recargues, hasta que abras **Private**
(un icono de máscara en pantallas estrechas) en la cabecera y elijas **End private session**. Tus
ajustes no cambian y tus otras pestañas siguen registrando.

Durante la sesión, los vídeos que ves no se añaden al historial, las posiciones guardadas se quedan
como estaban y nada de lo que ves o abres en el feed de inicio afecta a tus recomendaciones. Lo que
ya estaba en curso al iniciar la sesión, como una posición que se estaba guardando o el feed de
inicio que se estaba cargando, sí se registra. Un vídeo visto en la sesión sigue sin registrarse
cuando la terminas, hasta que lo abras de nuevo. Un enlace que abras en una pestaña nueva no es
privado y se registra como siempre. Una pestaña duplicada también puede empezar en privado:
comprueba si aparece **Private** en la cabecera.

Si el navegador bloquea el almacenamiento de la pestaña, la aplicación no puede saber si es privada.
La cabecera muestra entonces **Not recording** (un signo de interrogación en pantallas estrechas) y
no se registra nada en esa pestaña hasta que lo abras y elijas **Record in this tab**. Funciona
cuando el navegador permite el almacenamiento.

Una sesión privada no te hace anónimo. No cubre:

- El historial de tu navegador.
- Los registros del servidor y de un proxy situado delante, ni los detalles de los vídeos que el servidor
  guarda en caché para todos.
- Las peticiones del servidor a YouTube y a otros servicios.
- Lo que haces a propósito: guardar, dar me gusta, ocultar o suscribirte, **Mark as watched** y cambiar
  los ajustes.

## Me gusta y Watch Later

Da me gusta a un vídeo con el botón de me gusta bajo el reproductor. Los vídeos que te gustan
aparecen en **Liked**. Guarda un vídeo para más tarde con **Save to Watch later** en la página de
reproducción o en el menú de un vídeo; aparece en **Watch later**. Ambas se abren en una página de
lista de reproducción, donde puedes quitar vídeos.

## Listas de reproducción

Guarda un vídeo en una lista de reproducción con **Save to playlist** en la página de reproducción o
en el menú de un vídeo. El mismo cuadro de diálogo crea una lista nueva. En **Playlists**, cada lista
muestra su número de vídeos, su privacidad y su última actualización.

En la página de una lista de reproducción puedes:

- Reproducirla con **Play** o en orden aleatorio con **Shuffle**.
- Editar su nombre y su descripción.
- Cambiar su privacidad a **private**, **unlisted** o **public**. Las listas nuevas son privadas.
- Reordenar los vídeos arrastrándolos o con las teclas de flecha arriba y abajo.
- Quitar vídeos o eliminar la lista.

Una lista privada sigue siendo privada en cualquier modo de acceso. Las listas públicas y no listadas
son visibles para espectadores anónimos solo cuando la instancia está en modo de acceso público.

También puedes copiar una lista de reproducción de YouTube a tus propias listas con
**Copy to my playlists**. Los mixes de radio de YouTube no son compatibles.

## Contenido oculto

Oculta un vídeo o un canal desde el menú de un vídeo. En **Settings → Hidden content** aparecen los
canales y vídeos ocultos, cada uno con una acción para recuperarlo.

- Un canal oculto desaparece de tu feed de suscripciones y de las recomendaciones. Sigues suscrito,
  y sus vídeos recientes aparecen en la pestaña **Hidden** del
  [feed de suscripciones](subscriptions.md#feed-de-suscripciones).
- Un vídeo oculto desaparece de tus feeds y listas. Ocultar un vídeo no cambia tus recomendaciones.

**Not interested** y **Don't recommend channel** son algo distinto: solo afectan a las
recomendaciones. Consulta los [ajustes de recomendaciones](settings.md#recomendaciones).

## Haz una copia de tu biblioteca

Ve a **Settings → Data** y elige **Download backup** para obtener un único archivo `.json` con toda
tu biblioteca: suscripciones, playlists con su privacidad, descripción y orden, Watch later, vídeos
que te gustan y que no te gustan, historial con tu posición en cada vídeo, y canales y vídeos
ocultos. Incluye las playlists privadas, así que guarda el archivo en un lugar privado. No contiene
tu cuenta, tus ajustes, tus grupos de suscripciones ni tus decisiones sobre recomendaciones (**Not interested**, **Don't
recommend channel**).

Al principio está todo marcado. La copia solo contiene lo que esté marcado, así que, para que sea
completa, deja marcadas todas las casillas.

Para restaurarla, [importa el archivo](subscriptions.md#importa-tus-datos) en la misma página, en
este servidor o en otro. La importación solo añade lo que falta: se conservan tus votos actuales y
las posiciones más recientes, y los vídeos que faltan se colocan al principio de tu playlist con el
mismo título. Si esa playlist está compartida con más gente que la de la copia, la de la copia se
añade por separado, con «(imported)» en el título.

Un archivo de otra aplicación nunca añade vídeos a una playlist que compartes. Si la tuya con el mismo
título es pública o no listada, los vídeos van a otra privada, con «(imported)» en el título.

## Exporta a otra aplicación

Para llevarte tu biblioteca a otra aplicación, elige su formato en la misma sección de **Settings →
Data**, desmarca lo que no quieras incluir y descarga el archivo. Lo que un formato no puede guardar
aparece ahí con el motivo.

| Formato         | Para                                                                   | Qué conserva                                                                                                                                                                       |
| --------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| sousvide backup | sousvide, en este servidor o en otro                                   | Todo menos los grupos de suscripciones: suscripciones, playlists, vídeos que te gustan y que no te gustan, Watch later, historial con horas y posiciones, canales y vídeos ocultos |
| Google Takeout  | Aplicaciones que importan un Google Takeout, como LibreTube y TubeHaus | Suscripciones, playlists con su descripción y privacidad, vídeos que te gustan, Watch later, historial con horas pero sin posiciones                                               |
| FreeTube        | FreeTube                                                               | Suscripciones, playlists con su descripción, vídeos que te gustan como Favorites, Watch later, historial con horas y posiciones                                                    |
| Invidious       | Invidious                                                              | Suscripciones, playlists con su descripción y privacidad, vídeos que te gustan y Watch later como playlists privadas, historial sin horas ni posiciones                            |
| TubeHaus        | TubeHaus                                                               | Suscripciones, playlists, vídeos que te gustan y Watch later como playlists, historial sin horas ni posiciones                                                                     |
| OPML            | Lectores de feeds y cualquier aplicación que importe OPML              | Solo suscripciones                                                                                                                                                                 |

Los formatos para NewPipe y Piped:

| Formato               | Para                     | Qué conserva                                                                                                  |
| --------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------- |
| NewPipe               | NewPipe 0.27 o posterior | Suscripciones, playlists, vídeos que te gustan y Watch later como playlists, historial con horas y posiciones |
| NewPipe subscriptions | NewPipe                  | Solo suscripciones                                                                                            |
| Piped                 | Piped                    | Suscripciones, playlists, vídeos que te gustan y Watch later como playlists                                   |

Al importar el archivo de NewPipe se reemplazan todas las suscripciones, el historial y las
playlists de NewPipe, incluso los tipos de datos que hayas dejado fuera. En NewPipe, abre **Settings
→ Backup and restore**, elige **Export database** para guardar una copia y después **Import
database**. El archivo NewPipe subscriptions no reemplaza nada: **Import subscriptions**, en el
mismo sitio, añade sus canales a los tuyos.

Para conservar lo que ya tiene NewPipe, combínalo antes con tu biblioteca:

1. En NewPipe, abre **Settings → Backup and restore** y elige **Export database**.
2. [Importa ese ZIP](subscriptions.md#importa-tus-datos) en sousvide, que lo añade a tu biblioteca.
3. Exporta a NewPipe con todos los tipos de datos marcados e importa ese archivo en NewPipe.

Aun así se pierden los grupos de canales, las playlists en línea guardadas, el historial de
búsqueda, cuántas veces has visto cada vídeo y todo lo que venga de servicios distintos de YouTube.
Las playlists llamadas «Watch later» o «Liked videos» vuelven con «(imported)» añadido.

El archivo de Piped es un ZIP que Piped no puede abrir, así que descomprímelo primero. Después
importa `subscriptions.json` en la página Subscriptions de Piped y `playlists.json` en su página
Playlists. Las playlists vacías no se incluyen, y si importas `playlists.json` dos veces, sus
playlists se crean dos veces.

En Invidious, abre **Settings → Import/export data** y elige **Import Invidious JSON data**. De
forma predeterminada, Invidious admite como máximo 500 vídeos por playlist, así que la exportación
divide una más larga en partes, como «Mix» y «Mix (part 2)»; para TubeHaus el límite es 5000. Si tu
servidor de Invidious tiene un límite más bajo, la importación se detiene en la primera playlist que
lo supera. Si importas el mismo archivo dos veces en Invidious, sus playlists se crean dos veces.

Los archivos de Google Takeout y FreeTube son ZIP. Descomprímelos primero: la mayoría de las
aplicaciones aceptan los archivos que contienen de uno en uno. En FreeTube, abre **Settings → Data**
y elige `freetube-profiles.db` en **Import Subscriptions**, `freetube-playlists.db` en **Import
Playlists** y `freetube-history.db` en **Import History**. Un vídeo importado sustituye su entrada
en el historial de FreeTube, aunque esta sea más reciente, así que guarda antes una copia con
**Export History**.

Para llevar tu biblioteca de un servidor de sousvide a otro, usa la copia de seguridad de sousvide.
Al volver a importar en sousvide un archivo de Google Takeout o FreeTube se pierden las posiciones y
la descripción y privacidad de las playlists: un Takeout no tiene posiciones y sousvide no lee lo
demás. También rechaza un Takeout con más de 200 archivos de playlists, contando Watch later, los
vídeos que te gustan y `playlists.csv`.
