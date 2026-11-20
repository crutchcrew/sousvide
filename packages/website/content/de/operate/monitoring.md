---
title: Monitoring
description: Health-Checks, Prometheus-Metriken, das Grafana-Dashboard und fail2ban für fehlgeschlagene Anmeldungen.
---

## Health-Checks und Metriken

`GET /healthz` ist der Liveness-Check des Containers. `GET /readyz` liefert 200, wenn Datenbank,
Migrationen, Upstream-Circuits und der Playback-Token-Minter bereit sind, oder 503, wenn etwas
eingeschränkt ist.

Setze `SOUSVIDE_METRICS_TOKEN` auf ein privates Token mit mindestens 32 Zeichen. `GET /metrics`
liefert Prometheus-Textmetriken, wenn `Authorization: Bearer <token>` mitgeschickt wird. Ohne
konfiguriertes Token liefert der Produktivbetrieb 404; außerhalb des Produktivbetriebs können nur
direkte Loopback-Clients abfragen. Weitergeleitete Client-Header spielen für diese Entscheidung keine
Rolle. Dasselbe Bearer-Token schaltet detaillierte JSON-Prüfungen auf `/readyz` frei; ohne es
liefert die Readiness-Prüfung nur einen Status.

Ein Prometheus-Scrape-Job (ersetze das Ziel durch die App-Adresse, die Prometheus erreicht):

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

Leg nur das Token in die Credentials-Datei und schränke ihre Berechtigungen ein. Für ein entferntes
HTTPS-Ziel setzt du `scheme: https` und nutzt seinen Hostnamen und TLS-Port. Behalte das
`job`-Label der Anwendung mit `honor_labels: true` bei.

Importiere [das Grafana-Dashboard](https://github.com/crutchcrew/sousvide/blob/main/deploy/grafana-dashboard.json)
und lade [die Prometheus-Alerts](https://github.com/crutchcrew/sousvide/blob/main/deploy/prometheus-alerts.yml)
über die Prometheus-`rule_files`. Sie decken Anfragen, Proxy-Streams, Cache, Upstream-Circuits,
Jobs, PO-Tokens, SQLite und Canary-Prüfungen ab.

## Fehlgeschlagene Anmeldungen und fail2ban

Jeder Fehlschlag wegen falscher Zugangsdaten (ein falsches Passwort bei Anmeldung, Passwortänderung
oder Kontolöschung) schreibt eine Zeile auf `warn` ins Log (Ablehnungen durch Rate-Limit und Backoff
werden nicht geloggt), mit der Client-IP, die wie unter `SOUSVIDE_TRUST_PROXY` beschrieben ermittelt
wird (die echte Adresse, also trag deinen Proxy dort ein), und dem prozentkodierten Benutzernamen.
Das Passwort wird nie geloggt:

```
[auth] signin failed ip=203.0.113.7 user=alice
```

Ein Beispiel-Filter für fail2ban, `/etc/fail2ban/filter.d/sousvide.conf` (richte ein Jail auf das
Container- oder Dienst-Log aus):

```ini
[Definition]
failregex = \[auth\] signin failed ip=<HOST> user=\S*$
```

Ein fail2ban-Jail braucht außerdem eine Log-Quelle. Für systemd nutzt du das Journal-Backend mit
einem Match auf deinen Dienst; für Docker leitest du die Container-Logs in eine Datei und nutzt diese
Datei als `logpath`. Wähle `maxretry`, `findtime` und `bantime` passend zu deinen Benutzern. Prüfe
die Treffer mit `fail2ban-regex`, bevor du das Jail aktivierst. Hinter einem Reverse Proxy setzt du
Sperren dort durch, wo die echten Client-Verbindungen ankommen, meist auf dem Proxy-Host; eine
Firewall auf dem App-Host sieht womöglich nur die Adresse des Proxys.
