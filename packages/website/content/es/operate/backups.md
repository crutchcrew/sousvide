---
title: Copias de seguridad y restauración
description: Cómo funciona la tarea automática de copias de seguridad, cómo hacer una copia coherente a mano y cómo restaurarla.
---

## Copias de seguridad

SQLite funciona en modo WAL. No copies solo un `sousvide.db` en uso: puede que datos confirmados
recientemente sigan en `sousvide.db-wal`. Usa el mecanismo de copias de seguridad de SQLite o detén
todos los procesos que escriben en la base de datos antes de copiar el directorio de datos. No
ejecutes la CLI de administración durante una copia en frío.

La tarea de copias de seguridad se ejecuta por primera vez un minuto después de que arranque el
servidor si no existe ninguna copia, o cuando la más reciente tiene 24 horas (al menos un minuto
después del arranque). Después se ejecuta aproximadamente cada 24 horas con una variación aleatoria
de ±10 %. Hace copias coherentes de la base de datos con `VACUUM INTO`, comprueba su integridad y
conserva las siete copias diarias más recientes más cuatro copias de domingo (estos conjuntos pueden
solaparse). Se escriben en `SOUSVIDE_BACKUP_DIR`, por defecto `backups` junto a la base de datos.
Revisa los logs en busca de fallos de las copias y guarda copias en otro disco u otro host; una
copia dentro del mismo volumen no te protege si pierdes ese volumen. Estas copias de la base de
datos no incluyen la clave de firma ni la configuración. Haz copia tanto de la base de datos como
del directorio de datos completo, que contiene `SOUSVIDE_DATA_DIR/auth-secret` cuando la clave se
genera ahí.

Para una instancia en marcha instalada desde el código fuente, instala el comando `sqlite3` en el
host y usa `.backup`. Ejecútalo desde `packages/app` con `db` igual a tu
`SOUSVIDE_DATABASE_PATH` (`.data/sousvide.db` en la [guía del código fuente](../install/source.md)),
y sustituye la ruta de la copia si quieres otra. Con `mode=rw`, `sqlite3` se detiene con un error
cuando ese archivo no existe, en lugar de crear una base de datos vacía:

```sh
db=.data/sousvide.db
mkdir -p /srv/backups/sousvide
sqlite3 "file:$db?mode=rw" ".backup '/srv/backups/sousvide/sousvide.db'"
sqlite3 'file:/srv/backups/sousvide/sousvide.db?mode=rw' 'PRAGMA integrity_check; SELECT count(*) FROM users;'
```

La comprobación debería mostrar `ok` y después el número de cuentas. Un error como
`no such table: users` significa que la copia está vacía o salió del archivo equivocado: revisa `db`
y vuelve a hacer la copia. Copia también `SOUSVIDE_DATA_DIR/auth-secret` si
se generó, y guarda de forma segura tu archivo de entorno, los `SOUSVIDE_AUTH_SECRETS` configurados,
la configuración de Compose y cualquier archivo TLS. La imagen de Docker no incluye la CLI
`sqlite3`. Una copia en frío del contenedor no necesita herramientas adicionales:

```sh
backup_dir="./sousvide-backup-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$backup_dir"
docker compose stop sousvide
docker cp "$(docker compose ps --all --quiet sousvide):/data" "$backup_dir/data"
docker compose start sousvide
```

Para un contenedor llamado `sousvide` sin Compose, usa `docker stop sousvide`,
`docker cp sousvide:/data "$backup_dir/data"` y `docker start sousvide`. Conserva todo el directorio
copiado, incluidos los archivos WAL y SHM. Si tu `SOUSVIDE_DATA_DIR` o tu `SOUSVIDE_BACKUP_DIR` está
fuera de `/data`, haz copia de él por separado.

## Restauración

1. Detén el servidor y todos los procesos de la CLI. Guarda una copia de sus datos actuales antes de
   reemplazar nada.
2. Usa la versión de la app que creó la copia. Para un `.backup` de SQLite o una copia automática de
   la base de datos, reemplaza `SOUSVIDE_DATABASE_PATH` y elimina los archivos `-wal` y `-shm` del
   destino anterior antes de arrancar. Esos archivos obsoletos pertenecen a la base de datos
   reemplazada. Para una copia en frío del directorio, reemplaza el directorio entero, manteniendo
   juntos la base de datos y sus archivos WAL y SHM correspondientes.
3. Restaura el `auth-secret` generado o los `SOUSVIDE_AUTH_SECRETS` configurados y los ajustes de
   entorno. Devuelve los archivos a las rutas configuradas. Asegúrate de que el usuario del servicio
   pueda leer y escribir en el directorio de datos; Docker se ejecuta con el usuario sin privilegios
   de root `sousvide`, así que conserva su propiedad y los permisos privados de la clave.
4. Arranca el servicio. Comprueba `/healthz`, `/readyz`, los logs, el inicio de sesión, las
   suscripciones y el historial de reproducción.

Con un contenedor de Docker detenido, `docker cp` puede copiar los archivos restaurados en `/data`;
no borra los archivos antiguos del destino, así que vacía o mueve antes el contenido anterior tras
guardarlo. No mezcles una base de datos de una copia con archivos WAL de la instalación anterior.
Prueba la restauración periódicamente en una instancia aislada para saber que las copias sirven.
