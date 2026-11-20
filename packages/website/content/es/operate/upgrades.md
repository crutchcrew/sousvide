---
title: Actualizaciones
description: Haz una copia de seguridad, actualiza la imagen o la copia del código y vuelve atrás si una actualización falla.
---

## Antes de actualizar

Lee las notas de la versión de destino en la [página de GitHub Releases](https://github.com/crutchcrew/sousvide/releases) y haz primero una copia de seguridad coherente de los datos, las claves y la configuración.
Anota la versión que ejecutas ahora (ver más abajo). Antes de la v1, una versión puede cambiar el esquema de formas que exijan
una base de datos nueva y volver a importar Takeout; no des por hecho que todas las versiones admiten una actualización in situ.

### Comprueba la versión en ejecución

- `GET /healthz` responde `ok v<version>`.
- El enlace al código fuente del pie de página dice «Release v<version> and source code». Los usuarios con sesión iniciada lo encuentran al final de la barra lateral.
- Para la etiqueta de la imagen, ejecuta `docker compose images sousvide` o `docker inspect --format '{{.Config.Image}}' sousvide`.

## Actualiza

Con Compose, actualiza `SOUSVIDE_VERSION` en el `.env` de la raíz a la etiqueta de la versión elegida
sin `v` y después:

```sh
docker compose pull sousvide
docker compose up -d sousvide
docker compose logs --tail 100 sousvide
```

Las migraciones se ejecutan al arrancar. Con
`docker run`, descarga `ghcr.io/crutchcrew/sousvide:<version>`, detén y elimina el contenedor antiguo y
vuelve a crearlo con el mismo volumen y el mismo entorno siguiendo la [guía de Docker](../install/docker.md). No elimines
el volumen de datos. Desde el código fuente, haz checkout de la versión, instala con la versión fijada de Bun, vuelve a compilar
y reinicia siguiendo la [guía del código fuente](../install/source.md).

## Verifica

1. Espera a que el contenedor indique `healthy`: `docker compose ps sousvide` con Compose, o
   `docker inspect --format '{{.State.Health.Status}}' sousvide` con `docker run`.
2. Comprueba que `curl --fail http://localhost:7676/healthz` muestra la nueva versión y que `curl --fail http://localhost:7676/readyz` devuelve 200.
3. Lee los logs de arranque en busca de errores y después inicia sesión y abre tus suscripciones y tu historial.

## Vuelve atrás

Si una actualización falla después de modificar la base de datos, restaura la copia de seguridad previa a la actualización (consulta [restauración](backups.md#restauración)) y vuelve a poner `SOUSVIDE_VERSION`
en la etiqueta anterior antes de arrancar. Ejecutar una imagen más antigua contra una base de datos migrada no es una forma fiable de volver atrás.
