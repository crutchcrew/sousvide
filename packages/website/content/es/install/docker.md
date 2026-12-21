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

La imagen crea `/data` con modo `0700`, así que un volumen con nombre nuevo empieza siendo privado,
y el servidor crea la base de datos, sus archivos `-wal` y `-shm` y cada copia de seguridad con modo
`0600`. No cambia el modo de un directorio del host o un volumen que ya existe, incluido uno montado
para `SOUSVIDE_BACKUP_DIR`: dale tú el modo `0700`. Si otros usuarios pueden leer un directorio de
copias de seguridad existente, el servidor lo avisa una vez en el registro. Una base de datos que
restauras a mano conserva el modo del archivo copiado y lo pasa a sus nuevos archivos `-wal` y
`-shm`, así que deja los archivos restaurados en `0600`.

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

## Anuncio en la red local (Bonjour)

Define `SOUSVIDE_ENABLE_BONJOUR=on` en el entorno del contenedor y usa un
`SOUSVIDE_PUBLIC_ORIGIN` accesible desde el televisor, por ejemplo `https://sousvide.home.arpa`.
Con HTTPS, el certificado debe ser válido para ese nombre y el televisor debe confiar en él.
Usa `SOUSVIDE_BONJOUR_NAME` para elegir el nombre visible. Bonjour está desactivado por defecto
y solo se ejecuta con `bun run start` o con la imagen. Consulta las [variables de entorno](../reference/environment-variables.md).

El `compose.yaml` del repositorio no transmite ningún ajuste de Bonjour, así que `SOUSVIDE_ENABLE_BONJOUR=on` solo en `.env` no anuncia nada. Añade `SOUSVIDE_ENABLE_BONJOUR: 'on'` y, si quieres, `SOUSVIDE_BONJOUR_NAME` en el bloque `environment:` del servicio y recrea el contenedor con `docker compose up -d`.

Bonjour anuncia `_sousvide._tcp` mediante multidifusión IPv4 de enlace local (`224.0.0.251`,
UDP 5353). Los dispositivos deben compartir la red local. Las redes de invitados, el aislamiento
de clientes Wi-Fi y las VLAN separadas bloquean el descubrimiento. Si el servidor tiene varias interfaces, el sistema elige la interfaz de multidifusión saliente. El anuncio incluye solo la dirección IPv4 del servidor en esa interfaz, de modo que un anfitrión conectado a varias redes (por ejemplo, la red local, un VPN y puentes de Docker) anuncia únicamente esa dirección. Si el sistema no puede determinarla, no se envía ningún registro de dirección. Evita usar Bonjour en un
contenedor cuyo VPN controle la ruta de multidifusión predeterminada. [RFC 6762](https://www.rfc-editor.org/rfc/rfc6762)

- **Red bridge de Docker predeterminada.** Se espera que la multidifusión de enlace local permanezca dentro de la red Docker. Esta configuración no se ha probado en una red local real.
- **Red del anfitrión en Linux.** Usa `network_mode: host` para poner el contenedor en la red local y elimina `ports:`, que Docker ignora en este modo. La aplicación escucha directamente en el anfitrión. La imagen establece `SOUSVIDE_HOST=0.0.0.0`, así que sin el mapeo de puertos la aplicación escucha en todas las interfaces del anfitrión: limita el acceso con el cortafuegos del anfitrión. No fijes `SOUSVIDE_HOST` a una sola dirección: la comprobación de estado de la imagen consulta `localhost`, por lo que el contenedor pasaría a no saludable y `docker compose up -d --wait` fallaría. Si lo haces, sobrescribe `healthcheck.test` para que consulte esa dirección, por ejemplo `["CMD", "bun", "-e", "const r = await fetch('http://192.168.1.10:7676/healthz'); process.exit(r.ok ? 0 : 1)"]`. Esta sobrescritura no se ha probado y requiere cambios para TLS. Esta configuración no se ha probado. En Docker Desktop para Mac y Windows, la red del anfitrión es opcional desde la versión 4.34 y funciona en la capa 4 sin acceso directo a las interfaces del anfitrión. Es de esperar que el descubrimiento Bonjour falle allí. [Red del anfitrión en Docker](https://docs.docker.com/engine/network/drivers/host/)
- **Reflector mDNS.** En un anfitrión Docker con Linux, `enable-reflector=yes` de Avahi puede retransmitir mDNS entre el puente de Docker y la red local, pero eso no hace accesible la instancia: con la aplicación en un puente de Docker, la dirección se busca dentro del contenedor, así que el registro A anunciado es la dirección del contenedor en el puente, que la red local no alcanza. Un reflector reenvía los paquetes, pero no cambia esa dirección. Usa la red del anfitrión en Linux o un archivo de servicio estático de Avahi en el anfitrión, que anuncia la dirección propia del anfitrión. Esta configuración no se ha probado. [Configuración del demonio Avahi](https://linux.die.net/man/5/avahi-daemon.conf)
- **Avahi en el anfitrión o en un contenedor con su red.** Mantén `SOUSVIDE_ENABLE_BONJOUR=off` y publica `_sousvide._tcp` con un archivo estático en `/etc/avahi/services/`. Indica el puerto y los valores TXT de tu instancia. Este ejemplo no se ha probado. [Servicios estáticos de Avahi](https://github.com/avahi/avahi/blob/master/man/avahi.service.5.xml.in)

```xml
<service-group>
  <name>Living Room</name>
  <service>
    <type>_sousvide._tcp</type>
    <port>7676</port>
    <txt-record>origin=https://sousvide.home.arpa</txt-record>
    <txt-record>name=Living Room</txt-record>
  </service>
</service-group>
```

La coexistencia con Avahi en el mismo anfitrión solo se comprobó durante el prototipado en un
espacio de nombres de red aislado. No se probaron Apple TV, macOS mDNSResponder ni una red local
real. Si el nombre ya está en uso al arrancar, la etiqueta DNS recibe un sufijo numérico y el
nombre visible se conserva. Los sondeos simultáneos no resuelven los empates. Los conflictos
posteriores al anuncio solo generan un aviso. Solo se responden las consultas enviadas desde el puerto UDP 5353; las consultas unicast heredadas desde otros puertos no reciben respuesta. Si el servidor escucha en un puerto elegido por el sistema (`PORT=0`), no se anuncia nada.

Al activar Bonjour, los dispositivos de la red local reciben el origen, el nombre visible y
la dirección del servidor. El destino DNS usa un nombre generado. No se transmiten el nombre
del equipo ni la versión del software. Cualquiera en la red local puede anunciar una instancia
falsa. Los clientes deben tratar una dirección descubierta como una introducida a mano: llamar a `GET /api/instance` antes de emparejar. El descubrimiento en los clientes no forma parte de esta versión.
