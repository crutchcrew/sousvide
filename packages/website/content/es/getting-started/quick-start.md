---
title: Guía rápida
description: Arranca una instancia con Docker Compose, crea la primera cuenta de administración y descubre los siguientes pasos.
---

No hay instancia pública: ejecutas la tuya. Esta página usa Docker Compose. Para `docker run`, una
compilación desde el código fuente o un servicio en internet, sigue los enlaces del final.

## Antes de empezar

Instala Docker con el plugin de Compose. Consulta los [requisitos](requirements.md) para conocer las
necesidades de CPU, memoria, disco y red. Elige una versión en la
[página de GitHub Releases](https://github.com/crutchcrew/sousvide/releases) y usa su etiqueta sin la
`v` inicial. Fija una versión explícita para que un reinicio no seleccione en silencio una versión
nueva; las [etiquetas de imagen](../install/docker.md) incluyen `latest` para la versión estable más
reciente y `nightly` para la compilación más reciente de `main`.

## Arranca la instancia

1. Descarga el `compose.yaml` de la versión en un directorio nuevo:

   ```sh
   mkdir sousvide && cd sousvide
   curl -fsSLO "https://raw.githubusercontent.com/crutchcrew/sousvide/v<version>/compose.yaml"
   ```

2. Crea un archivo `.env` a su lado:

   ```dotenv
   SOUSVIDE_VERSION=<version>
   SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
   ```

3. Arráncala y comprueba que está sana:

   ```sh
   docker compose up -d --wait
   curl --fail http://localhost:7676/healthz
   ```

   El primer arranque crea la base de datos y aplica las migraciones. El puerto queda vinculado a
   `127.0.0.1` hasta que configures `SOUSVIDE_BIND_IP`.

4. Abre <http://localhost:7676> y regístrate. En una instancia vacía, la primera cuenta se convierte
   en la de administración, sin invitación y en cualquier modo de registro.

Hazlo mientras solo tú puedas acceder al servicio. En un host remoto, usa el túnel SSH descrito en
[Docker y Compose](../install/docker.md#crea-la-primera-cuenta-de-administración).

## Siguientes pasos

- Crea invitaciones para otras personas: consulta [acceso y cuentas](../configure/access.md).
- Trae tus datos: consulta [suscripciones](../use/subscriptions.md#importa-tus-datos).
- Pon la instancia detrás de HTTPS: consulta [reverse proxies y HTTPS](../install/reverse-proxy.md) y
  después la [lista de comprobación para una instancia pública](../configure/public-instance.md).
- Configura [copias de seguridad](../operate/backups.md) y [monitorización](../operate/monitoring.md).
- Deja que un asistente de IA haga la instalación con las [Agent Skills](../ai/skills.md).
