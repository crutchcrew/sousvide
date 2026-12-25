---
title: YouTube-Konnektivität
description: Warum YouTube eine Server-Adresse blockieren kann und warum sousvide seinen Upstream-Verkehr auf IPv4 festlegt.
---

YouTube kann die ausgehende IP eines Servers blockieren oder ihr Challenges stellen.
Rechenzentrumsadressen können davon betroffen sein, selbst wenn die Wiedergabe über einen privaten Anschluss
funktioniert. Eine private Adresse ist keine Garantie für Zugriff, und sousvide kann nicht
garantieren, dass die IP eines Hosting-Anbieters funktioniert.

IPv6 ist im aktuellen Wiedergabepfad kein Ausweg. sousvide legt seinen gemeinsamen
Upstream-Transport auf IPv4 fest, damit die Player-Anfrage und die Medienanfragen dieselbe Adresse
nutzen: Google-Video-URLs sind an die IP gebunden, die sie angefordert hat. Das verhindert
Stillstände durch den Wechsel zwischen IPv4 und IPv6; eine IP-Sperre hebt es nicht auf. Der
Wiedergabepfad braucht funktionierendes ausgehendes IPv4, auch auf einem Dual-Stack-Host.

## Wie du erkennst, ob YouTube deinen Server blockiert

Achte auf diese Anzeichen:

- **Eine Videoseite sagt „YouTube is blocking this server“.** Der Server hat für das Video den
  Bot-Check von YouTube erhalten („Sign in to confirm you're not a bot“). Die Player-API antwortet
  mit `503` und `blocked`. Die Seite sagt, dass sich das meist innerhalb weniger Stunden von selbst
  erledigt.
- **Ein Banner sagt „YouTube is unreachable right now. Showing saved data.“** Der Circuit für Feeds
  oder das Surfen ist nach wiederholten Fehlschlägen offen. Das Log enthält
  `[upstream] <name>: open (<n> failures)`, wenn er sich öffnet, und danach eine Zeile für jede
  Zustandsänderung. `/readyz` meldet `upstreams` als false, solange der Browse- oder
  Player-Circuit offen ist; nutze das [Metrics-Token](../operate/monitoring.md), um die Details zu
  sehen.
- **Administratoren sehen „YouTube changed: <check> parser(s) failing“.** Ein stündlich laufender
  Canary-Check hat eine Antwort gefunden, die er nicht mehr parsen kann, und das Log enthält
  `[canary] <check>: shape changed`. Das deutet auf eine Änderung bei YouTube hin, nicht auf deine
  IP.

Um zu prüfen, ob der Host YouTube überhaupt über IPv4 erreicht, führe das auf dem Server aus:

```sh
curl -4 -sS -o /dev/null -w '%{http_code}\n' https://www.youtube.com/
```

Ein `200` bedeutet, dass ausgehendes IPv4-HTTPS funktioniert. Es beweist nicht, dass YouTube an diese
Adresse Videos ausliefert, denn der Bot-Check wird auf die Player-Anfragen angewendet.

## Was du tun kannst

1. Warte ein paar Stunden und versuch es erneut; Sperren heben sich oft von selbst auf.
2. Stell sicher, dass ausgehendes IPv4 funktioniert und nichts auf dem Host den Verkehr deines
   Servers über verschiedene Adressen hinausschickt.
3. Zieh mit dem Server in ein anderes Netzwerk oder auf eine andere Adresse um, zum Beispiel aus
   einem Rechenzentrum an einen Heimanschluss, oder
   [leite seinen YouTube-Verkehr über einen Proxy](#betrieb-auf-einer-cloud-adresse). Nichts davon
   funktioniert garantiert.
4. Aktualisiere auf das [neueste Release](../operate/upgrades.md), wenn der Canary eine
   Parser-Änderung meldet.
5. Bitte mit den Log-Zeilen von oben um Hilfe; siehe
   [Probleme bei der Wiedergabe](playback.md#ein-problem-melden).

## Betrieb auf einer Cloud-Adresse

YouTube zeigt vielen Cloud- und Rechenzentrumsadressen seinen Bot-Check. Läuft dein Server auf einer
solchen Adresse, kannst du seinen YouTube-Verkehr über einen HTTP-Proxy mit einer anderen Adresse
leiten. Das ist optional: sousvide verbindet sich direkt, solange du keinen Proxy setzt.

Setze `SOUSVIDE_YOUTUBE_PROXY` auf einen HTTP-Proxy, der CONNECT unterstützt. Jede Anfrage an
Google- und YouTube-Hosts läuft dann über ihn: Metadaten, Wiedergabe, Medien, Untertitel, Bilder und
Kanal-Feeds. SponsorBlock, Return YouTube Dislike und der AiSList-Download bleiben direkt.

Der Proxy muss diesen gesamten Verkehr von einer einzigen Adresse aus senden. Google-Video-URLs
funktionieren nur von der Adresse aus, die sie angefragt hat. Ein Proxy, der zwischen Adressen oder
zwischen IPv4 und IPv6 wechselt, unterbricht deshalb die Wiedergabe.

Mit einem Proxy sieht Google bei diesen Anfragen die Adresse des Proxys statt der deines Servers.
sousvide übergibt dem Proxy jeden Hostnamen, sodass der Proxy ihn auflöst. Was der Proxy seinerseits
preisgibt, etwa DNS-Abfragen aus deinem Netzwerk, hängt vom Proxy ab. Fällt der Proxy aus, schlagen
die Anfragen fehl: sousvide weicht nicht auf eine direkte Verbindung aus.

Die IPv4-Voraussetzung und die Prüfung mit `curl -4` oben gelten für eine direkte Verbindung. Den Weg
über den Proxy prüfst du dort, wo der Proxy erreichbar ist:

```sh
curl -x http://proxy:3128 -sS -o /dev/null -w '%{http_code}\n' https://www.youtube.com/
```

### Adressrotation

`SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL` ist für einen Proxy gedacht, der seine Adresse wechseln kann.
Trifft die Metadaten- oder Player-Anfrage eines Videos auf den Bot-Check, sendet sousvide einen POST
an diese URL und wartet bis zu 45 Sekunden. Eine 2xx-Antwort bedeutet, dass der Proxy eine neue
Adresse hat.

sousvide setzt dann alles zurück, was zur alten Adresse gehörte: seine YouTube-Clients, die eine
neue Besucheridentität bekommen, und die Stream-URLs, die es aufbewahrt hatte. Danach versucht es
die fehlgeschlagene Anfrage noch einmal. Schlägt auch das fehl, siehst du den üblichen Fehler. Eine
neue Adresse garantiert nicht, dass YouTube sie akzeptiert.

- Der Bot-Check fordert eine neue Adresse an, ebenso eine Suche, die Google mit seiner Seite
  „Sorry...“ beantwortet. Ein privates oder altersbeschränktes Video nicht.
- Anfragen, die gleichzeitig fehlschlagen, teilen sich eine Rotation.
- Zwischen Rotationen liegen mindestens 60 Sekunden, und es gibt höchstens drei in 30 Minuten.
  Weitere werden übersprungen.
- Suchen bekommen höchstens eine dieser drei Rotationen, und nur, wenn seit 15 Minuten niemand über
  die Instanz ein Video geöffnet oder abgespielt hat, denn eine Rotation kann laufende Videos anhalten. Bis dahin
  zeigt eine abgelehnte Suche den üblichen Fehler. Auch nach einem Neustart von sousvide beginnen die
  15 Minuten von vorn. Sieht immer jemand ein Video an, bleibt die Suche abgelehnt, bis die Wiedergabe
  endet oder du die Adresse des Proxys selbst wechselst. Starte sousvide danach neu, denn es
  bewahrt Stream-URLs der alten Adresse auf.
- Eine Rotation wegen des Bot-Checks wartet nicht: Ein Video, das bereits lief, kann stehen bleiben,
  weil seine Stream-URLs zur alten Adresse gehören. Nach jeder Rotation gilt das auch für ein Video,
  das länger als 15 Minuten pausiert war. Lade die Seite neu.
- Jede Rotation schreibt eine Log-Zeile `[youtube-proxy] rotation result=...` mit ihrem Grund und
  zählt in `sousvide_youtube_proxy_rotations_total` nach `result` (`ok`, `failed` oder `skipped`).
  Solange Rotationen aus demselben Grund übersprungen werden, wird nur die erste protokolliert.
