---
title: Desde el código fuente
description: Compila sousvide con Bun, arráncalo en producción y ejecútalo como servicio systemd de Linux.
---

Usa **Bun 1.4.5**, la versión fijada en [`package.json`](https://github.com/crutchcrew/sousvide/blob/main/package.json). Instala Git y Bun
antes de empezar. Como estimación de planificación, reserva al menos 2 GB de RAM para la
compilación. Ejecuta los comandos de la aplicación como un usuario normal.

## Clona y compila

```sh
git clone https://github.com/crutchcrew/sousvide.git
cd sousvide
git checkout "v<version>"
bun --version
bun install --frozen-lockfile
bun run build:app
```

Elige una versión en la [página de GitHub Releases](https://github.com/crutchcrew/sousvide/releases)
y sustituye `<version>` por la versión de la etiqueta sin la `v` inicial. Instala desde la raíz del
repositorio: un único lockfile cubre todos los paquetes del workspace. El comando de compilación de
la raíz compila la aplicación web en `packages/app`.

## Configura y ejecuta

Entra en el directorio de la aplicación y crea su archivo de entorno:

```sh
cd packages/app
cp .env.example .env
mkdir -p .data
chmod 700 .data
chmod 600 .env
```

Edita `.env` con estos ajustes iniciales y conserva cualquier otro ajuste que necesites:

```dotenv
NODE_ENV=production
SOUSVIDE_HOST=127.0.0.1
SOUSVIDE_PORT=7676
SOUSVIDE_DATABASE_PATH=.data/sousvide.db
SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
SOUSVIDE_ACCESS=private
SOUSVIDE_REGISTRATION=invite
```

Bun carga `.env` desde el directorio de trabajo. Las rutas relativas de la base de datos y de las
migraciones se resuelven a partir de ese directorio. Deja `SOUSVIDE_MIGRATIONS_PATH=src/db/migrations`
para esta estructura. El directorio de datos es, por defecto, el de la base de datos, así que `.data`
contiene la base de datos y la clave de firma generada; las copias de seguridad de la base de datos
van por defecto a `.data/backups`. La tarea de copias de seguridad se ejecuta por primera vez un
minuto después de que arranque el servidor si no existe ninguna copia, o cuando la más reciente
tiene 24 horas, y después aproximadamente cada 24 horas con una variación aleatoria de ±10 %
mientras sigue en marcha. Estas copias de la base de datos no incluyen la clave de firma; conserva
las copias de la base de datos y haz además una copia completa de `.data`, que incluye la clave.

El servidor mantiene privadas su base de datos y sus copias de seguridad, sea cual sea la umask del
proceso: crea con modo `0700` un directorio de datos o de copias de seguridad que falte, y con modo
`0600` la base de datos, sus archivos `-wal` y `-shm` y cada copia de seguridad. No cambia el modo
de un directorio o archivo que ya existe, así que entrega las rutas que gestionas tú, como un
`SOUSVIDE_BACKUP_DIR` en otro disco, al usuario del servicio con modo `0700`. Si otros usuarios
pueden leer un directorio de copias de seguridad existente, el servidor lo avisa una vez en el
registro. Una base de datos que restauras a mano conserva el modo del archivo copiado y lo pasa a
sus nuevos archivos `-wal` y `-shm`, así que deja los archivos restaurados en `0600`.

```sh
bun run start
```

El arranque crea la base de datos y ejecuta las migraciones. Desde otra terminal, comprueba
`curl --fail http://localhost:7676/healthz`, luego abre `http://localhost:7676` y regístrate.
La primera cuenta se convierte en la de administración sin invitación, aunque el registro esté
cerrado. En un host remoto, usa el [ejemplo de túnel SSH](docker.md#crea-la-primera-cuenta-de-administración)
para registrarte antes de exponer el servicio.

Tras el registro, configura `SOUSVIDE_PUBLIC_ORIGIN` con la URL que ve el navegador y reinicia.
Mantén la vinculación a loopback cuando un reverse proxy se ejecute en el mismo host. La
[guía de reverse proxy](reverse-proxy.md) trata HTTPS y las cabeceras reenviadas. Para tareas de
administración, ejecuta `bun run admin -- promote <username>` desde `packages/app` contra el mismo
`.env` y la misma base de datos.

## Servicio systemd de Linux

Este ejemplo usa un usuario dedicado `sousvide`, una copia compilada en `/opt/sousvide`, Bun en
`/usr/local/bin/bun` y los datos en `/var/lib/sousvide`. Comprueba `command -v bun` y ajusta
`ExecStart` a una ruta absoluta de un ejecutable que el usuario del servicio pueda leer. Puede que
ese usuario no tenga acceso a una instalación de Bun dentro de tu propio directorio personal.

Compila la copia como se indica arriba antes de activar el servicio. Mantén la copia y sus
dependencias legibles para el usuario del servicio. Crea el usuario y el directorio de datos:

```sh
sudo useradd --system --home-dir /var/lib/sousvide --shell /usr/sbin/nologin sousvide
sudo install -d -o sousvide -g sousvide -m 0700 /var/lib/sousvide
```

Crea `/etc/sousvide.env`, propiedad de root y con modo `0600`:

```dotenv
NODE_ENV=production
SOUSVIDE_HOST=127.0.0.1
SOUSVIDE_PORT=7676
SOUSVIDE_DATABASE_PATH=/var/lib/sousvide/sousvide.db
SOUSVIDE_MIGRATIONS_PATH=/opt/sousvide/packages/app/src/db/migrations
SOUSVIDE_DATA_DIR=/var/lib/sousvide
SOUSVIDE_BACKUP_DIR=/var/lib/sousvide/backups
SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
SOUSVIDE_ACCESS=private
SOUSVIDE_REGISTRATION=invite
```

Crea `/etc/systemd/system/sousvide.service`:

```ini
[Unit]
Description=sousvide
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
User=sousvide
Group=sousvide
WorkingDirectory=/opt/sousvide/packages/app
EnvironmentFile=/etc/sousvide.env
ExecStart=/usr/local/bin/bun run start
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Arranca el servicio y revisa sus logs:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now sousvide
sudo systemctl status sousvide
sudo journalctl -u sousvide -n 100 --no-pager
curl --fail http://localhost:7676/healthz
```

Registra la primera cuenta de administración mientras el acceso sea local, como se describe arriba.
Si ya te registraste con la instalación manual, detén ese proceso y mueve el contenido de su
directorio `.data` (la base de datos con sus archivos `-wal` y `-shm`, y la clave de firma
`auth-secret`) directamente a `/var/lib/sousvide`, no el directorio `.data` en sí, antes de arrancar
systemd. Cambia la propiedad a `sousvide`.
No ejecutes dos servidores contra la misma base de datos. Configura el `SOUSVIDE_PUBLIC_ORIGIN`
definitivo en `/etc/sousvide.env` cuando prepares el acceso externo y después ejecuta
`sudo systemctl restart sousvide`.
