---
title: Problemas de reproducción
description: Qué significan los síntomas habituales de reproducción, cómo leer el log del servidor y cómo enviar diagnósticos de reproducción.
---

Esta página trata los problemas sobre los que un usuario o un operador puede actuar.

## Cómo se sirve la reproducción

El navegador pide un vídeo al servidor. El servidor se lo pide a YouTube y devuelve los detalles del
stream, y después el navegador obtiene el contenido multimedia a través del servidor, así que nunca
contacta con Google. La mayoría de los vídeos se reproducen como streams directos. Los directos usan
un manifiesto DASH. Cuando YouTube rechaza la vía directa, el reproductor recurre a SABR, que
necesita un token de prueba de origen (PO) que genera el servidor.

## Síntomas

| Síntoma                                                                                        | Causa probable                                                                     | Qué hacer                                                                                                      |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| La reproducción se detiene tras un minuto aproximadamente en un vídeo SABR                     | Falta el token PO o se rechaza                                                     | Busca líneas `[po-token]` en el log del servidor. Actualiza a la versión más reciente e infórmalo si persiste. |
| Muchas peticiones de contenido multimedia fallidas y luego un parón de unos 15 segundos        | Las peticiones de reproducción salen de tu servidor desde distintas direcciones IP | Mantén operativo el IPv4 saliente; consulta [conectividad con YouTube](connectivity.md).                       |
| El reproductor muestra un error, con líneas `[po-token]` en el log                             | YouTube ha cambiado su desafío                                                     | Actualiza a la versión más reciente e infórmalo si persiste.                                                   |
| El reproductor se queda cargando para siempre y no aparecen peticiones de contenido multimedia | La pestaña del navegador estaba oculta o el código del reproductor no se cargó     | Pon la pestaña en primer plano y recarga la página.                                                            |
| Un directo muestra un error o se queda cargando y nunca se recupera                            | Las URL del stream caducaron o su host reinicia las conexiones                     | El reproductor recarga la reproducción por sí solo. Si no se recupera, recarga la página.                      |
| Todos los vídeos fallan desde un servidor                                                      | YouTube bloquea o desafía la dirección IP del servidor                             | Consulta [conectividad con YouTube](connectivity.md).                                                          |

## Lee el log del servidor

El servidor registra los eventos de reproducción inusuales con estos prefijos:

- `[sabr]`: respuestas SABR inusuales.
- `[proxy]`: fallos upstream al retransmitir contenido multimedia.
- `[limit]`: limitación, según los [límites de frecuencia y tamaño](../operate/limits.md).
- `[po-token]`: problemas con el generador de tokens de prueba de origen.
- `[playback-diag]`: eventos enviados por navegadores que han aceptado enviar diagnósticos.

Los tres primeros y `[po-token]` se registran siempre. Fíltralos con:

```sh
docker compose logs sousvide 2>&1 | grep -E '\[(sabr|proxy|limit|po-token|playback-diag)\]'
```

## Envía diagnósticos de reproducción

Activa **Settings → Player → Send playback diagnostics** para enviar a tu servidor los eventos de
parones y de streaming. Está desactivado por defecto. Cada lote lleva un ID de sesión de
reproducción, el ID del vídeo, el protocolo y el user agent del navegador, sin URL de vídeo, tokens
ni cookies. Cada envío puede contener hasta 500 eventos y está limitado a 64 KB. Al desactivar el
ajuste se rechazan los envíos posteriores; recarga un reproductor abierto para que deje de recoger
eventos.

## Informar de un problema

Incluye la versión (la muestra `/healthz`), el ID del vídeo, si es un directo y las líneas de log
relevantes. No pegues tokens ni secretos. Consulta
[SUPPORT.md](https://github.com/crutchcrew/sousvide/blob/main/SUPPORT.md) para saber dónde preguntar.
