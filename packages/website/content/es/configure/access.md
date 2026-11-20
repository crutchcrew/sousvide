---
title: Acceso y cuentas
description: Elige quién puede navegar y quién puede registrarse, crea invitaciones y gestiona administradores desde la línea de comandos.
---

El acceso y el registro son ajustes independientes. Reinicia el servicio después de cambiar cualquiera
de los dos. Consulta [variables de entorno](../reference/environment-variables.md) para ver cómo pasar
variables de entorno.

## Modos de acceso

| `SOUSVIDE_ACCESS`          | Comportamiento                                                                                                                                                                                                         |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private` (predeterminado) | Navegar y reproducir requieren iniciar sesión. El inicio de sesión, el registro, las comprobaciones de estado y los recursos estáticos siguen accesibles; las URL firmadas de AirPlay llevan sus propias credenciales. |
| `public`                   | Los visitantes pueden navegar y ver vídeos sin cuenta. Los datos personales y los cambios en la cuenta siguen requiriendo iniciar sesión.                                                                              |

El modo privado redirige a los visitantes anónimos de las páginas al inicio de sesión y devuelve 401
en las API protegidas y en las peticiones del reproductor y de imágenes. En modo público, los botones
de «me gusta» y de suscripción sin sesión iniciada enlazan al inicio de sesión. La reproducción anónima
requiere tickets firmados de corta duración que emite la página de un vídeo, así que un visitante sin
sesión iniciada solo puede reproducir vídeos que haya abierto en la instancia.

El modo público retransmite el vídeo de los visitantes anónimos a través de tu servidor. Prevé el ancho
de banda que consume y los [límites de frecuencia](../operate/limits.md). Una lista de reproducción
privada sigue siendo privada en cualquiera de los dos modos; las listas públicas y no listadas solo
admiten espectadores anónimos en modo público.

## Acceso a la documentación

La documentación de la instancia en `/docs` tiene su propio interruptor, `SOUSVIDE_PUBLIC_DOCS`,
independiente del modo de acceso. De forma predeterminada solo los administradores pueden leerla,
incluso en una instancia `public`: los visitantes sin sesión iniciada se envían al inicio de sesión, y
los usuarios con sesión iniciada que no son administradores reciben un 404. Con
`SOUSVIDE_PUBLIC_DOCS=true` todo el mundo puede leer `/docs`, `/llms.txt` y `/llms-full.txt`, también
sin sesión iniciada, y no se abre nada más. Consulta [endpoints](../reference/endpoints.md#docs).

## Registro y el primer administrador

| `SOUSVIDE_REGISTRATION`   | Comportamiento después de la primera cuenta                                      |
| ------------------------- | -------------------------------------------------------------------------------- |
| `open`                    | Cualquiera puede registrarse.                                                    |
| `invite` (predeterminado) | El registro requiere un código de invitación sin usar y sin caducar.             |
| `closed`                  | Los registros nuevos están desactivados, incluidos los registros con invitación. |

En una instancia vacía, la primera cuenta puede registrarse **sin invitación en cualquier modo de
registro**, incluido `closed`, y se convierte en la de administrador. Mantén el servidor accesible solo
para ti hasta que hayas abierto `/signup` y creado esa cuenta. Después, exponlo siguiendo la
[guía del reverse proxy](../install/reverse-proxy.md).

## Invitaciones y la CLI de administración

Las invitaciones son códigos de seis letras (las letras `A–Z` sin `I` ni `O`; da igual mayúsculas o
minúsculas). Cada una es de un solo uso, caduca a las 72 horas y solo se guarda como hash con clave
(HMAC-SHA-256 con una clave derivada de tu secreto de autenticación), así que una copia de la base de
datos no sirve para adivinar códigos. Puede haber como máximo 20 invitaciones activas a la vez; espera
a que una se use o caduque antes de crear más. Entrega el código impreso en privado a la persona que
se registra, que lo introduce, o abre el enlace, en la página de registro. Crea un código nuevo si uno
caduca o se usa.

Seis letras son mucho más fáciles de adivinar que un token de 128 bits, así que la protección recae en
los límites. Comprobar un código y registrarse con él comparten un presupuesto de 5 intentos por
dirección de cliente, que se recarga a razón de 10 por hora, y la instancia entera acepta como máximo
100 intentos de seis letras por hora. Ese tope frena a quien intente adivinar desde muchas direcciones,
pero también significa que alguien que lo agote puede pausar los registros con invitación hasta una
hora (el servidor registra una advertencia cuando salta). Los usuarios existentes, el registro abierto
y la primera cuenta no se ven afectados. Estos límites están en memoria, así que un reinicio los pone
a cero. Consulta [límites de frecuencia y tamaño](../operate/limits.md).

Las invitaciones usan como clave el secreto de autenticación de la instancia, así que la CLI de
administración necesita el mismo `SOUSVIDE_AUTH_SECRETS`, o el mismo `SOUSVIDE_DATA_DIR` con
`auth-secret`, que el servidor en ejecución. Se niega a crear una invitación sin él en lugar de generar
un secreto que el servidor no conocería.

Si pasas del archivo `auth-secret` generado a `SOUSVIDE_AUTH_SECRETS`, o rotas los secretos, conserva
el secreto antiguo en la lista `SOUSVIDE_AUTH_SECRETS` (después del nuevo, que es el que firma) mientras
las invitaciones o sesiones creadas con él deban seguir siendo válidas: las invitaciones de seis letras
sin usar, hasta 72 horas; las sesiones iniciadas, hasta que caduquen. Sin él dejan de funcionar. Lee el
secreto del archivo tú mismo y no lo pegues en tickets, registros ni en el historial de la shell.

Para el servicio Compose del repositorio:

```sh
docker compose exec sousvide sousvide-admin create-invite
docker compose exec sousvide sousvide-admin promote alice
docker compose exec sousvide sousvide-admin reset-password alice
```

Para un contenedor llamado `sousvide` iniciado con `docker run`:

```sh
docker exec sousvide sousvide-admin create-invite
docker exec sousvide sousvide-admin promote alice
docker exec sousvide sousvide-admin reset-password alice
```

Desde el código fuente, ejecuta en `packages/app` con el mismo entorno y la misma ruta de base de datos
que el servidor:

```sh
bun run admin -- create-invite
bun run admin -- promote alice
bun run admin -- reset-password alice
```

`promote` convierte a un usuario existente en administrador. El servidor en ejecución lo detecta en
menos de cinco minutos. `reset-password` imprime una contraseña temporal aleatoria y revoca todas las
sesiones y tokens de API (apps conectadas) de ese usuario. Envía la contraseña en privado y pide al
usuario que la cambie después de iniciar sesión. Un servidor en ejecución sigue aceptando durante hasta
diez minutos un token de acceso que ya haya emitido, así que un navegador con sesión iniciada se
desconecta cuando ese token caduca; también completa un inicio de sesión en TV que el usuario haya
aprobado en los últimos diez minutos, y acepta un token de API o una contraseña en caché durante hasta
cinco. Reinicia el servidor para cortarlos de inmediato. No hay ningún paso de recuperación por correo
electrónico. Los nombres de usuario que se pasan a estos comandos se recortan y se convierten a
minúsculas.

La CLI trabaja directamente sobre `SOUSVIDE_DATABASE_PATH`; no llama al servidor web. Una ruta de base
de datos incorrecta puede crear una base de datos vacía aparte. Las ejecuciones desde el código fuente
también deben usar el mismo `SOUSVIDE_DATA_DIR` y `SOUSVIDE_AUTH_SECRETS` que el servidor para
restablecer contraseñas. Los comandos exec del contenedor heredan el entorno y el volumen persistente
del contenedor. Ejecuta la CLI como el usuario del servicio para que los archivos generados conserven
el propietario correcto.

El último administrador no puede eliminar su cuenta; asciende antes a otro usuario.
