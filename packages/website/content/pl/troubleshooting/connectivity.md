---
title: Łączność z YouTube
description: Dlaczego YouTube może zablokować adres serwera i dlaczego sousvide przypina swój ruch upstream do IPv4.
---

YouTube może blokować wychodzący adres IP serwera albo stawiać mu wyzwania. Adresy z centrów danych
mogą się z tym spotkać nawet wtedy, gdy odtwarzanie działa z łącza domowego. Adres domowy nie gwarantuje
dostępu, a sousvide nie może zagwarantować, że adres IP od dostawcy hostingu będzie działał.

IPv6 nie jest obejściem w obecnej ścieżce odtwarzania. sousvide przypina swój współdzielony transport
upstream do IPv4, żeby żądanie odtwarzacza i żądania multimediów używały tego samego adresu: adresy
URL wideo Google są powiązane z adresem IP, który o nie poprosił. Zapobiega to zawieszeniom
spowodowanym przełączaniem między IPv4 a IPv6; nie usuwa blokady adresu IP. Ścieżka odtwarzania
wymaga działającego wychodzącego IPv4 nawet na hoście dual-stack.

## Jak sprawdzić, czy YouTube blokuje twój serwer

Szukaj tych oznak:

- **Strona oglądania mówi „YouTube is blocking this server”.** Serwer otrzymał dla tego filmu
  sprawdzenie YouTube pod kątem botów („Sign in to confirm you're not a bot”). API odtwarzacza
  odpowiada `503` z `blocked`. Strona informuje, że zwykle mija to samo w ciągu kilku godzin.
- **Baner mówi „YouTube is unreachable right now. Showing saved data.”** Obwód dla feedów lub
  przeglądania jest otwarty po powtarzających się błędach. Log zawiera
  `[upstream] <name>: open (<n> failures)`, gdy obwód się otwiera, oraz linię dla każdej późniejszej
  zmiany stanu. `/readyz` zgłasza `upstreams` jako false, dopóki obwód przeglądania lub odtwarzacza
  jest otwarty; użyj [tokenu metryk](../operate/monitoring.md), żeby zobaczyć szczegóły.
- **Administratorzy widzą „YouTube changed: <check> parser(s) failing”.** Kontrola canary, która
  uruchamia się co godzinę, trafiła na odpowiedź, której nie potrafi już sparsować, a log zawiera
  `[canary] <check>: shape changed`. Wskazuje to na zmianę po stronie YouTube, a nie na twój adres IP.

Aby sprawdzić, czy host w ogóle może połączyć się z YouTube przez IPv4, uruchom na serwerze:

```sh
curl -4 -sS -o /dev/null -w '%{http_code}\n' https://www.youtube.com/
```

`200` oznacza, że wychodzący HTTPS po IPv4 działa. Nie dowodzi to, że YouTube będzie serwować wideo
na ten adres, bo sprawdzenie pod kątem botów dotyczy żądań odtwarzacza.

## Co zrobić

1. Odczekaj kilka godzin i spróbuj ponownie; blokady często znikają same.
2. Upewnij się, że wychodzący IPv4 działa i że nic na hoście nie wysyła ruchu twojego serwera
   z różnych adresów.
3. Przenieś serwer do innej sieci lub na inny adres, na przykład z centrum danych na łącze domowe.
   Żadne z tych rozwiązań nie gwarantuje sukcesu.
4. Zaktualizuj do [najnowszego wydania](../operate/upgrades.md), jeśli canary zgłasza zmianę
   parsera.
5. Poproś o pomoc, podając powyższe linie logu; zobacz
   [problemy z odtwarzaniem](playback.md#zgłaszanie-problemu).
