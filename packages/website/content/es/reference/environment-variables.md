---
title: Variables de entorno
description: Todas las variables que lee el servidor, con sus valores predeterminados y cuándo conviene cambiarlas.
---

Define las variables de entorno en el proceso del servidor y luego reinícialo. Las instalaciones desde
el código fuente pueden usar `packages/app/.env`; los contenedores necesitan las variables en el
`environment` del servicio de Compose o en las opciones `--env` de Docker. El `.env` de Compose de la
raíz aporta las sustituciones para
[compose.yaml](https://github.com/crutchcrew/sousvide/blob/main/compose.yaml); añadir ahí una variable
no la pasa al contenedor a menos que el servicio la referencie.

Las tablas siguientes cubren todas las variables que lee
[`config.ts`](https://github.com/crutchcrew/sousvide/blob/main/packages/app/src/server/config.ts). Los
valores predeterminados son los de las instalaciones desde el código fuente, salvo que se indique un
valor distinto para la imagen. Los valores vacíos cuentan como no definidos. Una configuración no
válida detiene el arranque en producción; fuera de producción registra una advertencia y recurre a los
valores predeterminados para las variables no válidas. Las rutas son relativas al directorio de trabajo
del proceso, salvo que sean absolutas.

## Almacenamiento y ejecución

| Variable                     | Valor predeterminado                                                           | Propósito y cuándo cambiarla                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_DATABASE_PATH`     | `sousvide.db`; imagen: `/data/sousvide.db`                                     | Archivo SQLite. Cámbiala para poner la base de datos en almacenamiento persistente. Mantén sus archivos WAL y SHM junto a él.                                                                                                                                                                                                                                                                                                                                       |
| `SOUSVIDE_MIGRATIONS_PATH`   | `src/db/migrations`; imagen: `/app/packages/app/src/db/migrations`             | Directorio de migraciones. Cámbiala solo si mueves los archivos de migración incluidos.                                                                                                                                                                                                                                                                                                                                                                             |
| `SOUSVIDE_DATA_DIR`          | Directorio que contiene `SOUSVIDE_DATABASE_PATH` (`.` de forma predeterminada) | Datos de la aplicación, incluido el `auth-secret` generado. Cámbiala para reubicar esos datos; crea antes un directorio con permisos de escritura.                                                                                                                                                                                                                                                                                                                  |
| `SOUSVIDE_BACKUP_DIR`        | `<database directory>/backups`                                                 | Las copias de la base de datos se hacen aproximadamente cada 24 horas (con una variación aleatoria de ±10 %) mientras el servidor está en marcha; la primera se hace un minuto después del arranque si no existe ninguna copia, o cuando la más reciente tiene 24 horas. No incluyen la clave de firma; haz copia de seguridad de `SOUSVIDE_DATA_DIR` por separado. Cámbiala para usar un almacenamiento de copias aparte; es independiente de `SOUSVIDE_DATA_DIR`. |
| `SOUSVIDE_IMAGE_CACHE_DIR`   | `<SOUSVIDE_DATA_DIR>/image-cache`                                              | Dónde se guardan en caché en disco las miniaturas transformadas, para que cada una se descargue y se vuelva a codificar una sola vez. Sobrevive a los reinicios; se puede borrar sin problema. Cámbiala para poner la caché en otro almacenamiento; crea antes un directorio con permisos de escritura.                                                                                                                                                             |
| `SOUSVIDE_IMAGE_CACHE_BYTES` | `536870912` (512 MiB)                                                          | Límite de tamaño de esa caché en bytes, un entero positivo. Primero se eliminan las miniaturas usadas hace más tiempo. Súbelo para bibliotecas grandes; bájalo en discos pequeños.                                                                                                                                                                                                                                                                                  |
| `SOUSVIDE_HOST`              | Sin definir; imagen: `0.0.0.0`                                                 | Dirección en la que escuchar. La imagen escucha en todas las interfaces; desde el código fuente, el servidor escucha en `localhost` salvo que se defina esta variable.                                                                                                                                                                                                                                                                                              |
| `SOUSVIDE_PORT`              | Sin definir en la configuración; servidor e imagen: `7676`                     | Puerto de escucha, entero entre 1 y 65535. Cámbiala para usar otro puerto local; actualiza también la asignación de puertos y las comprobaciones de estado.                                                                                                                                                                                                                                                                                                         |
| `NODE_ENV`                   | Sin definir; imagen: `production`                                              | `production` hace que una configuración no válida sea fatal. Defínela para ejecuciones en producción desde el código fuente; también controla el acceso a las métricas.                                                                                                                                                                                                                                                                                             |

La imagen se enlaza a `0.0.0.0`; define `SOUSVIDE_HOST=127.0.0.1` para un servidor desde el código
fuente que solo deba aceptar conexiones locales.

## Acceso y autenticación

| Variable                        | Valor predeterminado | Propósito y cuándo cambiarla                                                                                                                                                                                                                                                                                                         |
| ------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SOUSVIDE_ACCESS`               | `private`            | `private` exige iniciar sesión; `public` permite navegar y reproducir de forma anónima. Cámbiala solo si de verdad quieres dar servicio a usuarios anónimos.                                                                                                                                                                         |
| `SOUSVIDE_REGISTRATION`         | `invite`             | `open`, `invite` o `closed`. Elige quién puede crear cuentas después del primer administrador.                                                                                                                                                                                                                                       |
| `SOUSVIDE_ENABLE_INVIDIOUS_API` | `off`                | Opcional (`on`/`off`): sirve la API `/api/v1/*` compatible con Invidious para Yattee, FreeTube y Materialious. Desactivada, devuelve un 404 en JSON. Las rutas de medios firmadas funcionan en ambos casos. Consulta [API compatible con Invidious](#api-compatible-con-invidious).                                                  |
| `SOUSVIDE_PUBLIC_DOCS`          | `false`              | `true` sirve `/docs`, `/llms.txt` y `/llms-full.txt` a todo el mundo, incluidos los visitantes sin sesión iniciada en una instancia privada. Si no, solo los administradores pueden leerlos.                                                                                                                                         |
| `SOUSVIDE_AUTH_SECRETS`         | Lista vacía          | Secretos de firma separados por comas, cada uno de al menos 32 caracteres. Sin definir, se genera y se guarda `SOUSVIDE_DATA_DIR/auth-secret`. Defínela para gestionar tú los secretos o rotarlos: el primero firma y todos verifican. Al rotar, conserva el secreto existente si los tokens existentes deben seguir siendo válidos. |

Consulta [acceso y cuentas](../configure/access.md) para configurar la primera cuenta, las invitaciones
y los comandos de recuperación, y [endpoints](endpoints.md#docs) para saber quién puede leer la
documentación. Mantén en privado los secretos de firma; las copias de seguridad de la base de datos no
incluyen `SOUSVIDE_DATA_DIR/auth-secret`, así que haz copia tanto de la base de datos como del
directorio de datos completo.

## URL pública, proxies y HTTPS

| Variable                           | Valor predeterminado | Propósito y cuándo cambiarla                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_PUBLIC_ORIGIN`           | Sin definir          | URL exacta que ve el navegador, con el esquema y el puerto si no es el predeterminado. Obligatoria detrás de un reverse proxy, porque los envíos de formularios se comprueban contra ella. También es el origen de los enlaces absolutos de `/llms.txt`, `/llms-full.txt` y las páginas Markdown bajo `/docs`, así que defínela siempre que se acceda a la instancia con otro nombre. Usa un origen sin ruta ni barra final. |
| `SOUSVIDE_TRUST_PROXY`             | Lista vacía          | IP o CIDR de proxies separados por comas, IPv4 o IPv6. Solo los pares conectados que aparezcan en la lista pueden aportar direcciones `X-Forwarded-For` de confianza para los límites. Defínela con la dirección de tu proxy; no confíes en clientes ajenos.                                                                                                                                                                 |
| `SOUSVIDE_TLS_CERT_PATH`           | Sin definir          | Cadena de certificados PEM para el HTTPS integrado. Defínela junto con `SOUSVIDE_TLS_KEY_PATH` solo si la app termina el TLS. Ambos archivos deben poder leerse al arrancar; reinicia después de cada renovación.                                                                                                                                                                                                            |
| `SOUSVIDE_TLS_KEY_PATH`            | Sin definir          | Clave privada PEM para el HTTPS integrado. Defínela junto con `SOUSVIDE_TLS_CERT_PATH`.                                                                                                                                                                                                                                                                                                                                      |
| `SOUSVIDE_HTTP_REDIRECT_PORT`      | Sin definir          | Listener opcional en HTTP plano que devuelve redirecciones 308 a `SOUSVIDE_PUBLIC_ORIGIN`. Requiere el TLS integrado, un origen público `https:` y un puerto distinto de `SOUSVIDE_PORT`; rango de 1 a 65535.                                                                                                                                                                                                                |
| `SOUSVIDE_HSTS`                    | `on`                 | Envía Strict-Transport-Security en HTTPS (TLS integrado o un origen público HTTPS). Ponla en `off` si tu proxy ya lo envía.                                                                                                                                                                                                                                                                                                  |
| `SOUSVIDE_HSTS_MAX_AGE`            | `31536000`           | Duración de HSTS en segundos, un año de forma predeterminada; no negativa. Cámbiala para ajustar durante cuánto tiempo los navegadores exigen HTTPS.                                                                                                                                                                                                                                                                         |
| `SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS` | `false`              | Ponla en `true` para añadir `includeSubDomains`, solo si todos los subdominios usan HTTPS.                                                                                                                                                                                                                                                                                                                                   |

Consulta [reverse proxies y HTTPS](../install/reverse-proxy.md) para ver ejemplos de despliegue
completos.

## Anuncio en la red local (Bonjour)

| Variable                  | Valor predeterminado | Para qué sirve y cuándo cambiarla                                                                                                                                                                |
| ------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SOUSVIDE_ENABLE_BONJOUR` | `off`                | Anuncia la instancia mediante mDNS sobre IPv4. Usa `on` solo con un `SOUSVIDE_PUBLIC_ORIGIN` HTTP(S) accesible desde la red local. La entrada TXT normalizada `origin=` debe caber en 255 bytes. |
| `SOUSVIDE_BONJOUR_NAME`   | `sousvide`           | Nombre anunciado en la red local, de 1 a 63 bytes UTF-8. Los puntos y caracteres de control no se admiten, incluso con Bonjour desactivado.                                                      |

## Límites y monitorización

| Variable                        | Valor predeterminado   | Propósito y cuándo cambiarla                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_PROXY_DAILY_BYTES`    | `53687091200` (50 GiB) | Entero positivo: bytes de vídeo retransmitidos por usuario, o por IP sin sesión iniciada, por día UTC. Cámbiala para ajustarla a tu presupuesto de ancho de banda. Los contadores se ponen a cero al reiniciar.                                                                                                                                                           |
| `SOUSVIDE_PASSWORD_CONCURRENCY` | `2`                    | Entero positivo: hashes y comprobaciones de contraseña (inicio de sesión, registro, cambio de contraseña) que se ejecutan a la vez. Cada uno ocupa unos 64 MiB, así que una ráfaga de inicios de sesión no puede agotar la memoria; los intentos adicionales esperan y, a partir de 32 en espera, reciben un 503 con `Retry-After`. Súbela en hosts con memoria de sobra. |
| `SOUSVIDE_METRICS_TOKEN`        | Sin definir            | Al menos 32 caracteres. Habilita el acceso con bearer token a `/metrics` y a las comprobaciones detalladas de `/readyz`. Obligatoria para las métricas en producción; sin definir, significa 404 en producción y acceso solo por loopback fuera de producción.                                                                                                            |
| `SOUSVIDE_CANARY_WEBHOOK_URL`   | Sin definir            | URL opcional. Cuando una comprobación canary cambia de estado, el canary horario envía por POST un informe JSON (`check`, `reason`, `at`, `sample`) a esa URL.                                                                                                                                                                                                            |

Consulta [límites de frecuencia y tamaño](../operate/limits.md), [monitorización](../operate/monitoring.md),
[copias de seguridad](../operate/backups.md) y [actualizaciones](../operate/upgrades.md).

## Proxy de salida para YouTube

| Variable                            | Valor predeterminado | Propósito y cuándo cambiarla                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_YOUTUBE_PROXY`            | Sin definir          | URL absoluta `http://` de un proxy HTTP compatible con CONNECT, sin credenciales, por ejemplo `http://proxy:3128`. Todas las peticiones a hosts de Google y YouTube salen por él. SponsorBlock, Return YouTube Dislike y la descarga de la AiSList siguen siendo directas. Sin definir, la conexión es directa.                                                                                                                             |
| `SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL` | Sin definir          | URL absoluta `http://` o `https://`, sin credenciales, a la que sousvide envía un POST para obtener una nueva dirección cuando YouTube muestra la comprobación antibots, o rechaza una búsqueda cuando nadie ha abierto ni reproducido un vídeo durante 15 minutos. Requiere `SOUSVIDE_YOUTUBE_PROXY`. Con al menos 60 segundos de separación y como máximo tres en 30 minutos. Defínela solo para un proxy que pueda cambiar de dirección. |

La mayoría de las instalaciones no necesita ninguna de las dos. Un error en cualquiera de ellas detiene sousvide al arrancar, también fuera de producción: no recurre a una conexión directa. Consulta [funcionar en una dirección de la nube](../troubleshooting/connectivity.md#funcionar-en-una-dirección-de-la-nube) para saber qué debe hacer el proxy y qué hace la rotación.

## SponsorBlock

| Variable                    | Valor predeterminado       | Propósito y cuándo cambiarla                                                                                                                                                                                                                                        |
| --------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_SPONSORBLOCK_URL` | `https://sponsor.ajay.app` | URL base del servidor de SponsorBlock que proporciona los segmentos. Apúntala a tu propio mirror, o déjala vacía para desactivar la función: la instancia deja entonces de hacer peticiones y la sección de SponsorBlock desaparece de los ajustes del reproductor. |

Es el servidor quien consulta los segmentos; los navegadores nunca contactan con SponsorBlock. Solo los
cuatro primeros caracteres hexadecimales del SHA-256 del ID del vídeo salen del servidor, sin datos de
usuario, y no se envía nada de vuelta. Los datos de SponsorBlock tienen licencia
[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), que se reconoce en los ajustes
del reproductor.

## «No me gusta» de YouTube

| Variable                                 | Valor predeterminado                                | Propósito y cuándo cambiarla                                                                                                                                                                                                                |
| ---------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_YOUTUBE_DISLIKES_ENABLED`      | `true`                                              | `true` o `false`. Ponla en `false` para desactivar los recuentos de «no me gusta»: la instancia no contacta nunca con la fuente de esos datos y el ajuste Show dislikes desaparece de los ajustes de la cuenta.                             |
| `SOUSVIDE_YOUTUBE_DISLIKES_URL_OVERRIDE` | Sin definir (`https://returnyoutubedislikeapi.com`) | URL base de un servidor que responde a `/votes?videoId=` en el formato de Return YouTube Dislike, como un proxy con caché que gestiones tú. Sin definir, se usa la API de Return YouTube Dislike. Una URL `http(s)` sin query ni fragmento. |

Es el servidor quien consulta los recuentos; los navegadores nunca contactan con la fuente de los
«no me gusta». Solo sale del servidor el ID del vídeo, sin datos de usuario. Los recuentos son
estimaciones de [Return YouTube Dislike](https://returnyoutubedislike.com), y el botón de «no me gusta»
sigue funcionando como valoración sin ellos.

## Filtro AiSList

| Variable                  | Valor predeterminado                                                                           | Propósito y cuándo cambiarla                                                                                                                                                                                                                        |
| ------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_ENABLE_AISLIST` | `on`                                                                                           | `on` u `off`. Desactivada, la instancia no descarga la lista ni filtra las recomendaciones. Activada, cada usuario puede desactivar el filtro para sí mismo en Settings → Recommendations.                                                          |
| `SOUSVIDE_AISLIST_URL`    | `https://raw.githubusercontent.com/crutchcrew/sousvide/main/packages/aislist/data/aislist.csv` | URL de la lista de canales, un CSV con la cabecera `handle,channelId`. Apúntala a tu propia copia si quieres mantener la lista tú mismo. Si la descarga falla cuando la instancia todavía no tiene lista, parte de la copia incluida en la versión. |

[AiSList](https://github.com/Override92/AiSList) es una lista comunitaria de canales de YouTube que,
según se ha confirmado, publican contenido generado por IA. El filtro mantiene esos canales fuera solo
de las recomendaciones: el feed de inicio, los vídeos relacionados, `GET /api/v1/popular` y
`GET /api/v1/trending`, y la parte `related` de `GET /api/watch/:id` y `recommendedVideos` de
`GET /api/v1/videos/:id`. Tus suscripciones, los resultados de búsqueda, las páginas de canal y los
enlaces directos a vídeos nunca se ven afectados. Los usuarios con sesión iniciada pueden desactivar el
filtro para sí mismos con **Hide AI-generated channels** en Settings → Recommendations; las peticiones
sin un usuario con sesión iniciada siguen el ajuste de la instancia.

La instancia descarga la lista aproximadamente una vez al día. La lista del repositorio se actualiza a
diario mediante una pull request. Tiene licencia
[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/): solo para uso no comercial, así que
quienes operan servicios comerciales definen `SOUSVIDE_ENABLE_AISLIST=off`.

## API compatible con Invidious

`SOUSVIDE_ENABLE_INVIDIOUS_API=on` sirve `/api/v1/*` y el manifiesto DASH sin firmar que esperan los
clientes de Invidious. Las rutas de medios firmadas (`/videoplayback`, `/vi`, `/ggpht`, `/sb`,
manifiestos firmados) se sirven independientemente del valor de la variable, porque las usa la API
nativa. Los endpoints están en la [referencia de la API](api.md#api-compatible-con-invidious); la
configuración de los clientes, en [conectar apps](../use/apps.md).

- **Ancho de banda.** El vídeo, HLS/DASH, los subtítulos y las imágenes se retransmiten a través de esta
  instancia para todos los clientes. Prevé ese tráfico; el modo público permite la reproducción anónima
  dentro de los presupuestos existentes del proxy.
- **Inicio de sesión.** Los clientes pueden usar `/login`, autenticación Basic o un token de API
  autorizado en `/authorize_token`. Cambiar la contraseña cierra la sesión de las apps conectadas.
- **Revocación de tokens.** Gestiona y revoca los tokens en Settings → Security → Connected apps. Los
  tokens caducan tras 180 días sin uso; una solicitud de consentimiento puede fijar una caducidad
  absoluta con `expire` (segundos desde la autorización).
- **Limitaciones en modo privado.** Yattee debe usar autenticación Basic, o conectarse a una
  instancia pública. Materialious solo envía credenciales en `auth/*` y no admite Basic, así que sus
  endpoints de lectura fallan en las instancias privadas.
