---
title: Endpunkte
description: Die Endpunkte für Health, Metriken, Dokumentation und llms.txt, die eine Instanz bereitstellt, und wer sie erreichen kann.
---

Diese Endpunkte sind für Betreiber, Monitoring und Werkzeuge gedacht. Sie sind keine stabile
öffentliche API.

| Pfad                          | Zweck                                                       | Zugriff                                                             |
| ----------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------- |
| `/healthz`                    | Liveness-Check, den der Healthcheck des Containers nutzt    | Immer offen, auch im privaten Modus                                 |
| `/readyz`                     | Readiness-Check                                             | Immer offen; Details mit dem Metrics-Token                          |
| `/metrics`                    | Prometheus-Metriken                                         | Bearer `SOUSVIDE_METRICS_TOKEN`; im Produktivbetrieb ohne Token 404 |
| `/docs`                       | Die Dokumentation für die Version, die die Instanz betreibt | Admins; mit `SOUSVIDE_PUBLIC_DOCS=true` alle                        |
| `/docs/<page>.md`             | Eine Dokumentationsseite als Markdown                       | Wie `/docs`                                                         |
| `/llms.txt`, `/llms-full.txt` | Dokumentationsindex und Volltext für Sprachmodelle          | Wie `/docs`                                                         |

## /healthz

`GET /healthz` liefert `200` mit `ok v<version>`, wenn die Datenbank erreichbar ist, und sonst `503`
mit `error v<version>`. Das Docker-Image prüft das alle 30 Sekunden.

## /readyz

`GET /readyz` liefert `200`, wenn Datenbank, Migrationen, Upstream-Circuits und der
Playback-Token-Minter bereit sind, oder `503`, wenn einer davon eingeschränkt ist. Ohne Token ist
der Body nur `ok` oder `degraded`. Mit `Authorization: Bearer <SOUSVIDE_METRICS_TOKEN>` liefert er
JSON mit `status` und einem `checks`-Objekt (`database`, `migrations`, `upstreams`, `minter`).
Antworten werden nie gecacht.

## /metrics

`GET /metrics` liefert Prometheus-Textmetriken. Wenn `SOUSVIDE_METRICS_TOKEN` gesetzt ist, sende
`Authorization: Bearer <token>`. Ohne Token liefert der Produktivbetrieb `404`; außerhalb des
Produktivbetriebs können nur direkte Loopback-Anfragen ohne Forwarding-Header abfragen. Unter
[Monitoring](../operate/monitoring.md) findest du einen Scrape-Job, das Grafana-Dashboard und Alerts.

## /docs

Jede Instanz liefert unter `/docs` die Dokumentation für die Version aus, die sie betreibt. Die
Seiten werden beim Build gebündelt, passen also immer zur laufenden Version.

- Administratoren können `/docs` immer öffnen.
- Mit `SOUSVIDE_PUBLIC_DOCS=true` können es alle, auch abgemeldete Besucher und auf Instanzen im
  privaten Zugriffsmodus.
- Andernfalls werden abgemeldete Besucher zur Anmeldung weitergeleitet (die Markdown-, Such- und
  `llms`-Dateien antworten stattdessen mit 401), und angemeldete Benutzer, die keine Admins sind,
  bekommen eine 404. Das gilt auch im öffentlichen Zugriffsmodus.

Häng `.md` an den Pfad einer Seite an, um ihre Markdown-Quelle zu bekommen, zum Beispiel
`/docs/install/docker.md`. Eine Instanz zeigt ihre Dokumentation in
der Sprache der Oberfläche; Seiten ohne Übersetzung erscheinen auf Englisch.

## /llms.txt und /llms-full.txt

`/llms.txt` listet die Dokumentationsseiten mit je einer einzeiligen Beschreibung. `/llms-full.txt`
enthält alle Seiten in einer Datei. Beide folgen der Konvention [llms.txt](https://llmstxt.org/) und
haben dieselben Zugriffsregeln wie `/docs`. Siehe [llms.txt](../ai/llms-txt.md).
