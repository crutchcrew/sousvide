---
title: Comparación con otros front-ends de YouTube
description: En qué se diferencia sousvide de Invidious, Piped, FreeTube, NewPipe, Grayjay y Materialious.
---

Última actualización: 2026-11-21, para la columna de sousvide y el texto sobre sousvide. Las entradas
de los demás proyectos se comprobaron por última vez el 2026-10-04. Se basan en el README y la
documentación de cada proyecto, en las URL que aparecen en Fuentes. Las filas que no pudimos comprobar
para la mayoría de los proyectos se han omitido; un detalle que no se pudo verificar aparece marcado
como _sin verificar_.

## Lado a lado

|                           | sousvide                                                                                                                        | Invidious                                                                          | Piped                                                                              | FreeTube                                      | NewPipe                                          | Grayjay                                             | Materialious                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------ | --------------------------------------------------- | ----------------------------------------------------------- |
| **Modelo**                | Servidor autoalojado (web)                                                                                                      | Servidor autoalojado o instancias públicas (web)                                   | Servidor autoalojado o instancias públicas (web)                                   | App de escritorio (Win/macOS/Linux)           | App móvil (Android)                              | App de escritorio + móvil (Win/macOS/Linux/Android) | Servidor autoalojado (web, Android, Android TV, escritorio) |
| **Multiusuario**          | Sí                                                                                                                              | Sí                                                                                 | Sí                                                                                 | Perfiles locales                              | Un solo usuario                                  | Un solo usuario                                     | Opcional (sincronización con cifrado E2E)                   |
| **Importación**           | Suscripciones, listas de reproducción e historial desde Google Takeout, Invidious, NewPipe y FreeTube; suscripciones desde OPML | Importación desde YouTube, NewPipe, FreeTube                                       | Suscripciones desde Takeout, NewPipe, FreeTube e Invidious; listas de reproducción | Importación desde YouTube, Invidious, NewPipe | Importación desde copias de seguridad de NewPipe | _Sin verificar_                                     | Importación/exportación de suscripciones                    |
| **Suscripciones**         | Sí                                                                                                                              | Sí                                                                                 | Sí                                                                                 | Sí (locales)                                  | Sí (locales)                                     | Sí (multiplataforma)                                | Sí                                                          |
| **Historial**             | Sí (en el servidor)                                                                                                             | Sí                                                                                 | En el navegador (desactivado por defecto)                                          | Sí (local)                                    | Sí (local)                                       | Sí (local)                                          | Sí (sincronizado)                                           |
| **Watch Later / Likes**   | Sí                                                                                                                              | Listas de reproducción                                                             | Listas de reproducción                                                             | Listas de reproducción                        | Listas de reproducción locales                   | Listas de reproducción                              | Listas de reproducción                                      |
| **Feed de inicio**        | Populares no vistos de las suscripciones, mezclados con recomendaciones                                                         | Feed de suscripciones, populares/tendencias                                        | Feed de suscripciones, tendencias                                                  | Feed de suscripciones, tendencias             | Feed de suscripciones, tendencias                | Feed de varias fuentes                              | Feed de suscripciones                                       |
| **Reproductor**           | Shaka 5, DASH/SABR adaptativo, PO tokens en el servidor                                                                         | HTML5; companion (youtube.js) para las URL de los streams                          | HTML5; backend (NewPipeExtractor)                                                  | Extractor integrado o API de Invidious        | Propio (basado en ExoPlayer)                     | Nativo (ExoPlayer en Android)                       | HTML5 vía Invidious o alternativa local                     |
| **Clientes móviles / TV** | Web; clientes de Invidious como Yattee y Clipious mediante la API opcional (previstos: iOS, tvOS)                               | Web; Yattee (iOS/tvOS/macOS) y Materialious (Android TV) como clientes de terceros | Web (PWA); LibreTube (Android)                                                     | Solo escritorio                               | Solo Android                                     | Android, escritorio                                 | Web, Android, Android TV, escritorio                        |
| **API pública**           | API nativa, documentada; API compatible con Invidious opcional                                                                  | REST/JSON, documentada                                                             | API JSON                                                                           | Ninguna                                       | Biblioteca NewPipe Extractor                     | Sistema de plugins (fuentes en JavaScript)          | Ninguna documentada                                         |
| **Licencia**              | AGPL-3.0                                                                                                                        | AGPL-3.0                                                                           | AGPL-3.0                                                                           | AGPL-3.0                                      | GPL-3.0                                          | Source First 1.1 (no FOSS)                          | AGPL-3.0                                                    |
| **Última versión**        | Anterior a la 1.0                                                                                                               | v2.20260804.1 (ago. 2026)                                                          | Commits activos (sep. 2026)                                                        | v0.25.3-beta (ago. 2026)                      | v0.29.1 (ago. 2026)                              | Build 391 (jul. 2026)                               | v1.18.8 (oct. 2026)                                         |

## Diferencias clave

En resumen: una interfaz moderna, un conjunto completo de funciones y ajustes que cada persona
adapta. El reproductor ofrece calidad adaptativa, capítulos, subtítulos, SponsorBlock e imagen en
imagen, y cada cuenta elige su calidad preferida, sus categorías de SponsorBlock, sus
recomendaciones y sus canales ocultos.

### Recomendaciones ordenadas en tu servidor

Tu feed de inicio muestra lo que aún no has visto de tus suscripciones, mezclado con sugerencias
tomadas de los vídeos relacionados de YouTube. Tu servidor ordena esas sugerencias según lo que has
visto hace poco, tus «me gusta» y tus suscripciones. Invidious se abre con vídeos populares o en tendencia, y Piped con las tendencias; los dos ofrecen
también un feed cronológico de suscripciones sin más. sousvide también tiene uno, en su propia página.

### Un contenedor, un archivo

sousvide funciona como un solo contenedor y guarda las cuentas, las suscripciones, el historial y
las listas de reproducción en un único archivo SQLite que puedes respaldar o trasladar. Una
instalación de Invidious en producción usa tres contenedores: Invidious, PostgreSQL y el servicio
invidious-companion que necesita para la reproducción. La instalación oficial de Piped usa entre
cinco y ocho contenedores, entre ellos PostgreSQL, un proxy y el front-end, en tres nombres de host.

### Privado y solo por invitación

Una instancia nueva exige iniciar sesión. La primera cuenta obtiene permisos de administración sin invitación. Después, el registro requiere una invitación. Más
adelante puedes hacer pública la instancia o abrir el registro. Invidious y Piped pueden desactivar el registro, pero no tienen un modo solo
por invitación ni un modo privado.

### Biblioteca y lista de bloqueo

sousvide te da un historial de reproducción en el que puedes buscar, «me gusta», Watch Later y una
cola de reproducción, además de una forma de ocultar los canales y vídeos que nunca quieres ver.
Invidious guarda el historial en el servidor pero no permite buscar en él; Piped lo guarda en el
navegador y lo tiene desactivado por defecto. Ninguno de los dos tiene «me gusta», Watch Later ni una
lista de canales bloqueados.

### Contrapartidas

- **sousvide es anterior a la 1.0**: cuenta con cambios incompatibles y sin una API estable antes de
  la 1.0.
- **Sin app móvil propia**: sousvide está pensado primero para la web. Hay clientes nativos para iOS y
  tvOS previstos, pero no están disponibles. NewPipe, Grayjay y Yattee (un cliente nativo para las
  plataformas de Apple) ya atienden a los usuarios de móvil y TV. Hasta que sousvide tenga los suyos,
  una instancia con la API compatible con Invidious activada funciona con apps escritas para
  Invidious, como Yattee y Clipious.
- **Sin instancia alojada por el proyecto**: sousvide es solo autoalojado. Invidious y Piped ofrecen decenas de
  instancias públicas.
- **Ecosistema**: Invidious tiene una API madura que usan apps de terceros (Yattee, Materialious,
  LibRedirect). La API nativa de sousvide, la que usa su app web, está
  [documentada](/es/docs/reference/api) pero todavía sin versionar, y puede cambiar antes de la 1.0. Su
  API compatible con Invidious es opcional (`SOUSVIDE_ENABLE_INVIDIOUS_API=on`) y cubre los endpoints
  que usan esas apps, no todo Invidious: Yattee, Clipious y FreeTube pueden usar una instancia
  (Materialious también, si es pública). LibRedirect puede enviar enlaces de YouTube a una instancia
  con o sin ella.

### Lo que la tabla no incluye

La tabla no tiene filas para funciones que no comprobamos en los demás proyectos. En la página de un
vídeo, sousvide también tiene capítulos, subtítulos y transcripción, comentarios para leer, segmentos
de SponsorBlock con botón para saltarlos y un recuento estimado de «no me gusta» de Return YouTube
Dislike; consulta [ver vídeos](/es/docs/use/watching). Las emisiones en directo se reproducen con hasta 12
horas de retroceso, y los shorts tienen su propia pestaña en el canal y su propio filtro de búsqueda.

### Yattee y Materialious

**Yattee** es un reproductor nativo para iOS/tvOS/macOS. No tiene columna propia; se menciona porque
cubre huecos en las plataformas de Apple que ni Invidious ni Piped cubren por sí solos. Esta nota
describe la beta actual de Yattee 2 (2.0.0-beta.270,
ago. 2026, vía TestFlight) y no la última versión estable (v1.5.1, ene. 2024). Yattee 2 sigue
funcionando con instancias de Invidious y de Piped (las notas de sus betas corrigen la búsqueda y
los subtítulos de Invidious y los streams de Piped), y añade Yattee Server, un backend autoalojado
basado en yt-dlp que admite más de 1000 sitios.

**Materialious** es un front-end de Material Design para Invidious con su propio sistema de cuentas
opcional, compatibilidad con Android TV y versiones frecuentes (v1.18.8, oct. 2026). Se incluye porque
añade apps nativas en varias plataformas y sincronización con cifrado E2E sobre un backend de
Invidious.

## Por qué creamos sousvide

Hay muchos front-ends de YouTube, y hemos usado la mayoría. Creamos otro porque:

1. **Ninguno tiene el conjunto de funciones que queríamos.** Queríamos un único servidor autoalojado
   que comparta toda la casa, con cuentas personales, el historial de YouTube importado, un feed de
   inicio que sea algo más que una lista cronológica y una reproducción en la que el navegador nunca
   contacte con Google. Cada una de las opciones de abajo cubre parte de eso; ninguna lo cubre todo.
2. **Incluso las opciones más recientes se sienten anticuadas.** Sus interfaces, su reproducción y su
   despliegue van por detrás de lo que permiten los estándares web actuales y el YouTube de hoy.
   sousvide usa DASH y SABR adaptativos con DVR en directo, gestiona los PO tokens en el servidor,
   renderiza sus páginas en el servidor y se distribuye como un solo contenedor con un solo
   archivo SQLite.
3. **Crear buen software se ha abaratado.** Las herramientas de desarrollo modernas permiten que un
   solo ingeniero con experiencia construya un producto completo y bien probado, y que lo mantenga con
   criterio propio: una dirección clara en lugar de todas las opciones para todo el mundo.
4. **Lo usamos a diario.** sousvide funciona en nuestro propio servidor. Lo que nos molesta se arregla,
   y las funciones se ganan su sitio a base de usarse.
5. **Ningún otro servicio que mantener.** Un proceso y un archivo de base de datos, sin base de datos,
   caché ni cola externas a su lado.

sousvide es joven: anterior a la 1.0 y todavía sin app móvil.

## Fuentes

Todas consultadas el 2026-10-04, salvo los detalles de despliegue, feed, importación, historial y
acceso de Invidious y Piped, que se comprobaron con su código fuente el 2026-11-21. Las afirmaciones
sobre sousvide proceden de su propio código y de la [referencia de la API](/es/docs/reference/api), a fecha de 2026-11-21.

- [README de Invidious](https://github.com/iv-org/invidious)
- [Documentación de la API de Invidious](https://docs.invidious.io/api/)
- [README de invidious-companion](https://github.com/iv-org/invidious-companion)
- [README de Piped](https://github.com/TeamPiped/Piped)
- [Instalación de Invidious](https://github.com/iv-org/documentation/blob/master/docs/installation.md)
- [Configuración de Invidious](https://github.com/iv-org/invidious/blob/master/config/config.example.yml)
- [Plantillas de Docker de Piped](https://github.com/TeamPiped/Piped-Docker/tree/main/template)
- [Autoalojamiento de Piped](https://docs.piped.video/docs/self-hosting/)
- [README de FreeTube](https://github.com/FreeTubeApp/FreeTube)
- [README de NewPipe](https://github.com/TeamNewPipe/NewPipe)
- [README de Grayjay Android](https://github.com/futo-org/grayjay-android) (réplica de solo lectura)
- [Grayjay Desktop](https://github.com/futo-org/Grayjay.Desktop) (réplica de solo lectura)
- [Licencia de Grayjay](https://github.com/futo-org/grayjay-android/blob/master/LICENSE.md) (Source First License 1.1)
- [README de Materialious](https://github.com/Materialious/Materialious)
- [README de Yattee](https://github.com/yattee/yattee)
- [Versiones de Yattee](https://github.com/yattee/yattee/releases) (2.0.0-beta.270, 2026-08-23)
- [Yattee Server](https://github.com/yattee/yattee-server)
