---
title: Docker y Compose
description: Ejecuta sousvide con docker run o Compose, guarda sus datos en un volumen y crea la primera cuenta de administración.
---

La imagen es `ghcr.io/crutchcrew/sousvide:<version>`, para `linux/amd64` y `linux/arm64`. Elige una
versión en la [página de GitHub Releases](https://github.com/crutchcrew/sousvide/releases) y usa su
etiqueta sin la `v` inicial. Las etiquetas de la imagen:

| Etiqueta          | Apunta a                                                                    |
| ----------------- | --------------------------------------------------------------------------- |
| `0.1.0`           | Esa versión. Fija esta.                                                     |
| `0.1`             | La versión de parche más reciente de 0.1                                    |
| `latest`          | La versión estable más reciente                                             |
| `0.1.1-nightly.3` | Una prerelease nightly, compilada a partir de un merge en `main`            |
| `nightly`         | La prerelease nightly más reciente: trabajo no publicado que puede romperse |
| `sha-<commit>`    | La nightly de un commit concreto, por sus siete primeros caracteres         |

Fija una versión explícita para que un reinicio no seleccione en silencio una versión nueva.

La imagen escucha en el puerto **7676**, se ejecuta como usuario sin privilegios de root y guarda la
base de datos SQLite en `/data/sousvide.db`. Un volumen con nombre montado en `/data` conserva la base
de datos, la clave de firma generada, la caché de imágenes y las
[copias de seguridad](../operate/backups.md) cuando se reemplaza el contenedor. Docker inicializa un
volumen con nombre nuevo con la propiedad de directorios de la imagen. Si en su lugar usas un
directorio del host, haz antes que el usuario de la imagen pueda escribir en él.

## Con docker run

1. Instala Docker y elige la versión de la imagen en GitHub Releases:

   ```sh
   export SOUSVIDE_VERSION="<version>"
   docker pull "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
   ```

2. Arranca el contenedor con almacenamiento persistente y acceso solo local:

   ```sh
   docker run -d \
     --name sousvide \
     --restart unless-stopped \
     -p 127.0.0.1:7676:7676 \
     -v sousvide:/data \
     -e SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676 \
     -e SOUSVIDE_ACCESS=private \
     -e SOUSVIDE_REGISTRATION=invite \
     "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
   ```

3. Comprueba el arranque:

   ```sh
   docker logs sousvide
   docker inspect --format '{{.State.Health.Status}}' sousvide
   curl --fail http://localhost:7676/healthz
   ```

   El primer arranque crea la base de datos y aplica las migraciones. La imagen comprueba `/healthz`
   cada 30 segundos, con un periodo de gracia de arranque de 10 segundos, un tiempo de espera de
   5 segundos y tres reintentos. Espera a `healthy`; revisa los logs si el arranque falla. Conserva
   la comprobación de estado integrada de la imagen.

4. Sigue [Crea la primera cuenta de administración](#crea-la-primera-cuenta-de-administración) más abajo.

## Con Compose

1. Instala Docker Engine y el plugin Docker Compose. Descarga el `compose.yaml` de la versión que
   elegiste en un directorio nuevo para la instalación:

   ```sh
   mkdir sousvide && cd sousvide
   curl -fsSLO "https://raw.githubusercontent.com/crutchcrew/sousvide/v<version>/compose.yaml"
   ```

2. Crea un archivo `.env` junto a `compose.yaml`:

   ```dotenv
   SOUSVIDE_VERSION=<version>
   SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
   SOUSVIDE_ACCESS=private
   SOUSVIDE_REGISTRATION=invite
   ```

   Compose usa este archivo para rellenar los ajustes del servicio. `private` exige iniciar sesión;
   `public` permite navegar y reproducir de forma anónima. El registro puede ser `invite`, `open` o
   `closed`. La primera cuenta puede registrarse en cualquier modo y se convierte en la de
   administración.

3. Descarga la imagen y arranca:

   ```sh
   docker compose config
   docker compose pull
   docker compose up -d --wait
   docker compose ps
   docker compose logs sousvide
   curl --fail http://localhost:7676/healthz
   ```

   El servicio hereda la comprobación de estado de la imagen y usa un volumen con nombre para
   `/data`. `docker compose down` conserva ese volumen. `docker compose down --volumes` lo borra y
   elimina tus cuentas, tu biblioteca, la clave de firma y las copias de seguridad; úsalo solo para
   desechar la instancia.

4. Sigue la configuración de la cuenta que aparece a continuación.

## Crea la primera cuenta de administración

Abre `http://localhost:7676` y registra tu cuenta. En una instancia vacía no se necesita invitación.
La primera cuenta se convierte en la de administración. Hazlo mientras solo tú puedas acceder al
servicio.

En un host remoto, mantén la vinculación a loopback y conéctate mediante un túnel SSH desde tu
ordenador:

```sh
ssh -N -L 7676:127.0.0.1:7676 user@your-server
```

Después abre `http://localhost:7676` en tu ordenador y regístrate allí.

Tras el registro, configura `SOUSVIDE_PUBLIC_ORIGIN` con la URL exacta que usarán tus navegadores,
incluidos el esquema y el puerto. Los envíos de formularios se comprueban contra ella; detrás de un
reverse proxy este ajuste es obligatorio. Para acceder desde la LAN con Compose, configura
`SOUSVIDE_BIND_IP` con la IP de LAN del servidor y vuelve a crear el servicio con
`docker compose up -d`. Con `docker run`, detén y elimina el contenedor y repite el comando run con
la vinculación a la LAN y el origen, conservando el mismo volumen con nombre.

Usa HTTPS antes de enviar credenciales por internet. Si añades un reverse proxy, configura
`SOUSVIDE_TRUST_PROXY` solo con las IP o CIDR desde las que se conecta y reenvía `Host`,
`X-Forwarded-Proto` y `X-Forwarded-For`. La [guía de reverse proxy y HTTPS](reverse-proxy.md)
contiene los detalles del despliegue.
