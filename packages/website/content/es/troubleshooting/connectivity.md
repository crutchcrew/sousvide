---
title: Conectividad con YouTube
description: Por qué YouTube puede bloquear la dirección de un servidor y por qué sousvide fija su tráfico upstream a IPv4.
---

YouTube puede bloquear o desafiar la IP saliente de un servidor. A las direcciones de centros de
datos les puede pasar incluso cuando la reproducción funciona desde una conexión residencial. Una
dirección residencial no garantiza el acceso, y sousvide no puede garantizar que la IP de un
proveedor de alojamiento vaya a funcionar.

IPv6 no es una solución en la vía de reproducción actual. sousvide fija su transporte upstream
compartido a IPv4 para que la petición del reproductor y las peticiones de contenido multimedia usen
la misma dirección: las URL de vídeo de Google están vinculadas a la IP que las pidió. Así se evitan
los parones causados por alternar entre IPv4 e IPv6; no elimina un bloqueo de IP. La vía de
reproducción necesita IPv4 saliente operativo incluso en un host de doble pila.

## Cómo saber si YouTube está bloqueando tu servidor

Busca estas señales:

- **Una página de reproducción dice «YouTube is blocking this server».** El servidor recibió la
  comprobación antibots de YouTube («Sign in to confirm you're not a bot») para el vídeo. La API del
  reproductor responde `503` con `blocked`. La página indica que normalmente se resuelve por sí solo
  en unas horas.
- **Un banner dice «YouTube is unreachable right now. Showing saved data.»** El circuito de los
  feeds o de la navegación está abierto tras fallos repetidos. El log tiene
  `[upstream] <name>: open (<n> failures)` cuando se abre y una línea por cada cambio de estado
  posterior. `/readyz` informa `upstreams` como false mientras el circuito de navegación o del
  reproductor está abierto; usa el [token de métricas](../operate/monitoring.md) para ver los
  detalles.
- **La administración ve «YouTube changed: <check> parser(s) failing».** Una comprobación canario
  que se ejecuta cada hora encontró una respuesta que ya no puede analizar, y el log tiene
  `[canary] <check>: shape changed`. Eso apunta a un cambio en YouTube más que a tu IP.

Para comprobar si el host puede llegar a YouTube por IPv4, ejecuta esto en el servidor:

```sh
curl -4 -sS -o /dev/null -w '%{http_code}\n' https://www.youtube.com/
```

Un `200` significa que el HTTPS saliente por IPv4 funciona. No demuestra que YouTube vaya a servir
vídeo a esa dirección, porque la comprobación antibots se aplica a las peticiones del reproductor.

## Qué hacer

1. Espera unas horas y vuelve a intentarlo; los bloqueos suelen resolverse solos.
2. Asegúrate de que el IPv4 saliente funciona y de que nada en el host saca el tráfico de tu
   servidor por direcciones distintas.
3. Mueve el servidor a otra red u otra dirección, por ejemplo de un centro de datos a una conexión
   doméstica, o
   [envía su tráfico de YouTube a través de un proxy](#funcionar-en-una-dirección-de-la-nube).
   Ninguna de estas opciones tiene garantizado el éxito.
4. Actualiza a la [versión más reciente](../operate/upgrades.md) si el canario informa de un cambio
   en un parser.
5. Pide ayuda con las líneas de log anteriores; consulta
   [problemas de reproducción](playback.md#informar-de-un-problema).

## Funcionar en una dirección de la nube

YouTube muestra su comprobación antibots a muchas direcciones de la nube y de centros de datos. Si
tu servidor funciona en una de ellas, puedes enviar su tráfico de YouTube a través de un proxy HTTP
con otra dirección. Es opcional: sousvide se conecta directamente a menos que definas un proxy.

Define `SOUSVIDE_YOUTUBE_PROXY` con un proxy HTTP compatible con CONNECT. Todas las peticiones a
hosts de Google y YouTube salen entonces por él: metadatos, reproducción, medios, subtítulos,
imágenes y feeds de canales. SponsorBlock, Return YouTube Dislike y la descarga de la AiSList siguen
siendo directas.

El proxy tiene que enviar todo ese tráfico desde una sola dirección. Las URL de vídeo de Google solo
funcionan desde la dirección que las pidió, así que un proxy que alterna entre direcciones, o entre
IPv4 e IPv6, interrumpe la reproducción.

Con un proxy definido, Google ve en esas peticiones la dirección del proxy en lugar de la de tu
servidor. sousvide entrega al proxy cada nombre de host, de modo que es el proxy quien lo resuelve.
Lo que el proxy revele a su vez, como las consultas DNS que haga desde tu red, depende del proxy. Si
el proxy está caído, las peticiones fallan: sousvide no recurre a una conexión directa.

El requisito de IPv4 y la comprobación con `curl -4` de arriba se refieren a una conexión directa. Para
probar la ruta a través del proxy, ejecuta esto donde el proxy sea accesible:

```sh
curl -x http://proxy:3128 -sS -o /dev/null -w '%{http_code}\n' https://www.youtube.com/
```

### Rotación de dirección

`SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL` es para un proxy que puede cambiar de dirección. Cuando la
petición de metadatos o del reproductor de un vídeo recibe la comprobación antibots, sousvide envía
un POST a esa URL y espera hasta 45 segundos. Una respuesta 2xx significa que el proxy tiene una
dirección nueva.

sousvide reinicia entonces lo que pertenecía a la dirección anterior: sus clientes de YouTube, con
una nueva identidad de visitante, y las URL de streaming que había guardado. Intenta una vez más la
petición que falló. Si también falla, ves el error habitual. Una dirección nueva no garantiza que
YouTube la acepte.

- La comprobación antibots pide una dirección nueva, y también una búsqueda a la que Google responde
  con su página «Sorry...». Un vídeo privado o con restricción de edad
  no lo hace.
- Las peticiones que fallan al mismo tiempo comparten una sola rotación.
- Entre rotaciones pasan al menos 60 segundos y hay como máximo tres en 30 minutos. Las siguientes
  se omiten.
- Las búsquedas reciben como máximo una de esas tres, y solo cuando nadie ha abierto ni reproducido un vídeo a
  través de la instancia durante 15 minutos, porque una rotación puede detener los vídeos en
  reproducción. Hasta entonces, una búsqueda rechazada muestra el error habitual. Los 15 minutos
  también vuelven a empezar cuando sousvide se reinicia. Si siempre hay alguien viendo un vídeo, la
  búsqueda sigue rechazada hasta que termine la reproducción o cambies tú la dirección del proxy.
  Después, reinicia sousvide, porque conserva URL de streaming de la dirección anterior.
- Una rotación por la comprobación antibots no espera: un vídeo que ya se estaba reproduciendo puede
  detenerse, porque sus URL de streaming pertenecen a la dirección anterior. Tras cualquier rotación,
  también puede pasarle a un vídeo que llevaba más de 15 minutos en pausa. Recarga la página.
- Cada rotación escribe una línea de log `[youtube-proxy] rotation result=...` con su motivo y se
  cuenta en `sousvide_youtube_proxy_rotations_total` por `result` (`ok`, `failed` o `skipped`).
  Mientras las rotaciones se omiten por la misma causa, solo se registra la primera.
