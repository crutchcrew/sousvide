---
title: Reverse proxies y HTTPS
sidebarLabel: Reverse proxy
description: Define la URL pública, termina el TLS y reenvía las cabeceras correctas con Caddy, nginx, Traefik o la opción de TLS integrado.
---

Instala sousvide con [Docker o Compose](docker.md) o [desde el código fuente](source.md) y crea la
primera cuenta de administrador mientras el servicio solo sea accesible para ti. Elige uno de los
ejemplos de proxy de abajo o usa el [TLS integrado](#tls-integrado). Sustituye `sousvide.example.com`
por tu dominio, apunta sus registros DNS al servidor y permite el tráfico entrante por los puertos TCP
80 y 443.

## Ajustes de la aplicación

Define `SOUSVIDE_PUBLIC_ORIGIN` con el origen exacto que ve el navegador, con el esquema y el puerto si
no es el predeterminado, sin ruta ni barra final:

```dotenv
SOUSVIDE_PUBLIC_ORIGIN=https://sousvide.example.com
```

Esto es obligatorio detrás de un reverse proxy. Los envíos de formularios y las escrituras de la API se
comprueban contra él; si no, el registro y el inicio de sesión fallan con 403, «Cross-origin request
rejected». Reenviar las cabeceras no sustituye por sí solo a este ajuste. Reinicia o vuelve a crear
sousvide después de cambiar su entorno.

Define `SOUSVIDE_TRUST_PROXY` solo con las IP o CIDR desde los que se conecta el proxy, separados por
comas. Para un proxy que se conecta directamente a una instalación desde el código fuente por el
loopback de IPv4, usa `SOUSVIDE_TRUST_PROXY=127.0.0.1`. Para un proxy en el host que llega al puerto
publicado de Docker, es posible que la app vea en su lugar el gateway del bridge de Docker. Inspecciona
la red del contenedor y usa esa dirección de conexión.

Con Compose, desde el directorio de instalación:

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' "$(docker compose ps -q sousvide)"
```

Con `docker run`:

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' sousvide
```

El ejemplo de Traefik de más abajo da al proxy una dirección fija y solo confía en esa dirección. No
uses nunca `0.0.0.0/0` ni `::/0`. sousvide solo confía en `X-Forwarded-For` cuando viene de un par de
la lista, lee la cadena de derecha a izquierda y se salta los saltos de confianza. Dejar
`SOUSVIDE_TRUST_PROXY` vacío detrás de un proxy hace que los usuarios compartan un único límite de
frecuencia por IP, así que un solo visitante puede impedir a todos los demás iniciar sesión.

El proxy debe conservar `Host` y enviar `X-Forwarded-Proto` y `X-Forwarded-For`. Cada proxy debe añadir
la dirección de su par inmediato o sustituir por esa dirección una cadena entrante que no sea de
confianza. Si hay otro proxy o CDN delante, configura también sus direcciones de confianza en cada
salto. Los ejemplos suponen que el proxy acepta directamente las conexiones de los navegadores.

Deja sin definir `SOUSVIDE_TLS_CERT_PATH`, `SOUSVIDE_TLS_KEY_PATH` y `SOUSVIDE_HTTP_REDIRECT_PORT`
cuando el proxy termina el TLS. sousvide funciona en modo HTTPS cuando sirve él mismo el TLS o cuando
`SOUSVIDE_PUBLIC_ORIGIN` empieza por `https:`, así que un proxy que termina el TLS y habla HTTP plano
con sousvide también lo obtiene. En modo HTTPS, las cookies de inicio de sesión son `Secure` y se
llaman `__Host-at` y `__Host-rt`, se envía HSTS salvo que `SOUSVIDE_HSTS=off`, y se añade
`upgrade-insecure-requests` a las respuestas que llevan una Content Security Policy. Si no, las cookies
se llaman `at` y `rt`, sin estas protecciones. Si tu proxy ya añade HSTS, define `SOUSVIDE_HSTS=off`
en sousvide para evitar cabeceras duplicadas. Mantén privado el puerto 7676: publícalo en loopback para
un proxy en el host, o usa una red de Docker compartida sin publicarlo para un proxy en contenedor.

## Subidas y streams de vídeo

Permite cuerpos de petición de **256 MB** (268.435.456 bytes, o 256 MiB) en `/api/imports/` para las
importaciones de Google Takeout. Permite 3 MiB en `/api/account/avatar` para el archivo de avatar de
2 MiB más el encapsulado. Mantén límites menores en el resto. Estos son los topes del proxy; sousvide
sigue aplicando sus propios límites, entre ellos 200 MiB para las subidas de historial, de exportación
de archivos y de Takeout, y límites menores para otros formatos de importación.

Las respuestas de vídeo a través de `/player/proxy` pueden permanecer abiertas durante minutos. Usa un
tiempo de espera de lectura del upstream largo, por ejemplo 300 segundos entre lecturas, y transmite
las respuestas en streaming sin almacenar en búfer el vídeo entero. Evita un tiempo de espera corto
sobre la duración total de la respuesta; las emisiones en directo pueden durar mucho más.

No definas la misma directiva dos veces al incluir un fragmento compartido. Comprueba lo que ya
contiene el fragmento antes de añadir cabeceras, límites de cuerpo o tiempos de espera. En nginx,
repetir una directiva como `proxy_read_timeout` en el mismo ámbito de configuración puede impedir el
arranque. El límite de cuerpo de un location puede sobrescribir a propósito un límite heredado del
server, como en el ejemplo de abajo.

## Compresión de respuestas

sousvide comprime con gzip sus propias respuestas HTML, JSON y de texto cuando el navegador acepta
gzip, y deja tal cual el vídeo, las imágenes y las respuestas ya codificadas. Detrás de un proxy, deja
que comprima solo uno de los dos. Si tu proxy comprime las respuestas, elimina la cabecera
`Accept-Encoding` del navegador en la petición que reenvía a sousvide. sousvide envía entonces cuerpos
sin comprimir y el proxy los comprime una sola vez, con brotli o zstd si los ofrece. Olvidarlo no
rompe las páginas, ya que los proxies se saltan las respuestas que ya llevan `Content-Encoding`, pero
entonces el trabajo se hace dentro del único event loop de sousvide y los mejores códecs del proxy se
quedan sin usar.

Limita la compresión del proxy a los tipos de texto y JSON para que el vídeo de `/player/proxy` y las
miniaturas de `/_image` pasen sin tocarse.

- nginx: añade `proxy_set_header Accept-Encoding "";` junto a las demás líneas `proxy_set_header` del
  server HTTPS y activa `gzip on;`, `gzip_vary on;` y una lista `gzip_types` con tipos de texto y JSON.
  El `gzip_types` predeterminado ya excluye el vídeo y las imágenes.
- Caddy: añade `header_up -Accept-Encoding` dentro de `reverse_proxy` y una directiva
  `encode zstd gzip` en el bloque del sitio. `encode` solo comprime tipos de texto de forma
  predeterminada.
- Traefik: asocia un middleware `compress` con `includedcontenttypes` que enumere `text/html`,
  `text/css`, `application/javascript` y `application/json`, y un middleware `headers` con
  `customrequestheaders.Accept-Encoding=` (un valor vacío elimina la cabecera).

Si el proxy no comprime, no cambies nada: sousvide comprime y el proxy deja pasar el cuerpo en gzip.

## Caddy

Este ejemplo de Caddy 2 se ejecuta en el host y llega a sousvide en `127.0.0.1:7676`. Caddy obtiene y
renueva los certificados y redirige HTTP a HTTPS automáticamente. Guárdalo como `/etc/caddy/Caddyfile`:

```caddyfile
(sousvide_upstream) {
    reverse_proxy 127.0.0.1:7676 {
        transport http {
            read_timeout 300s
        }
    }
}

sousvide.example.com {
    handle /api/imports/* {
        request_body {
            max_size 268435456
        }
        import sousvide_upstream
    }

    handle /api/account/avatar {
        request_body {
            max_size 3145728
        }
        import sousvide_upstream
    }

    handle {
        request_body {
            max_size 1048576
        }
        import sousvide_upstream
    }
}
```

Caddy conserva `Host` y aporta las cabeceras de reenvío de forma predeterminada; aquí no hacen falta
directivas `header_up` adicionales. El fragmento compartido se importa una vez por cada handler
exclusivo. Consulta en la documentación de Caddy los
[valores predeterminados y tiempos de espera del proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)
y los [límites del cuerpo de la petición](https://caddyserver.com/docs/caddyfile/directives/request_body).

Valida y recarga:

```sh
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

## nginx

Este sitio se ejecuta en el host y termina el TLS en nginx. Obtén primero un certificado, por ejemplo
con el desafío DNS de Certbot. Para HTTP-01, activa al principio solo el server del puerto 80 de abajo
y usa `certbot certonly --webroot -w /var/www/certbot -d sousvide.example.com`; crea antes el webroot.
Activa el server HTTPS cuando ya existan los archivos del certificado. Guarda el sitio en el directorio
de sitios que incluye nginx, dentro del contexto `http`:

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name sousvide.example.com;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }
    location / {
        return 308 https://sousvide.example.com$request_uri;
    }
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name sousvide.example.com;

    ssl_certificate /etc/letsencrypt/live/sousvide.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/sousvide.example.com/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:SSL:10m;

    client_max_body_size 1m;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 300s;
    proxy_buffering off;

    location /api/imports/ {
        client_max_body_size 256m;
        proxy_pass http://127.0.0.1:7676;
    }

    location = /api/account/avatar {
        client_max_body_size 3m;
        proxy_pass http://127.0.0.1:7676;
    }

    location / {
        proxy_pass http://127.0.0.1:7676;
    }
}
```

El [tiempo de espera de lectura de nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_read_timeout)
se aplica entre lecturas; no limita el stream a cinco minutos. En este ejemplo, HSTS lo aporta
sousvide. Configura el deploy hook de renovación de Certbot para que recargue nginx tras cada
renovación y, después, valida y recarga el sitio:

```sh
sudo nginx -t
sudo systemctl reload nginx
```

## Traefik con etiquetas de Compose

Este archivo de Compose independiente sustituye al archivo de Compose que solo contiene la aplicación;
no se superpone a él. Crea la primera cuenta de administrador siguiendo la
[guía de Docker](docker.md#crea-la-primera-cuenta-de-administración) y luego detén ese despliegue sin borrar su
volumen de datos. Usa abajo el nombre de su volumen existente (`sousvide` en el ejemplo de
`docker run`; normalmente `<project>_sousvide` con Compose). Puedes listar los volúmenes con
`docker volume ls`. Crea un `.env` junto al archivo nuevo:

```dotenv
SOUSVIDE_VERSION=<version>
SOUSVIDE_DATA_VOLUME=sousvide
ACME_EMAIL=you@example.com
```

Guarda esto como `compose.yaml`. Cambia todas las apariciones de `sousvide.example.com`. El ejemplo usa
Traefik v3.6 y una subred dedicada; elige otra subred si se solapa con tus redes existentes.

```yaml
services:
  traefik:
    image: traefik:v3.6
    restart: unless-stopped
    command:
      - --providers.docker=true
      - --providers.docker.exposedbydefault=false
      - --entrypoints.web.address=:80
      - --entrypoints.web.http.redirections.entrypoint.to=websecure
      - --entrypoints.web.http.redirections.entrypoint.scheme=https
      - --entrypoints.websecure.address=:443
      - --entrypoints.websecure.transport.respondingtimeouts.readtimeout=300s
      - --entrypoints.websecure.transport.respondingtimeouts.writetimeout=0s
      - --certificatesresolvers.letsencrypt.acme.email=${ACME_EMAIL:?set ACME_EMAIL}
      - --certificatesresolvers.letsencrypt.acme.storage=/letsencrypt/acme.json
      - --certificatesresolvers.letsencrypt.acme.httpchallenge.entrypoint=web
    ports:
      - '80:80'
      - '443:443'
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
      - certificates:/letsencrypt
    networks:
      proxy:
        ipv4_address: 172.30.76.2

  sousvide:
    image: ghcr.io/crutchcrew/sousvide:${SOUSVIDE_VERSION:?set SOUSVIDE_VERSION}
    restart: unless-stopped
    volumes:
      - sousvide:/data
    environment:
      SOUSVIDE_PUBLIC_ORIGIN: https://sousvide.example.com
      SOUSVIDE_TRUST_PROXY: 172.30.76.2
      SOUSVIDE_ACCESS: private
      SOUSVIDE_REGISTRATION: invite
    networks:
      - proxy
    labels:
      - traefik.enable=true
      - traefik.docker.network=sousvide-proxy
      - traefik.http.services.sousvide.loadbalancer.server.port=7676
      - traefik.http.services.sousvide.loadbalancer.passhostheader=true
      - traefik.http.routers.sousvide.rule=Host(`sousvide.example.com`)
      - traefik.http.routers.sousvide.entrypoints=websecure
      - traefik.http.routers.sousvide.tls.certresolver=letsencrypt
      - traefik.http.routers.sousvide.service=sousvide
      - traefik.http.routers.imports.rule=Host(`sousvide.example.com`) && PathPrefix(`/api/imports/`)
      - traefik.http.routers.imports.entrypoints=websecure
      - traefik.http.routers.imports.tls.certresolver=letsencrypt
      - traefik.http.routers.imports.service=sousvide
      - traefik.http.routers.imports.middlewares=takeout-limit
      - traefik.http.middlewares.takeout-limit.buffering.maxrequestbodybytes=268435456
      - traefik.http.middlewares.takeout-limit.buffering.memrequestbodybytes=1048576
      - traefik.http.routers.avatar.rule=Host(`sousvide.example.com`) && Path(`/api/account/avatar`)
      - traefik.http.routers.avatar.entrypoints=websecure
      - traefik.http.routers.avatar.tls.certresolver=letsencrypt
      - traefik.http.routers.avatar.service=sousvide
      - traefik.http.routers.avatar.middlewares=avatar-limit
      - traefik.http.middlewares.avatar-limit.buffering.maxrequestbodybytes=3145728

networks:
  proxy:
    name: sousvide-proxy
    ipam:
      config:
        - subnet: 172.30.76.0/24

volumes:
  sousvide:
    external: true
    name: ${SOUSVIDE_DATA_VOLUME:?set the existing data volume name}
  certificates:
```

Traefik reenvía el host y define las cabeceras de reenvío de forma predeterminada. Los routers de
subida, más específicos, tienen prioridad sobre el router que solo filtra por host. Asocia el
[middleware de buffering](https://doc.traefik.io/traefik/reference/routing-configuration/http/middlewares/buffering/)
solo a las subidas: también almacena en búfer las respuestas, lo que impediría el streaming de vídeo en
el router general. Las demás rutas mantienen los límites de cuerpo más pequeños del propio sousvide.
Reserva espacio en disco para Traefik para las subidas simultáneas en búfer. Sus
[tiempos de espera de los entrypoints](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/)
dan cinco minutos para leer una subida y ningún plazo total de escritura de la respuesta, así que los
vídeos largos siguen transmitiéndose. Aumenta `readtimeout` para conexiones de subida más lentas.

```sh
docker compose config
docker compose up -d
docker compose logs traefik sousvide
```

## TLS integrado

sousvide puede servir HTTPS directamente. Define tanto `SOUSVIDE_TLS_CERT_PATH` como
`SOUSVIDE_TLS_KEY_PATH` con archivos PEM que pueda leer su usuario de ejecución. Este ejemplo usa
certificados existentes y expone un listener HTTP aparte para la redirección. Define
`SOUSVIDE_VERSION` con la versión que hayas elegido y detén y elimina el contenedor en ejecución,
conservando su volumen de datos. El ejemplo monta el volumen `sousvide` de la
[guía de `docker run`](docker.md#con-docker-run); tras una instalación con Compose, el volumen suele
ser `<project>_sousvide` (lístalos con `docker volume ls`), así que pon ese nombre en las dos
opciones `-v sousvide:/data`. Con un volumen equivocado, o uno cuya instancia nunca llegó a tener su
primer administrador, la próxima persona que se registrara pasaría a ser administradora, así que el
comando comprueba primero, en modo de solo lectura, que la base de datos del volumen tiene una cuenta
de administrador y se detiene si no es así. Comprueba que tu cuenta existente puede iniciar sesión justo después de que arranque.

```sh
docker run --rm --entrypoint bun -v sousvide:/data "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION" -e \
  'import { Database } from "bun:sqlite"; const db = new Database("/data/sousvide.db", { readonly: true }); if (!db.query("SELECT 1 FROM users WHERE role = ?").get("admin")) { console.error("No admin account on this volume: not starting."); process.exit(1) }' \
  && docker run -d \
  --name sousvide \
  --restart unless-stopped \
  -p 443:7676 -p 80:8080 \
  -v sousvide:/data \
  -v /etc/sousvide-certs:/certs:ro \
  -e SOUSVIDE_PUBLIC_ORIGIN=https://sousvide.example.com \
  -e SOUSVIDE_TLS_CERT_PATH=/certs/fullchain.pem \
  -e SOUSVIDE_TLS_KEY_PATH=/certs/privkey.pem \
  -e SOUSVIDE_HTTP_REDIRECT_PORT=8080 \
  -e SOUSVIDE_ACCESS=private \
  -e SOUSVIDE_REGISTRATION=invite \
  "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
```

El listener HTTP envía una redirección 308 a `SOUSVIDE_PUBLIC_ORIGIN`, que debe usar `https:`. El
healthcheck de la imagen gestiona el TLS. Deja `SOUSVIDE_TRUST_PROXY` vacío cuando los clientes se
conectan directamente.

El usuario de la imagen suele ser UID 100, GID 101; compruébalo para tu versión con
`docker run --rm --entrypoint id "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"`. Copia los
certificados renovados a un directorio dedicado que pueda leer ese usuario, en lugar de montar los
enlaces simbólicos de Certbot sin sus destinos:

```sh
sudo install -d -o 100 -g 101 -m 0750 /etc/sousvide-certs
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/fullchain.pem /etc/sousvide-certs/fullchain.pem
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/privkey.pem /etc/sousvide-certs/privkey.pem
docker restart sousvide
```

Ejecuta estos comandos en el deploy hook de Certbot tras cada renovación. No hay recarga en caliente de
certificados; hace falta reiniciar. Si faltan los archivos del certificado o no se pueden leer, el
arranque se detiene. En una instalación desde el código fuente, usa como propietario el usuario del
servicio y reinicia en su lugar su servicio de systemd.

## Exponer la instancia a internet

- Registra el primer administrador antes de exponer la instancia, incluso con el registro cerrado.
- Mantén `SOUSVIDE_ACCESS=private` salvo que quieras permitir el uso anónimo. La reproducción pública
  usa la IP y el ancho de banda de tu servidor; las peticiones y los streams anónimos siguen teniendo
  presupuestos en la aplicación.
- Mejor `SOUSVIDE_REGISTRATION=invite`. Crea invitaciones con la
  [CLI de administración](../reference/admin-cli.md): `docker compose exec sousvide sousvide-admin create-invite`
  con Compose, `docker exec sousvide sousvide-admin create-invite` tras `docker run`, o
  `bun run admin -- create-invite` desde `packages/app` en una instalación desde el código fuente.
- Define el `SOUSVIDE_PUBLIC_ORIGIN` HTTPS exacto y confía solo en los proxies que se conectan.
- Define `SOUSVIDE_METRICS_TOKEN` con al menos 32 caracteres si necesitas métricas, o bloquea
  `/metrics` en el proxy. En producción, `/metrics` devuelve 404 sin token.
- Mantén en privado el volumen de datos y las copias de seguridad. El `auth-secret` de
  `SOUSVIDE_DATA_DIR` permite falsificar sesiones; las copias de seguridad de la base de datos no lo
  incluyen. Ejecuta la imagen con su usuario no root predeterminado.

Para rotar las claves de firma, pon la clave nueva la primera en la lista separada por comas de
`SOUSVIDE_AUTH_SECRETS` (cada clave debe tener al menos 32 caracteres), reinicia y conserva la clave
antigua durante al menos 6 horas para no interrumpir la reproducción (10 minutos bastan solo para las
sesiones iniciadas), o 72 horas si las invitaciones sin usar deben seguir siendo válidas (consulta
[acceso](../configure/access.md#invitaciones-y-la-cli-de-administración)), antes de eliminarla y volver a reiniciar.

Consulta [SECURITY.md](https://github.com/crutchcrew/sousvide/blob/main/SECURITY.md) para informar de
vulnerabilidades.

## Verificar el despliegue

Los ejemplos hay que validarlos en tu host, con sus certificados, su red y su versión del proxy.
Ejecuta la comprobación de configuración correspondiente de arriba y luego:

```sh
curl --fail -I https://sousvide.example.com/healthz
curl -I http://sousvide.example.com/healthz
```

HTTPS debería devolver 200 con `Strict-Transport-Security`, y HTTP debería redirigir a HTTPS. Inicia
sesión una vez para comprobar los envíos de formularios; un 403 de origen cruzado suele significar que
`SOUSVIDE_PUBLIC_ORIGIN` no coincide con el origen del navegador. Importa un archivo de Takeout y
reproduce un vídeo durante más de cinco minutos. Un 413 generado por el proxy apunta a su límite de
cuerpo; un rechazo de la aplicación puede deberse al límite de importación más pequeño de sousvide. Si
la reproducción se corta a intervalos fijos, revisa los tiempos de espera de respuesta y de lectura del
upstream de todos los proxies.
