---
title: CLI de administración
description: Los comandos que crean invitaciones, ascienden usuarios y restablecen contraseñas, desde el código fuente y desde la imagen de Docker.
---

La CLI de administración gestiona una instancia desde la línea de comandos. Tiene tres comandos.
Trabaja directamente sobre la base de datos de `SOUSVIDE_DATABASE_PATH`; no llama al servidor web.

## Ejecutar la CLI

La imagen de Docker incluye `sousvide-admin`. Para el servicio de Compose del repositorio:

```sh
docker compose exec sousvide sousvide-admin <command>
```

Para un contenedor llamado `sousvide` iniciado con `docker run`:

```sh
docker exec sousvide sousvide-admin <command>
```

Desde el código fuente, ejecútala en `packages/app` con el mismo entorno y la misma ruta de base de
datos que el servidor:

```sh
bun run admin -- <command>
```

Los comandos en el contenedor heredan el entorno y el volumen persistente del contenedor. Ejecuta la
CLI como el usuario del servicio para que los archivos generados mantengan la propiedad correcta. Un
`SOUSVIDE_DATABASE_PATH` incorrecto puede crear una base de datos aparte y vacía. Las ejecuciones
desde el código fuente también deben usar el mismo `SOUSVIDE_DATA_DIR` y los mismos
`SOUSVIDE_AUTH_SECRETS` que el servidor para restablecer contraseñas.

Sin comando, o con uno desconocido, la CLI muestra su uso y termina con el código de salida 1.
También termina con el código 1 cuando un usuario no existe o no se indica ningún nombre de usuario.

## create-invite

```sh
sousvide-admin create-invite
sousvide-admin create-invite --link
```

Muestra un código de invitación de un solo uso, de seis letras, válido durante 72 horas. El código
se muestra una sola vez; solo se guarda un hash con clave. Puede haber como máximo 20 invitaciones
activas a la vez; el comando falla cuando hay esa cantidad sin usar y sin caducar. Da el código en
privado a la persona que se registra, que lo introduce en la página de registro. `--link` muestra en
su lugar el enlace de registro con el código (por ejemplo
`https://sousvide.example/signup?invitation=ABCDEF`); necesita `SOUSVIDE_PUBLIC_ORIGIN`. Crea un
código nuevo si uno caduca o se usa. Las invitaciones importan cuando `SOUSVIDE_REGISTRATION` es
`invite`, el valor predeterminado.

El comando necesita el secreto de autenticación de la instancia, `SOUSVIDE_AUTH_SECRETS` o el archivo
`auth-secret` de `SOUSVIDE_DATA_DIR`, porque el hash se calcula con esa clave. Sin él, termina con el
código 1 en lugar de crear un secreto que el servidor no conocería. Consulta
[acceso y cuentas](../configure/access.md#invitaciones-y-la-cli-de-administración).

## promote

```sh
sousvide-admin promote <username>
```

Convierte a un usuario existente en administrador. Un servidor en marcha lo detecta en menos de cinco
minutos.

## reset-password

```sh
sousvide-admin reset-password <username>
```

Establece una contraseña temporal aleatoria, la muestra y revoca todas las sesiones y los tokens de
API (apps conectadas) de ese usuario. Envía la contraseña en privado y pide al usuario que la cambie
después de iniciar sesión. Un servidor en marcha sigue aceptando durante un máximo de diez minutos
un token de acceso que ya haya emitido, así que un navegador con la sesión iniciada la pierde cuando
caduca ese token; también completa un inicio de sesión en TV que el usuario haya aprobado en los
últimos diez minutos, y acepta un token de API o una contraseña en caché durante un máximo de cinco.
Reinicia el servidor para terminarlos de inmediato. No hay ningún paso de recuperación por correo
electrónico.

## Nombres de usuario

A los nombres de usuario que se pasan a `promote` y `reset-password` se les quitan los espacios
iniciales y finales y se convierten a minúsculas.

## Relacionado

- [Acceso y cuentas](../configure/access.md): modos de registro y la primera cuenta de
  administración.
- [Variables de entorno](environment-variables.md): `SOUSVIDE_DATABASE_PATH`, `SOUSVIDE_DATA_DIR` y
  `SOUSVIDE_AUTH_SECRETS`.
