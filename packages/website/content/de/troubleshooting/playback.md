---
title: Probleme bei der Wiedergabe
description: Was die häufigen Symptome bei der Wiedergabe bedeuten, wie du das Server-Log liest und wie du Wiedergabe-Diagnosen sendest.
---

Diese Seite behandelt die Probleme, gegen die ein Benutzer oder Betreiber etwas tun kann.

## Wie die Wiedergabe ausgeliefert wird

Der Browser fragt den Server nach einem Video. Der Server fragt YouTube und gibt die Details zum
Stream zurück, und der Browser holt die Medien dann über den Server, sodass er nie Kontakt zu Google
aufnimmt. Die meisten Videos laufen als direkte Streams. Livestreams nutzen ein DASH-Manifest. Wenn
YouTube den direkten Weg verweigert, weicht der Player auf SABR aus, das ein
Proof-of-Origin-Token (PO-Token) braucht, das der Server erzeugt.

## Symptome

| Symptom                                                                | Wahrscheinliche Ursache                                                       | Was du tun kannst                                                                                                            |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Die Wiedergabe bricht bei einem SABR-Video nach etwa einer Minute ab   | Das PO-Token fehlt oder wird abgelehnt                                        | Such im Server-Log nach Zeilen mit `[po-token]`. Aktualisiere auf das neueste Release und melde es, wenn es bestehen bleibt. |
| Viele fehlgeschlagene Medienanfragen, dann etwa 15 Sekunden Stillstand | Wiedergabeanfragen verlassen deinen Server über verschiedene IP-Adressen      | Halte ausgehendes IPv4 funktionsfähig; siehe [YouTube-Konnektivität](connectivity.md).                                       |
| Der Player meldet einen Fehler, mit Zeilen mit `[po-token]` im Log     | YouTube hat seine Challenge geändert                                          | Aktualisiere auf das neueste Release und melde es, wenn es bestehen bleibt.                                                  |
| Der Player dreht sich endlos und es erscheinen keine Medienanfragen    | Der Browser-Tab war im Hintergrund, oder der Player-Code wurde nicht geladen  | Hol den Tab in den Vordergrund und lade die Seite neu.                                                                       |
| Ein Livestream zeigt einen Fehler oder dreht sich und erholt sich nie  | Die URLs des Streams sind abgelaufen, oder ihr Host setzt Verbindungen zurück | Der Player lädt die Wiedergabe selbst neu. Erholt sie sich nicht, lade die Seite neu.                                        |
| Jedes Video schlägt auf einem bestimmten Server fehl                   | YouTube blockiert die IP-Adresse des Servers oder stellt ihr Challenges       | Siehe [YouTube-Konnektivität](connectivity.md).                                                                              |

## Das Server-Log lesen

Der Server loggt ungewöhnliche Wiedergabe-Ereignisse mit diesen Präfixen:

- `[sabr]`: ungewöhnliche SABR-Antworten.
- `[proxy]`: Upstream-Fehler beim Weiterleiten von Medien.
- `[limit]`: Drosselung durch die [Rate- und Größenlimits](../operate/limits.md).
- `[po-token]`: Probleme mit dem Minter für Proof-of-Origin-Tokens.
- `[playback-diag]`: Ereignisse, die von Browsern gesendet werden, die Diagnosen zugestimmt haben.

Die ersten drei und `[po-token]` werden immer geloggt. Filtere sie mit:

```sh
docker compose logs sousvide 2>&1 | grep -E '\[(sabr|proxy|limit|po-token|playback-diag)\]'
```

## Wiedergabe-Diagnosen senden

Schalte **Settings → Player → Send playback diagnostics** ein, um Stillstands- und Streaming-Ereignisse
an deinen Server zu senden. Standardmäßig ist das aus. Jeder Batch enthält eine
Wiedergabe-Sitzungs-ID, die Video-ID, das Protokoll und den User-Agent des Browsers, ohne Video-URLs,
Tokens oder Cookies. Jeder Upload darf bis zu 500 Ereignisse enthalten und ist auf 64 KB begrenzt.
Schaltest du die Einstellung aus, werden weitere Uploads abgelehnt; lade einen offenen Player neu,
damit er aufhört, Ereignisse zu sammeln.

## Ein Problem melden

Gib die Release-Version (die `/healthz` anzeigt), die Video-ID, ob es ein Livestream ist, und die
relevanten Log-Zeilen an. Füge keine Tokens oder Geheimnisse ein. In
[SUPPORT.md](https://github.com/crutchcrew/sousvide/blob/main/SUPPORT.md) steht, wo du fragen kannst.
