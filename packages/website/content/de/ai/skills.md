---
title: Agent Skills
description: Installiere die sousvide-Agent-Skills, damit ein KI-Coding-Assistent eine Instanz installieren, konfigurieren, betreiben und ihre Fehler beheben kann.
---

Das Repository liefert Agent Skills im Format von [agentskills.io](https://agentskills.io) mit. Ein
KI-Coding-Assistent, der sie unterstützt, liest einen Skill, wenn deine Anfrage dazu passt, sodass
du ihn in normaler Sprache bitten kannst, eine Instanz einzurichten oder zu reparieren.

## Die Skills

| Skill                   | Wofür                                                            |
| ----------------------- | ---------------------------------------------------------------- |
| `sousvide-deploy`       | sousvide mit Docker Compose oder aus dem Quellcode installieren  |
| `sousvide-configure`    | Einstellungen wählen: Zugriff, Registrierung, Proxy, Limits      |
| `sousvide-operate`      | Die Instanz betreiben: Monitoring, Backups, Upgrades             |
| `sousvide-troubleshoot` | Probleme bei Wiedergabe, Konnektivität und Start diagnostizieren |

## Installation

Mit dem Befehl `skills`:

```sh
npx skills add crutchcrew/sousvide
```

Mit dem Plugin-Marketplace von Claude Code:

```text
/plugin marketplace add crutchcrew/sousvide
/plugin install sousvide@sousvide
```

## Nutzung

Beschreib die Aufgabe in deinen eigenen Worten, zum Beispiel „Installiere sousvide mit Docker
Compose hinter Caddy“ oder „Warum bricht die Wiedergabe nach einer Minute ab?“. Der Assistent wählt
den passenden Skill. Prüfe die Befehle, die er vorschlägt, bevor er sie auf einem Server ausführt,
besonders alles, was das Daten-Volume betrifft.

Die Dokumentation selbst in einem Format, das Assistenten gut lesen, findest du unter
[llms.txt](llms-txt.md).
