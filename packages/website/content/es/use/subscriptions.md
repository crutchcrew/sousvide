---
title: Suscripciones y el feed de inicio
sidebarLabel: Suscripciones
description: Suscríbete a canales, consulta el feed de inicio y el de suscripciones, e importa suscripciones desde otras apps.
---

## Suscríbete

Usa el botón de suscribirse en la página de un canal, en un vídeo o en un resultado de búsqueda. Las
suscripciones aparecen en la barra lateral y en la página **Subscriptions**, que muestra el número de
canales. Necesitas una cuenta para suscribirte.

Tras el registro, un breve proceso de bienvenida te permite elegir un nombre visible y una imagen,
importar suscripciones, elegir los valores predeterminados de reproducción y decidir qué recomienda
el feed de inicio y qué historial se guarda. Puedes saltarte cualquier paso, y **Skip setup** lo
cierra de inmediato. Se muestra hasta que lo terminas o lo saltas; un proceso sin terminar vuelve a
empezar en tu siguiente inicio de sesión, y todo se puede cambiar más tarde en Settings.

## Feed de inicio

La página de inicio mezcla vídeos populares de tus suscripciones que no has visto con
recomendaciones: vídeos relacionados con lo que ves y te gusta, que pueden venir de canales a los
que no estás suscrito. Cuando no hay nada nuevo, la página lo indica y enlaza a la búsqueda y a tus
suscripciones. Sin suscripciones, sugiere suscribirte o importar.

Los canales que figuran en la lista comunitaria [AiSList](../reference/environment-variables.md#filtro-aislist)
de contenido generado por IA no se recomiendan, salvo que desactives **Hide AI-generated channels** en
los [ajustes de recomendaciones](settings.md#recomendaciones); si te suscribes a uno, sus vídeos
siguen apareciendo en tus suscripciones.

Para mantener un tipo de vídeo fuera del feed, usa los
[ajustes de recomendaciones](settings.md#recomendaciones). Para quitar un vídeo o un canal concreto,
usa **Not interested** o **Don't recommend channel** en el menú de un vídeo.

## Feed de suscripciones

La página **Subscriptions** muestra las subidas recientes de tus canales, en dos pestañas:

- **Latest videos**: subidas recientes.
- **Hidden**: vídeos recientes de canales que ocultaste. Ocultar un canal lo quita del feed
  principal de suscripciones y de las recomendaciones, y sigues suscrito. Consulta
  [contenido oculto](library.md#contenido-oculto).

Marca **Hide watched** junto a las pestañas para excluir los vídeos que has visto (reproducidos en un
80 % o más, o cualquier vídeo de tu historial cuando no se guardan las posiciones). La elección se
aplica a ambas pestañas y a los directos pasados de la página Live, y se guarda en tu cuenta.

Para seguir un tema, selecciona **New group**, ponle nombre al grupo y marca sus canales. Un canal puede
estar en varios grupos. Los enlaces sobre las pestañas muestran entonces todos los canales (**All**),
los que no tienen grupo (**Ungrouped**) o un solo grupo, en ambas pestañas. **Edit group** cambia el
nombre del grupo que estás viendo, sus canales o lo elimina. Eliminar un grupo no cancela ninguna
suscripción, y al cancelar una suscripción el canal sale de sus grupos. Los grupos se guardan en tu
cuenta.

La página **Live**, enlazada en la barra lateral, tiene los directos: **Live now** para los canales
que están emitiendo, con su número junto al enlace de la barra lateral, y **Past streams** para los
que han terminado hace poco.

## Búsqueda y canales

Busca en YouTube desde el cuadro de búsqueda. Filtra los resultados por vídeos, canales, shorts,
listas de reproducción o directos. La página de un canal tiene las pestañas que ofrece el canal
(vídeos, directos, shorts, listas de reproducción, podcasts, lanzamientos, programas, cursos y
publicaciones), una búsqueda dentro del canal y una sección de información. Los shorts se abren en el
reproductor normal; todavía no hay un reproductor vertical para shorts.

## Importa tus datos

Ve a **Settings → Data** para importar suscripciones, listas de reproducción e historial de
reproducción. Los archivos se procesan en tu servidor y nunca se envían a ningún otro sitio. No hay
que elegir un origen: suelta o elige el archivo exportado y el servidor reconoce su formato por el
contenido. Después muestra lo que contiene el archivo (canales, listas de reproducción y vídeos,
solo los tipos que tengan algo), no se importa nada hasta que pulsas el botón de importar, y eliges
qué tipos importar cuando contiene varios. Un archivo que ningún importador reconoce se notifica como
«Data format is not recognized», y no se añade nada. Exportaciones que puedes traer:

| Formato        | Qué exportar                                                                                                                                                                                                                                                                                    | Qué trae                                                                                                  |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| sousvide       | En sousvide, abre Settings → Data y elige **Download backup**. Sube el archivo `.json`. Consulta [haz una copia de tu biblioteca](library.md#haz-una-copia-de-tu-biblioteca).                                                                                                                   | Toda tu biblioteca menos los grupos de suscripciones                                                      |
| Google Takeout | En [Google Takeout](https://takeout.google.com), elige YouTube y YouTube Music, luego suscripciones, listas de reproducción e historial, con JSON como formato del historial. Sube el `.zip` completo, o `subscriptions.csv`, los archivos `… videos.csv` de las listas o `watch-history.json`. | Suscripciones, listas de reproducción, historial de reproducción                                          |
| TubeHaus       | Elige **TubeHaus backup** y sube el archivo `.json` de la versión 1. La copia conserva cuándo viste cada vídeo y dónde lo dejaste, datos que se pierden al exportar en formato Invidious.                                                                                                       | Suscripciones, listas, historial, Watch later, votos y canales ocultos                                    |
| Invidious      | En tu instancia de Invidious, abre Settings → Import/Export data → Export data as JSON. Sube el archivo `.json`.                                                                                                                                                                                | Suscripciones, listas de reproducción, historial de reproducción                                          |
| NewPipe        | En NewPipe, abre Settings → Backup and restore → Export database, o exporta las suscripciones desde la pestaña Subscriptions. Sube el `.zip` de la base de datos o el `.json` de las suscripciones.                                                                                             | Suscripciones, listas de reproducción, historial con posiciones (base de datos) o suscripciones (`.json`) |
| FreeTube       | En FreeTube, abre Settings → Data Settings y exporta suscripciones, listas de reproducción o historial. Sube un único archivo `.db` exportado.                                                                                                                                                  | Uno de estos: suscripciones, listas de reproducción o historial                                           |
| OPML           | Exporta las suscripciones como OPML desde cualquier lector de feeds que lo admita. Sube el archivo `.opml` o `.xml`.                                                                                                                                                                            | Solo suscripciones                                                                                        |

Mientras se ejecuta una importación, el feed muestra su progreso. Los límites de tamaño de subida y
el tope de historial por usuario aparecen en [límites de frecuencia y tamaño](../operate/limits.md).

Para llevar tu biblioteca de sousvide a otra aplicación, consulta [exporta a otra
aplicación](library.md#exporta-a-otra-aplicación).
