---
title: llms.txt
description: Wie Sprachmodelle und Coding-Assistenten die sousvide-Dokumentation als schlichtes Markdown lesen können.
---

Die Dokumentation gibt es in Formaten, die für Sprachmodelle und Coding-Assistenten gedacht sind,
nach der Konvention [llms.txt](https://llmstxt.org/).

| Datei             | Inhalt                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------ |
| `/llms.txt`       | Eine kurze Zusammenfassung und ein Link zu jeder Seite, mit je einer einzeiligen Beschreibung    |
| `/llms-full.txt`  | Alle Seiten in einer Datei, in der Reihenfolge der Seitenleiste, jeweils mit Titel und Quell-URL |
| `/docs/<page>.md` | Eine Seite als Markdown, mit Titel und Beschreibung am Anfang                                    |

Links in diesen Dateien sind absolut. In `llms.txt` und den Seitendateien zeigen sie auf die
`.md`-Version jeder Seite; die Zeile `Source:` jeder Seite in `llms-full.txt` nennt ihre Webadresse.

## Auf der Website und auf einer Instanz

Die Website liefert diese Dateien für das neueste Release aus. Jede Instanz liefert die Dateien für
die Version aus, die sie betreibt, unter denselben Pfaden auf ihrem eigenen Origin. Eine Instanz
unter `https://sousvide.example.com` liefert zum Beispiel `https://sousvide.example.com/llms.txt`
aus.

Der Zugriff auf die Dateien einer Instanz folgt `/docs`: Administratoren können sie immer lesen, und
alle können es, wenn `SOUSVIDE_PUBLIC_DOCS=true` gesetzt ist. Andernfalls bekommt eine abgemeldete
Anfrage nach diesen Dateien 401 (die Seiten leiten stattdessen zur Anmeldung weiter), und ein
angemeldeter Benutzer, der kein Admin ist, bekommt 404. Siehe
[Endpunkte](../reference/endpoints.md#docs).

## Nutzung

- Verweise einen Assistenten auf die `llms.txt` der Instanz, die du betreibst, damit seine Antworten
  zu deiner Version passen.
- Gib einem Assistenten die `.md`-URL einer einzelnen Seite, wenn du nur ein Thema brauchst.
- Für einen Assistenten, der Befehle auf deinem Server ausführen kann, installierst du stattdessen
  die [Agent Skills](skills.md); sie bringen ihm bei, wie man eine Instanz installiert, konfiguriert,
  betreibt und Fehler behebt.
