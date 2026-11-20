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
   einem Rechenzentrum an einen Heimanschluss. Beides funktioniert nicht garantiert.
4. Aktualisiere auf das [neueste Release](../operate/upgrades.md), wenn der Canary eine
   Parser-Änderung meldet.
5. Bitte mit den Log-Zeilen von oben um Hilfe; siehe
   [Probleme bei der Wiedergabe](playback.md#ein-problem-melden).
