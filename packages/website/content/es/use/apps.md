---
title: Conecta apps
description: Usa apps de Invidious como Yattee, Clipious y FreeTube con tu instancia a través de la API opcional compatible con Invidious.
---

sousvide aún no tiene app propia para móvil ni para TV; hay apps nativas para iOS y tvOS previstas.
Mientras tanto, las apps escritas para [Invidious](https://invidious.io) pueden usar tu instancia:
puede responder a la API de Invidious que hablan esas apps, y transmiten el vídeo a través de tu
servidor igual que la app web.

## Activa la API

La API compatible con Invidious está desactivada por defecto. Un administrador la activa con
`SOUSVIDE_ENABLE_INVIDIOUS_API=on` (consulta la
[configuración](../reference/environment-variables.md#api-compatible-con-invidious)). Con el archivo
Compose del repositorio, añádela en el `environment` del servicio:

```yaml
services:
  sousvide:
    environment:
      SOUSVIDE_ENABLE_INVIDIOUS_API: 'on'
```

Después recrea el contenedor, ya que un simple reinicio conserva el entorno anterior, espera a que
indique que está sano y comprueba que la API responde:

```sh
docker compose up -d --wait && curl -fsS https://sousvide.example.com/api/v1/stats
```

Con la API activada, `curl` muestra un breve documento JSON con `"branch":"sousvide"`; con ella
desactivada, falla con un 404. Con `docker run`, añade `-e SOUSVIDE_ENABLE_INVIDIOUS_API=on` y
recrea el contenedor de la misma manera.

Antes de activarla, ten en cuenta lo siguiente:

- **Cada byte pasa por tu servidor.** El vídeo, los subtítulos y las miniaturas se retransmiten para
  cada app, igual que para los navegadores, así que prevé el ancho de banda.
- **Sigue tu modo de acceso.** En una instancia privada, una app tiene que iniciar sesión con una
  cuenta de sousvide. En una pública puede navegar y reproducir sin iniciar sesión, dentro de los
  [límites](../operate/limits.md) habituales.
- **No todos los vídeos se reproducen en una app.** Las apps necesitan los formatos de vídeo
  directos que describe la API de Invidious. Un vídeo que YouTube solo ofrece mediante SABR, que el
  reproductor web sí gestiona, falla en una app con "No playable direct formats"; ábrelo en el
  navegador. Los directos pueden fallar del mismo modo; cuando la API devuelve una URL HLS para
  uno, las apps compatibles con HLS lo reproducen.

## Configura una app

Usa la dirección que abres en el navegador, por ejemplo `https://sousvide.example.com`.

| App          | Dónde                                                                     | Notas                                                                                                                                                                              |
| ------------ | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Yattee       | Locations, Add Location, Invidious y después la URL de la instancia       | En una instancia privada, añade tu nombre de usuario y tu contraseña de sousvide (autenticación Basic).                                                                            |
| Clipious     | Settings, Servers, Add server y después la URL de la instancia            | En una instancia privada, usa la autenticación Basic con tu nombre de usuario y tu contraseña de sousvide; un inicio de sesión solo con token no puede leer una instancia privada. |
| FreeTube     | Settings, General, API: Backend Invidious y después la URL                | Funciona con instancias privadas mediante autenticación Basic.                                                                                                                     |
| Materialious | La instancia de Invidious en su entorno o en sus ajustes                  | Solo instancias públicas: envía credenciales solo cuando lee los datos propios de tu cuenta.                                                                                       |
| LibRedirect  | Servicio YouTube, Invidious y después la URL como instancia personalizada | Envía los enlaces de YouTube a las páginas propias de sousvide; funciona con la API activada o sin ella.                                                                           |

## Gestiona las apps conectadas

Cuando la API está activada, **Settings → Security → Connected apps** muestra las apps en las que
iniciaste sesión con un token, con la fecha de su último uso. Revoca una ahí para cerrar su sesión.
Los tokens también caducan tras 180 días sin uso, y al cambiar tu contraseña se cierra la sesión en
todas las apps conectadas. Las apps que usan autenticación Basic envían en cambio tu contraseña con
cada petición, así que no aparecen en la lista; al cambiar tu contraseña también se cierra su sesión.

## Qué funciona

Las apps pueden buscar, abrir canales, listas de reproducción, comentarios y tendencias, reproducir
vídeos y directos y, con la sesión iniciada, leer y cambiar tus suscripciones, listas de
reproducción e historial de reproducción. Algunas funciones de Invidious no se sirven a propósito,
como la sincronización de preferencias y la exportación de datos; la
[referencia de la API](../reference/api.md#api-compatible-con-invidious) enumera todos los endpoints y en
qué se diferencian de Invidious.
