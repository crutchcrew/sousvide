---
title: Documentación de sousvide
sidebarLabel: Introducción
description: Qué es sousvide, qué puede hacer hoy y por dónde empezar a instalarlo, configurarlo y ejecutarlo.
---

sousvide es un front-end de YouTube autoalojado y multiusuario. Tu servidor obtiene los metadatos de
YouTube y retransmite el vídeo al navegador, así que el navegador nunca contacta con Google. Las
cuentas, las suscripciones, el historial de reproducción y las listas de reproducción viven en un
único archivo SQLite que te pertenece.

## Qué hace

- Cuentas con inicio de sesión, invitaciones y navegación anónima opcional.
- Un feed de inicio con vídeos populares no vistos de tus suscripciones, mezclados con
  recomendaciones, y un feed de subidas recientes.
- Suscripciones a canales e importaciones desde Google Takeout, TubeHaus, Invidious, NewPipe, FreeTube y OPML.
- Búsqueda en YouTube y páginas de canal con vídeos, shorts, directos, listas de reproducción y
  publicaciones.
- Reproducción adaptativa, directos con ventana DVR, capítulos, subtítulos y transcripción,
  comentarios, SponsorBlock, AirPlay e imagen en imagen cuando el navegador los admite.
- Historial de reproducción, me gusta, Watch Later, listas de reproducción y una cola de
  reproducción.
- Una API documentada y una API opcional compatible con Invidious para que las
  [apps existentes](use/apps.md) puedan conectarse.
- Alojamiento con Docker, copias de seguridad de la base de datos, métricas de Prometheus y
  comprobaciones de estado.

Es pre-1.0 y prioriza la web. Puede haber cambios incompatibles, y la
[API](reference/api.md) está documentada pero todavía no tiene versiones. Por ahora, la interfaz
de la app solo está en inglés; la documentación traducida mantiene los nombres de los botones y los
menús tal como aparecen en pantalla.
Consulta la [comparación con otros front-ends](https://sousvide.crutchcrew.org/es/compare/).

## Cómo funciona

El navegador solo habla con tu servidor de sousvide. El servidor pide a YouTube la información y los
streams del vídeo y luego retransmite al navegador los segmentos de vídeo y las miniaturas. Los
tokens de reproducción que exige YouTube se generan en el servidor. Como todas las peticiones a
Google salen de tu servidor, su dirección IP importa: consulta
[conectividad con YouTube](troubleshooting/connectivity.md).

## Por dónde empezar

- Si eres nuevo: la [guía rápida](getting-started/quick-start.md) pone en marcha una instancia con
  Docker Compose, y los [requisitos](getting-started/requirements.md) enumeran lo que debes prever.
- Instalación: [Docker y Compose](install/docker.md), [desde el código fuente](install/source.md) o
  [detrás de un reverse proxy](install/reverse-proxy.md).
- Configuración: [acceso y cuentas](configure/access.md), la lista de comprobación para una
  [instancia pública](configure/public-instance.md) y las
  [variables de entorno](reference/environment-variables.md).
- Operación: [monitorización](operate/monitoring.md), [copias de seguridad](operate/backups.md),
  [actualizaciones](operate/upgrades.md) y [límites](operate/limits.md).
- Uso: [ver vídeos](use/watching.md), [suscripciones](use/subscriptions.md),
  [biblioteca](use/library.md), [ajustes](use/settings.md) y [apps](use/apps.md).
- Algo se ha roto: solución de problemas de [reproducción](troubleshooting/playback.md) y de
  [conectividad con YouTube](troubleshooting/connectivity.md).
- Si usas un asistente de IA: [Agent Skills](ai/skills.md) y [llms.txt](ai/llms-txt.md).

## Licencia y código fuente

sousvide se publica bajo la licencia [AGPL-3.0](https://github.com/crutchcrew/sousvide/blob/main/LICENSE). Una instancia debe ofrecer su código fuente
correspondiente a quienes la usan a través de la red. El enlace al código fuente del pie de página
cumple esa oferta para la versión distribuida. Si modificas la aplicación, pon a disposición el
código fuente de la versión que ejecutas a través de ese enlace.
