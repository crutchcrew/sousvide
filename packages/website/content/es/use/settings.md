---
title: Ajustes
description: Ajustes de perfil, apariencia, reproductor, seguridad, datos, recomendaciones y contenido oculto.
---

Abre **Settings** desde el menú de usuario de la cabecera. Tiene siete pestañas. La apariencia y las
recomendaciones se guardan en cuanto las cambias; los demás formularios tienen un botón de guardar.

## Perfil

Elige tu nombre visible y, opcionalmente, una dirección de correo electrónico. El perfil también
contiene tu avatar:

- Sube una imagen (JPEG, PNG, WebP, GIF o AVIF). El servidor la vuelve a codificar en WebP, y las
  subidas están limitadas a 2 MiB.
- O importa tu Gravatar. Si te registras con un correo electrónico, el servidor busca un Gravatar
  una vez. Si no hay imagen, se muestran tus iniciales.

## Apariencia

- **Theme**: sistema, claro u oscuro. Sistema sigue la configuración de tu dispositivo.

La elección se aplica al momento y se guarda en tu cuenta y en una cookie, para que las páginas sin
sesión iniciada coincidan.

## Reproductor

- **Send playback diagnostics**: desactivado por defecto. Consulta
  [problemas de reproducción](../troubleshooting/playback.md#envía-diagnósticos-de-reproducción).
- **Arrow key skip**: cuánto saltan las teclas de flecha izquierda y derecha, y un doble toque en
  cualquiera de los lados del vídeo, de 5 a 60 segundos en pasos de 5.
  El valor predeterminado es 10.
- **Keyboard shortcuts**: activado por defecto. Activa o desactiva las teclas de letras, números y
  signos de puntuación en la página de reproducción. No afecta a Espacio, Esc, Inicio, Fin ni las
  flechas. Consulta [los controles del reproductor](watching.md#controles-del-reproductor).
- **Preferred quality**: Auto, una resolución de 144p a 2160p, o Max. El valor predeterminado es Auto.
- **Preferred quality on cellular**: las mismas opciones, usadas con una conexión de datos móviles.
- **Minimum offered quality**: la resolución más baja, de 144p a 2160p, que ofrece el reproductor.
  El valor predeterminado es 144p.
- **Show dislikes**: activado por defecto. Muestra el recuento estimado de no me gusta de Return
  YouTube Dislike junto al botón de no me gusta. Consulta
  [recuento de no me gusta](watching.md#recuento-de-no-me-gusta).
- **SponsorBlock**: un interruptor para usar los segmentos, un interruptor
  **Show segments only on hover** (desactivado por defecto; en una pantalla táctil, los segmentos se
  muestran siempre que se muestran los controles del reproductor) y dos casillas por categoría:
  **Segment** y **Skip button**. Por defecto solo está activado el botón de saltar, para
  patrocinadores, pausas e introducciones, pantallas finales y créditos, secciones sin música y
  acceso exclusivo. Nada se salta automáticamente. Consulta [SponsorBlock](watching.md#sponsorblock).

Selecciona **Save player settings** para conservar tus cambios.

## Seguridad

Cambia tu contraseña (al menos 8 caracteres) o elimina tu cuenta. Al cambiar la contraseña se cierra
la sesión en tus otros navegadores y en todas las apps conectadas. Cuando la instancia tiene activada
la API compatible con Invidious, **Connected apps** muestra las apps en las que iniciaste sesión con
un token; revoca una para cerrar su sesión (consulta [conecta apps](apps.md)).

Eliminar una cuenta borra de forma permanente
tus suscripciones, listas de reproducción, vídeos de las listas, historial y me gusta. La última
cuenta de administración no puede eliminarse; asciende antes a otro usuario.

## Datos

Importa suscripciones, listas de reproducción e historial de reproducción desde Google Takeout,
TubeHaus, Invidious, NewPipe, FreeTube o un archivo OPML. Consulta
[importa tus datos](subscriptions.md#importa-tus-datos).

**Download backup** guarda toda tu biblioteca, menos los grupos de suscripciones, en un archivo que puedes volver a importar. Consulta
[haz una copia de tu biblioteca](library.md#haz-una-copia-de-tu-biblioteca).

La misma sección crea un archivo para otra aplicación. Consulta [exporta a otra
aplicación](library.md#exporta-a-otra-aplicación).

## Recomendaciones

Elige qué tipos de vídeo pueden aparecer en tus recomendaciones: VOD (directos pasados), directos y
emisoras (streams 24/7). Los VOD y las emisoras están activados por defecto y los directos,
desactivados. Si desactivas los VOD, los de tus suscripciones también salen del feed de inicio; la
página **Live** los sigue mostrando en **Past streams**.

En **History**, **Watch History** y **Video watch progress** deciden si se registran los vídeos que
ves y tu posición en ellos. Ambos están activados por defecto. Con **Watch History** activado, el
feed de inicio también registra qué vídeos te mostró y cuáles abriste, y lo usa para ajustar tus
recomendaciones; estos registros se borran a los 30 días. Desactivar el historial detiene ambos
registros y conserva lo que ya hay. Las recomendaciones se siguen mostrando, y **Not interested** y
**Don't recommend channel** siguen aplicándose, pero no se aprende nada nuevo de lo que el feed te
muestra ni de lo que abres. Borrar el historial en la página History elimina tu historial de
reproducciones y los registros del feed de inicio; los recuentos ya sumados a los totales diarios
anónimos de la instancia se quedan.

Cuando la instancia usa la [AiSList](../reference/environment-variables.md#filtro-aislist), **Hide
AI-generated channels** mantiene fuera de tus recomendaciones los canales que figuran en esa lista
comunitaria de contenido generado por IA. Está activado por defecto; desactívalo para volver a
verlos. La casilla no se muestra cuando la instancia tiene desactivada la AiSList.

**Search suggestions** sugiere búsquedas mientras escribes en los campos de búsqueda del sitio. Está
activado por defecto. El servidor envía entonces a YouTube la consulta sin terminar, y tu navegador
solo contacta con el servidor; un enlace de YouTube pegado, o una dirección que empiece por
`http://` o `https://`, no se envía, pero cualquier otra dirección sí. Desactívalo para que no se
envíe nada hasta que busques. En una instancia pública, quienes no han iniciado sesión tienen la
misma casilla al final de cada página, y su elección se guarda en su navegador.

Esta pestaña también muestra los canales y vídeos que le dijiste a sousvide que no recomendara, con
una acción **Allow** para cada uno.

## Contenido oculto

Los canales y vídeos ocultos, con una acción para recuperar cada uno. Consulta
[contenido oculto](library.md#contenido-oculto).
