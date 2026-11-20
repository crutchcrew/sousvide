---
title: Límites de frecuencia y tamaño
description: Límites de frecuencia por ruta, límites de tamaño de subida y bloqueos de inicio de sesión, y a qué se aplican las cifras.
---

Los límites son por proceso y se guardan en memoria (un reinicio los pone a cero). Los contadores se
agrupan por IP del cliente, o por usuario en las rutas con sesión iniciada; consulta la
[configuración del proxy](../reference/environment-variables.md#url-pública-proxies-y-https) para ver
cómo se determina la IP. Al superar un límite, las rutas JSON responden `429` con `Retry-After`; los
formularios de inicio de sesión y de registro redirigen de vuelta con un error. Consulta las
[definiciones de los límites](https://github.com/crutchcrew/sousvide/blob/main/packages/app/src/server/limits.ts).

| Ruta                                    | Límite                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inicio de sesión                        | 5 por minuto por IP y nombre de usuario, 30 por minuto por IP (el cambio de contraseña y la eliminación de la cuenta comparten estos límites y los bloqueos descritos más abajo); con IPv6, además, 20 por minuto por /48 y nombre de usuario y 120 por minuto por /48                                                                                                                                                                |
| Registro                                | 3 por hora por IP                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Invitaciones                            | Comprobar un código y registrarse con él comparten 5 intentos por IP, que se recargan a razón de 10 por hora (con IPv6, además, 20, recargados a 40 por hora, por /48); también cuentan para un máximo de 100 por hora en toda la instancia, y se registra una advertencia cuando se agota                                                                                                                                            |
| Emparejamiento de TV                    | Códigos nuevos: ráfaga de 10, luego 1 por minuto, por IP (con IPv6, además, ráfaga de 40, luego 4 por minuto, por /48). Consultar, aprobar o rechazar un código: ráfaga de 10, luego 1 cada 10 segundos, por usuario y por IP. A una TV que consulta con más frecuencia que cada 5 segundos se le pide que vaya más despacio                                                                                                          |
| Búsqueda                                | ráfaga de 30, luego 1 cada 2 segundos, por usuario (por IP sin sesión iniciada)                                                                                                                                                                                                                                                                                                                                                       |
| Escrituras del progreso de reproducción | ráfaga de 60, luego 1 por segundo, por usuario; cuerpo de 1 KiB como máximo                                                                                                                                                                                                                                                                                                                                                           |
| Importaciones                           | subidas de historial, de exportación de archivos y de Takeout: 200 MiB (se escriben a disco en streaming); archivos de suscripciones y de listas de reproducción: 5 MiB cada uno; lote de listas de reproducción: 50 MiB más 64 KiB de sobrecarga multipart; como máximo 50.000 entradas de historial por usuario (se conservan las más recientes), dos importaciones de historial a la vez (503 con Retry-After: 30 si está ocupado) |
| Subida de avatar                        | 2 MiB, se rechaza mientras el cuerpo se está recibiendo; la imagen guardada se vuelve a codificar a WebP                                                                                                                                                                                                                                                                                                                              |
| Importación de Gravatar                 | 10 por hora por usuario; el servidor lee como máximo 2 MiB de gravatar.com, con un tiempo de espera de 5 s                                                                                                                                                                                                                                                                                                                            |
| Resoluciones del reproductor            | ráfaga de 20, luego 1 cada 3 segundos, por usuario (por IP sin sesión iniciada)                                                                                                                                                                                                                                                                                                                                                       |
| Proxy del reproductor                   | ráfaga de 120 peticiones, luego 4 por segundo; 6 streams de vídeo simultáneos y `SOUSVIDE_PROXY_DAILY_BYTES` al día por usuario (por IP sin sesión iniciada); cuerpo POST de 1 MiB como máximo                                                                                                                                                                                                                                        |
| AirPlay y HLS                           | ráfaga de 500 peticiones, luego 4 por segundo, por IP, para el HLS firmado que descargan los receptores AirPlay y las apps nativas en desarrollo; también se aplican los límites de streams y de bytes del proxy del reproductor                                                                                                                                                                                                      |
| Páginas anónimas                        | Solo en modo público, visitantes sin sesión iniciada, `/watch`, `/playlist`, `/@handle`, `/shorts`: ráfaga de 30, luego 1 cada 2 segundos por cliente, y ráfaga de 120, luego 2 por segundo para todos los clientes anónimos juntos. Al superarlo: `429` con `Retry-After`                                                                                                                                                            |
| Imágenes anónimas                       | Solo en modo público, visitantes sin sesión iniciada, `/_image`: ráfaga de 300, luego 5 por segundo por cliente, y ráfaga de 1000, luego 20 por segundo para todos los clientes anónimos juntos. Al superarlo: `429`                                                                                                                                                                                                                  |

Las tablas de límites de frecuencia y de bloqueos tienen un tope de 50.000 entradas. Una entrada que
sigue limitando nunca se expulsa: cuando la tabla está llena de entradas activas, un cliente o nombre
de usuario nuevo se rechaza durante unos segundos hasta que alguna queda inactiva, así que una avalancha
de direcciones (un /48 de IPv6 contiene 65.536 /64) no puede poner a cero los contadores de nadie. En
las tablas de límites de frecuencia, cada red (un /48 de IPv6 o una sola dirección IPv4) o usuario con
sesión iniciada puede ocupar como máximo 1.000 entradas, así que una sola red no puede llenar una tabla
para todos los demás. La tabla de bloqueos de inicio de sesión solo tiene el tope global de 50.000
entradas.

Además del límite de frecuencia, el inicio de sesión tiene dos capas de bloqueo (los nombres de usuario
desconocidos se comportan igual, así que ninguna revela cuáles existen; ambas responden como un límite
de frecuencia):

- **Por nombre de usuario y cliente.** Un nombre de usuario que falla al iniciar sesión 10 veces en 15
  minutos desde un mismo cliente (con IPv6 se cuenta por /64) queda bloqueado para ese cliente: 30
  segundos, que se duplican con cada fallo adicional hasta 15 minutos. Un inicio de sesión correcto lo
  desbloquea. Otra IP no se ve afectada, así que un atacante no puede dejar fuera al usuario real.
- **Por nombre de usuario, todos los clientes.** Por encima de 100 fallos en 15 minutos entre todas las
  IP, el nombre de usuario acepta un intento cada 5 segundos desde cualquier cliente que no haya
  iniciado sesión con él antes. Un cliente que haya iniciado sesión con él en los últimos 30 días nunca
  se ralentiza. Esos pares correctos solo se guardan en memoria, así que un reinicio los olvida hasta
  que el propietario vuelve a iniciar sesión.

Los inicios de sesión fallidos se registran para fail2ban; consulta
[inicios de sesión fallidos y fail2ban](monitoring.md#inicios-de-sesión-fallidos-y-fail2ban).
