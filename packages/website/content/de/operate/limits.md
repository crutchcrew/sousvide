---
title: Rate- und Größenlimits
description: Rate-Limits pro Route, Größenlimits für Uploads und Anmeldesperren, und worauf sich die Zahlen beziehen.
---

Limits gelten pro Prozess und liegen im Speicher (ein Neustart setzt sie zurück). Buckets sind nach
Client-IP geschlüsselt, bei Routen für angemeldete Nutzer nach Nutzer; wie die IP ermittelt wird, steht unter
[Proxy-Konfiguration](../reference/environment-variables.md#öffentliche-url-proxys-und-https). Über einem
Limit antworten JSON-Routen mit `429` und `Retry-After`; die Anmelde- und Registrierungsformulare leiten
mit einer Fehlermeldung zurück. Siehe die
[Definitionen der Limits](https://github.com/crutchcrew/sousvide/blob/main/packages/app/src/server/limits.ts).

| Route                                | Limit                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anmeldung                            | 5 pro Minute pro IP und Nutzername, 30 pro Minute pro IP (Passwortänderung und Kontolöschung teilen sich diese Limits und die Sperren unten); bei IPv6 zusätzlich 20 pro Minute pro /48 und Nutzername und 120 pro Minute pro /48                                                                                                 |
| Registrierung                        | 3 pro Stunde pro IP                                                                                                                                                                                                                                                                                                               |
| Einladungen                          | Das Prüfen eines Codes und das Registrieren mit einem Code teilen sich 5 Versuche pro IP, aufgefüllt mit 10 pro Stunde (bei IPv6 zusätzlich 20, aufgefüllt mit 40 pro Stunde, pro /48); sie zählen außerdem gegen 100 pro Stunde für die ganze Instanz, und wenn diese aufgebraucht sind, wird eine Warnung protokolliert         |
| TV-Kopplung                          | Neue Codes: Burst von 10, dann 1 pro Minute, pro IP (bei IPv6 zusätzlich ein Burst von 40, dann 4 pro Minute, pro /48). Einen Code nachschlagen, bestätigen oder ablehnen: Burst von 10, dann 1 pro 10 Sekunden, pro Nutzer und pro IP. Ein TV, das öfter als alle 5 Sekunden abfragt, wird aufgefordert, langsamer zu werden     |
| Suche                                | Burst von 30, dann 1 pro 2 Sekunden, pro Nutzer (pro IP, wenn abgemeldet)                                                                                                                                                                                                                                                         |
| Schreiben des Wiedergabefortschritts | Burst von 60, dann 1 pro Sekunde, pro Nutzer; Body höchstens 1 KiB                                                                                                                                                                                                                                                                |
| Importe                              | Uploads von Verlauf, Dateiexport und Takeout 200 MiB (auf die Festplatte gestreamt); Abo- und Playlist-Dateien je 5 MiB; Playlist-Batch 50 MiB plus 64 KiB Multipart-Overhead; höchstens 50.000 Verlaufseinträge pro Nutzer (die neuesten bleiben), zwei Verlaufsimporte gleichzeitig (503 mit Retry-After: 30, wenn ausgelastet) |
| Avatar-Upload                        | 2 MiB, abgelehnt schon während der Body eingeht; das gespeicherte Bild wird zu WebP neu kodiert                                                                                                                                                                                                                                   |
| Gravatar-Import                      | 10 pro Stunde pro Nutzer; der Server liest höchstens 2 MiB von gravatar.com, mit einem Timeout von 5 s                                                                                                                                                                                                                            |
| Player-Auflösungen                   | Burst von 20, dann 1 pro 3 Sekunden, pro Nutzer (pro IP, wenn abgemeldet)                                                                                                                                                                                                                                                         |
| Player-Proxy                         | Burst von 120 Anfragen, dann 4 pro Sekunde; 6 gleichzeitige Videostreams und `SOUSVIDE_PROXY_DAILY_BYTES` pro Tag pro Nutzer (pro IP, wenn abgemeldet); POST-Body höchstens 1 MiB                                                                                                                                                 |
| AirPlay und HLS                      | Burst von 500 Anfragen, dann 4 pro Sekunde, pro IP, für das signierte HLS, das AirPlay-Empfänger und die nativen Apps in Entwicklung abrufen; die Stream- und Byte-Limits des Player-Proxys gelten ebenfalls                                                                                                                      |
| Anonyme Seiten                       | Nur im öffentlichen Modus, abgemeldete Besucher, `/watch`, `/playlist`, `/@handle`, `/shorts`: Burst von 30, dann 1 pro 2 Sekunden pro Client, und Burst von 120, dann 2 pro Sekunde für alle anonymen Clients zusammen. Darüber: `429` mit `Retry-After`                                                                         |
| Anonyme Bilder                       | Nur im öffentlichen Modus, abgemeldete Besucher, `/_image`: Burst von 300, dann 5 pro Sekunde pro Client, und Burst von 1000, dann 20 pro Sekunde für alle anonymen Clients zusammen. Darüber: `429`                                                                                                                              |

Die Tabellen für Rate-Limits und Sperren sind auf 50.000 Einträge begrenzt. Ein Eintrag, der noch
begrenzt, wird nie verdrängt: Ist die Tabelle voller aktiver Einträge, wird ein neuer Client oder
Nutzername für ein paar Sekunden abgewiesen, bis einer inaktiv wird, sodass eine Flut von Adressen (ein
IPv6-/48 enthält 65.536 /64-Netze) niemandes Zähler zurücksetzen kann. In den Rate-Limit-Tabellen darf
jedes Netz (ein IPv6-/48 oder eine einzelne IPv4-Adresse) oder jeder angemeldete Nutzer höchstens 1.000
Einträge belegen, sodass ein Netz die Tabelle nicht für alle anderen füllen kann. Die Tabelle der
Anmeldesperren hat nur die allgemeine Obergrenze von 50.000 Einträgen.

Über das Rate-Limit hinaus hat die Anmeldung zwei Sperrebenen (unbekannte Nutzernamen verhalten sich
genauso, sodass keine der beiden verrät, welche existieren; beide antworten wie ein Rate-Limit):

- **Pro Nutzername und Client.** Ein Nutzername, dessen Anmeldung innerhalb von 15 Minuten von einem
  Client aus (IPv6 pro /64 gezählt) 10-mal fehlschlägt, wird für diesen Client gesperrt: 30 Sekunden,
  mit jedem weiteren Fehlschlag verdoppelt bis zu 15 Minuten. Eine erfolgreiche Anmeldung hebt die Sperre
  auf. Andere IPs sind nicht betroffen, sodass ein Angreifer den echten Nutzer nicht aussperren kann.
- **Pro Nutzername, alle Clients.** Bei mehr als 100 Fehlschlägen in 15 Minuten über alle IPs hinweg
  akzeptiert der Nutzername nur noch einen Versuch pro 5 Sekunden von jedem Client, der sich noch nie
  mit ihm angemeldet hat. Ein Client, der sich in den letzten 30 Tagen damit angemeldet hat, wird nie
  gebremst. Diese erfolgreichen Paare werden nur im Speicher gehalten, ein Neustart vergisst sie also,
  bis sich der Inhaber erneut anmeldet.

Fehlgeschlagene Anmeldungen werden für fail2ban protokolliert; siehe [fehlgeschlagene Anmeldungen und fail2ban](monitoring.md#fehlgeschlagene-anmeldungen-und-fail2ban).
