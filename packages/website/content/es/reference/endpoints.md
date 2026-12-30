---
title: Endpoints
description: Los endpoints de estado, métricas, documentación y llms.txt que expone una instancia, y quién puede acceder a ellos.
---

Estos endpoints están pensados para operadores, monitorización y herramientas. No son una API
pública estable.

| Ruta                          | Propósito                                                                  | Acceso                                                        |
| ----------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `/healthz`                    | Comprobación de actividad que usa la comprobación de estado del contenedor | Siempre abierto, incluso en modo privado                      |
| `/readyz`                     | Comprobación de disponibilidad                                             | Siempre abierto; detalles con el token de métricas            |
| `/metrics`                    | Métricas de Prometheus                                                     | Bearer `SOUSVIDE_METRICS_TOKEN`; 404 sin token en producción  |
| `/docs`                       | La documentación de la versión que ejecuta la instancia                    | Administración; todo el mundo con `SOUSVIDE_PUBLIC_DOCS=true` |
| `/docs/<page>.md`             | Una página de documentación en Markdown                                    | Igual que `/docs`                                             |
| `/llms.txt`, `/llms-full.txt` | Índice de la documentación y texto completo para modelos de lenguaje       | Igual que `/docs`                                             |

## /healthz

`GET /healthz` devuelve `200` con `ok v<version>` cuando se puede acceder a la base de datos, y `503`
con `error v<version>` en caso contrario. La imagen de Docker lo comprueba cada 30 segundos.

## /readyz

`GET /readyz` devuelve `200` cuando la base de datos, las migraciones, los circuitos upstream y el
generador de tokens de reproducción están listos, o `503` cuando alguno está degradado. Sin token, el
cuerpo es solo `ok` o `degraded`. Con `Authorization: Bearer <SOUSVIDE_METRICS_TOKEN>` devuelve JSON
con `status` y un objeto `checks` (`database`, `migrations`, `upstreams`, `minter`). Las respuestas
nunca se almacenan en caché.

## /metrics

`GET /metrics` sirve métricas de texto de Prometheus. Con `SOUSVIDE_METRICS_TOKEN` configurado, envía
`Authorization: Bearer <token>`. Sin token, en producción devuelve `404`; fuera de producción solo
pueden hacer scraping las peticiones directas por loopback sin cabeceras de reenvío. Consulta
[monitorización](../operate/monitoring.md) para ver una tarea de scraping, el panel de Grafana y las
alertas.

## /docs

Cada instancia sirve en `/docs` la documentación de la versión que ejecuta. Las páginas se incluyen
en tiempo de compilación, así que siempre coinciden con la versión en ejecución.

- La administración siempre puede abrir `/docs`.
- Con `SOUSVIDE_PUBLIC_DOCS=true`, puede todo el mundo, incluidos los visitantes sin sesión iniciada
  y las instancias en modo de acceso privado.
- En caso contrario, los visitantes sin sesión iniciada se redirigen al inicio de sesión (los
  archivos Markdown, de búsqueda y `llms` responden 401 en su lugar), y los usuarios con sesión
  iniciada que no son administradores reciben un 404. Esto también se aplica en el modo de acceso
  público.

Añade `.md` a la ruta de una página para obtener su código Markdown, por ejemplo
`/docs/install/docker.md`. Una instancia muestra su documentación en el
idioma de la interfaz; las páginas sin traducción aparecen en inglés.

## /llms.txt y /llms-full.txt

`/llms.txt` enumera las páginas de la documentación con una descripción de una línea para cada una.
`/llms-full.txt` contiene todas las páginas en un solo archivo. Ambos siguen la convención
[llms.txt](https://llmstxt.org/) y tienen las mismas reglas de acceso que `/docs`. Consulta
[llms.txt](../ai/llms-txt.md).
