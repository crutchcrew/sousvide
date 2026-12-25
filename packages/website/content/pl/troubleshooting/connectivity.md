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
3. Przenieś serwer do innej sieci lub na inny adres, na przykład z centrum danych na łącze domowe,
   albo [wyślij jego ruch do YouTube przez proxy](#działanie-na-adresie-z-chmury). Żadne z tych
   rozwiązań nie gwarantuje sukcesu.
4. Zaktualizuj do [najnowszego wydania](../operate/upgrades.md), jeśli canary zgłasza zmianę
   parsera.
5. Poproś o pomoc, podając powyższe linie logu; zobacz
   [problemy z odtwarzaniem](playback.md#zgłaszanie-problemu).

## Działanie na adresie z chmury

YouTube pokazuje swoje sprawdzenie pod kątem botów wielu adresom z chmury i centrów danych. Jeśli
twój serwer działa na takim adresie, możesz wysyłać jego ruch do YouTube przez proxy HTTP, które ma
inny adres. To opcjonalne: sousvide łączy się bezpośrednio, dopóki nie ustawisz proxy.

Ustaw `SOUSVIDE_YOUTUBE_PROXY` na proxy HTTP obsługujące CONNECT. Każde zapytanie do hostów Google i
YouTube wychodzi wtedy przez nie: metadane, odtwarzanie, media, napisy, obrazy i feedy kanałów.
SponsorBlock, Return YouTube Dislike i pobieranie AiSList pozostają bezpośrednie.

Proxy musi wysyłać cały ten ruch z jednego adresu. Adresy URL wideo Google działają tylko z adresu,
który o nie poprosił, więc proxy przełączające się między adresami albo między IPv4 a IPv6 przerywa
odtwarzanie.

Gdy proxy jest ustawione, Google widzi w tych zapytaniach adres proxy zamiast adresu twojego
serwera. sousvide przekazuje proxy każdą nazwę hosta, więc to proxy ją rozwiązuje. To, co z kolei
ujawnia samo proxy, na przykład zapytania DNS wysyłane z twojej sieci, zależy od proxy. Jeśli proxy
nie działa, zapytania kończą się błędem: sousvide nie przechodzi na połączenie bezpośrednie.

Wymóg IPv4 i sprawdzenie `curl -4` powyżej dotyczą połączenia bezpośredniego. Aby sprawdzić drogę przez
proxy, uruchom to tam, skąd proxy jest osiągalne:

```sh
curl -x http://proxy:3128 -sS -o /dev/null -w '%{http_code}\n' https://www.youtube.com/
```

### Rotacja adresu

`SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL` jest dla proxy, które potrafi zmienić adres. Gdy zapytanie o
metadane albo zapytanie odtwarzacza dla filmu trafia na sprawdzenie pod kątem botów, sousvide wysyła
POST na ten URL i czeka do 45 sekund. Odpowiedź 2xx oznacza, że proxy ma nowy adres.

sousvide zaczyna wtedy od nowa wszystko, co należało do starego adresu: swoje klienty YouTube, z
nową tożsamością odwiedzającego, oraz zachowane adresy URL strumieni. Ponawia nieudane zapytanie
jeden raz. Jeśli i ono się nie powiedzie, widzisz zwykły błąd. Nowy adres nie gwarantuje, że YouTube
go zaakceptuje.

- O nowy adres prosi sprawdzenie pod kątem botów, a także wyszukiwanie, na które Google odpowiada
  stroną „Sorry...”. Film prywatny albo z ograniczeniem wiekowym
  tego nie robi.
- Zapytania, które zawodzą w tym samym czasie, współdzielą jedną rotację.
- Rotacje dzieli co najmniej 60 sekund i jest ich najwyżej trzy w ciągu dowolnych 30 minut. Kolejne
  są pomijane.
- Wyszukiwania dostają najwyżej jedną z tych trzech rotacji, i to tylko wtedy, gdy od 15 minut nikt
  nie otwierał ani nie odtwarzał filmu przez instancję, bo rotacja może zatrzymać odtwarzane filmy. Do tego czasu
  odrzucone wyszukiwanie pokazuje zwykły błąd. Te 15 minut liczy się od nowa także po ponownym
  uruchomieniu sousvide. Jeśli ktoś ciągle coś ogląda, wyszukiwanie pozostaje odrzucane, dopóki
  odtwarzanie się nie skończy albo samodzielnie nie zmienisz adresu proxy. Uruchom potem sousvide
  ponownie, bo przechowuje adresy URL strumieni ze starego adresu.
- Rotacja z powodu sprawdzenia pod kątem botów nie czeka: film, który już był odtwarzany, może się
  zatrzymać, bo adresy URL jego strumieni należą do starego adresu. Po każdej rotacji dotyczy to też
  filmu wstrzymanego na dłużej niż 15 minut. Odśwież stronę.
- Każda rotacja zapisuje linię logu `[youtube-proxy] rotation result=...` z powodem i jest liczona w
  `sousvide_youtube_proxy_rotations_total` według `result` (`ok`, `failed` lub `skipped`). Gdy
  rotacje są pomijane z tej samej przyczyny, logowana jest tylko pierwsza.
