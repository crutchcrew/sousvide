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
   doméstica. Ninguna de las dos opciones tiene garantizado el éxito.
4. Actualiza a la [versión más reciente](../operate/upgrades.md) si el canario informa de un cambio
   en un parser.
5. Pide ayuda con las líneas de log anteriores; consulta
   [problemas de reproducción](playback.md#informar-de-un-problema).
