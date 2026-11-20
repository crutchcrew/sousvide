---
title: Lista de comprobación para una instancia pública
sidebarLabel: Instancia pública
description: Qué configurar y comprobar antes de que una instancia sea accesible desde internet.
---

Recorre esta lista antes de exponer una instancia. Cada punto enlaza con la página que tiene los
detalles.

## Antes de que sea accesible

1. **Crea la primera cuenta de administración.** La primera cuenta de una instancia vacía se
   convierte en la de administración, aunque el registro esté cerrado. Regístrate mientras solo tú
   puedas acceder al servicio. Consulta
   [acceso y cuentas](access.md#registro-y-el-primer-administrador).
2. **Elige el modo de acceso.** `SOUSVIDE_ACCESS=private` (el predeterminado) exige iniciar sesión.
   Usa `public` solo si piensas servir a visitantes anónimos: la reproducción pública retransmite el
   vídeo a través de la IP y el ancho de banda de tu servidor. Consulta
   [modos de acceso](access.md#modos-de-acceso).
3. **Elige el modo de registro.** Es preferible `SOUSVIDE_REGISTRATION=invite` (el predeterminado).
   Crea invitaciones con la [CLI de administración](../reference/admin-cli.md#create-invite).
4. **Usa HTTPS.** Termina TLS en un reverse proxy o con las opciones de TLS integradas. Consulta
   [reverse proxies y HTTPS](../install/reverse-proxy.md).
5. **Configura la URL pública.** Configura `SOUSVIDE_PUBLIC_ORIGIN` con la URL HTTPS exacta que usan
   los navegadores, sin ruta ni barra final. Los envíos de formularios se comprueban contra ella.
6. **Confía solo en tu proxy.** Configura `SOUSVIDE_TRUST_PROXY` con las IP o CIDR desde las que se
   conecta el proxy y reenvía `Host`, `X-Forwarded-Proto` y `X-Forwarded-For`. Los límites de
   frecuencia usan la IP del cliente obtenida de esta forma. Consulta
   [URL pública, proxies y HTTPS](../reference/environment-variables.md#url-pública-proxies-y-https).
7. **Comprueba HSTS.** El servidor envía `Strict-Transport-Security` por HTTPS de forma
   predeterminada (`SOUSVIDE_HSTS=on`, un año). Configura `SOUSVIDE_HSTS=off` si tu proxy ya lo
   envía, y `SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS=true` solo cuando todos los subdominios usen HTTPS.

## Límites y ancho de banda

Los límites de frecuencia y los presupuestos diarios de retransmisión se aplican a todas las
instancias. Revísalos en función de tu ancho de banda: `SOUSVIDE_PROXY_DAILY_BYTES` fija los bytes de
vídeo retransmitidos por usuario, o por IP sin sesión iniciada, por día UTC. Consulta
[límites de frecuencia y tamaño](../operate/limits.md). Para bloquear intentos abusivos de inicio de
sesión, usa el [filtro de fail2ban](../operate/monitoring.md#inicios-de-sesión-fallidos-y-fail2ban).

## Secretos y datos

- Mantén privados el volumen de datos y las copias de seguridad. El `auth-secret` generado en
  `SOUSVIDE_DATA_DIR` puede usarse para falsificar sesiones, y las copias de seguridad de la base de
  datos no lo incluyen.
- Ejecuta la imagen con su usuario predeterminado sin privilegios de root.
- Para rotar las claves de firma, consulta
  [ejecutarlo en internet](../install/reverse-proxy.md#exponer-la-instancia-a-internet).
- Configura `SOUSVIDE_METRICS_TOKEN` (al menos 32 caracteres) si necesitas métricas, o bloquea
  `/metrics` en el proxy. Sin token, `/metrics` devuelve 404 en producción. Consulta
  [monitorización](../operate/monitoring.md).

## Documentación en la instancia

Cada instancia sirve su propia documentación en `/docs`. Por defecto, está disponible para la
administración. Configura `SOUSVIDE_PUBLIC_DOCS=true` para que esté disponible para todo el mundo,
incluidos los visitantes sin sesión iniciada, incluso en una instancia privada. Esto es
independiente de `SOUSVIDE_ACCESS`; el resto de la instancia sigue protegido. Consulta
[acceso y cuentas](access.md#acceso-a-la-documentación) y [endpoints](../reference/endpoints.md#docs).

## Cuando ya esté en marcha

- Ejecuta las comprobaciones de [verifica el despliegue](../install/reverse-proxy.md#verificar-el-despliegue).
- Configura las [copias de seguridad](../operate/backups.md) y prueba una restauración.
- Lee [SECURITY.md](https://github.com/crutchcrew/sousvide/blob/main/SECURITY.md) para saber cómo
  informar de vulnerabilidades.
