---
title: Monitorización
description: Comprobaciones de estado, métricas de Prometheus, el panel de Grafana y fail2ban para los inicios de sesión fallidos.
---

## Comprobaciones de estado y métricas

`GET /healthz` es la comprobación de actividad del contenedor. `GET /readyz` devuelve 200 cuando la
base de datos, las migraciones, los circuitos upstream y el generador de tokens de reproducción
están listos, o 503 cuando el servicio está degradado.

Configura `SOUSVIDE_METRICS_TOKEN` con un token privado de al menos 32 caracteres. `GET /metrics`
sirve métricas de texto de Prometheus cuando recibe `Authorization: Bearer <token>`. Si no hay token
configurado, en producción devuelve 404; fuera de producción solo pueden hacer scraping los
clientes conectados directamente por loopback. Las cabeceras de cliente reenviadas no se usan para
esta decisión. El mismo bearer token habilita comprobaciones detalladas en JSON en `/readyz`; sin
él, la disponibilidad devuelve solo un estado.

Una tarea de scraping de Prometheus (sustituye el destino por la dirección de la app accesible desde
Prometheus):

```yaml
scrape_configs:
  - job_name: sousvide
    honor_labels: true
    metrics_path: /metrics
    static_configs:
      - targets: ['sousvide:7676']
    authorization:
      type: Bearer
      credentials_file: /etc/prometheus/secrets/sousvide-token
```

Pon solo el token en el archivo de credenciales y restringe sus permisos. Para un destino HTTPS
remoto, configura `scheme: https` y usa su nombre de host y su puerto TLS. Conserva la etiqueta `job`
de la aplicación con `honor_labels: true`.

Importa [el panel de Grafana](https://github.com/crutchcrew/sousvide/blob/main/deploy/grafana-dashboard.json) y carga
[las alertas de Prometheus](https://github.com/crutchcrew/sousvide/blob/main/deploy/prometheus-alerts.yml) con `rule_files` de Prometheus. Cubren
peticiones, streams del proxy, caché, circuitos upstream, tareas, PO tokens, SQLite y comprobaciones
canario.

## Inicios de sesión fallidos y fail2ban

Cada fallo por credenciales incorrectas (una contraseña errónea al iniciar sesión, al cambiar la
contraseña o al eliminar la cuenta) registra una línea con nivel `warn` (los rechazos por límite de
frecuencia o por espera progresiva no se registran), con la IP del cliente obtenida como se describe
en `SOUSVIDE_TRUST_PROXY` (la dirección real, así que incluye ahí tu proxy) y el nombre de usuario
codificado con porcentajes. La contraseña nunca se registra:

```
[auth] signin failed ip=203.0.113.7 user=alice
```

Un filtro de fail2ban de ejemplo, `/etc/fail2ban/filter.d/sousvide.conf` (apunta una jail al log del
contenedor o del servicio):

```ini
[Definition]
failregex = \[auth\] signin failed ip=<HOST> user=\S*$
```

Una jail de fail2ban también necesita una fuente de logs. Con systemd, usa el backend del journal
con un filtro para tu servicio; con Docker, reenvía los logs del contenedor a un archivo y usa ese
archivo como `logpath`. Elige `maxretry`, `findtime` y `bantime` según tus usuarios. Comprueba las
coincidencias con `fail2ban-regex` antes de activar la jail. Detrás de un reverse proxy, aplica los
bloqueos donde llegan las conexiones reales de los clientes, normalmente en el host del proxy; un
cortafuegos en el host de la app puede ver solo la dirección del proxy.
