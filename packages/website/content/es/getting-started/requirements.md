---
title: Requisitos
description: Necesidades de CPU, memoria, disco, arquitectura, entorno de ejecución y red para ejecutar una instancia.
---

Un hogar pequeño necesita 2 núcleos de CPU, 1 GB de RAM y aproximadamente 1 GB de disco por usuario.
Ejecútalo con Docker en un host Linux (`amd64` o `arm64`) con HTTPS saliente por IPv4 hacia YouTube y
sus hosts de contenido multimedia. A continuación, los detalles y el razonamiento.

- **CPU:** empieza con dos núcleos de CPU para un hogar pequeño. Los vídeos se retransmiten sin
  transcodificar; aun así, las importaciones, las actualizaciones de metadatos y el procesamiento de
  imágenes consumen CPU. Es una estimación de planificación, no un mínimo medido.
- **RAM:** reserva 1 GB para una instancia pequeña, y 2 GB o más si compilas desde el código fuente o
  haces importaciones grandes. Los metadatos se almacenan en caché en memoria, así que el consumo
  crece con la actividad. Son estimaciones iniciales; monitoriza tu carga de trabajo antes de
  aumentar el número de usuarios.
- **Disco:** reserva 1 GB de datos de la aplicación por usuario como presupuesto inicial, más espacio
  para la imagen o la copia del código fuente y sus dependencias. Esto supone unos 10 000 vídeos
  distintos por usuario: aproximadamente 1 KB por vídeo para los metadatos compartidos de vídeos y
  canales y sus índices, unos 200 bytes por entrada de lista de reproducción y otros 50 MB para
  descripciones, JSON de las páginas de reproducción, avatares y eventos del feed. Eso da unos
  60–70 MB de datos vivos. Al presupuestar la base de datos viva, el WAL, hasta 11 copias de
  seguridad diarias/semanales conservadas y el trabajo temporal, la cifra se redondea a 1 GB. Esta
  estimación procede del
  [esquema de la base de datos](https://github.com/crutchcrew/sousvide/tree/main/packages/app/src/server/db/schema) y de la
  [retención de copias de seguridad](https://github.com/crutchcrew/sousvide/blob/main/packages/app/src/server/jobs/backup.ts), no de una prueba de rendimiento. Los vídeos
  compartidos reducen el total; las descripciones largas, las importaciones grandes y las muchas
  suscripciones lo aumentan. Añade hasta 512 MiB por instancia para la caché de miniaturas en el
  directorio de datos; su tamaño y ubicación son ajustes (`SOUSVIDE_IMAGE_CACHE_BYTES`,
  `SOUSVIDE_IMAGE_CACHE_DIR`, consulta la
  [configuración](../reference/environment-variables.md)).
- **Arquitectura:** el flujo de publicación genera imágenes Linux para `amd64` y `arm64`. Usa un host
  Docker que pueda ejecutar contenedores Linux en una de esas arquitecturas. Las compilaciones desde
  el código fuente también necesitan una plataforma compatible con Bun y con las dependencias
  nativas del proyecto.
- **Entorno de ejecución:** los contenedores incluyen Bun. Las compilaciones desde el código fuente
  usan **Bun 1.4.5**, tal como se fija en
  [`package.json`](https://github.com/crutchcrew/sousvide/blob/main/package.json). Se necesita Git para clonar el código fuente. Las instalaciones con Docker
  necesitan Docker Engine y, para Compose, el plugin Docker Compose.
- **Red:** se requiere un DNS que funcione y HTTPS saliente (TCP 443) hacia YouTube y sus hosts de
  contenido multimedia. Permite `youtube.com` y sus subdominios, `*.googlevideo.com` (incluido
  `manifest.googlevideo.com`) y hosts de imágenes como `i.ytimg.com`, `*.ggpht.com` y
  `yt3.googleusercontent.com`.
  La generación de tokens de reproducción también usa endpoints de Google como `www.google.com` y
  `jnn-pa.googleapis.com`. Los nombres de host multimedia varían; si permites solo uno que hayas
  observado, otros vídeos dejarán de funcionar. Reserva ancho de banda suficiente para cada stream
  simultáneo: el servidor recibe cada stream de YouTube y lo envía a quien lo ve.

Los segmentos de vídeo y las miniaturas que pasan por el proxy se transmiten en lugar de guardarse
como un archivo de vídeos. El presupuesto de disco cubre metadatos, datos de usuario y copias de
seguridad; no crece con el tamaño de cada vídeo visto. Mantén privado el directorio de datos: también
contiene la clave de firma generada `auth-secret`.
