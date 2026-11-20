---
title: Problemy z odtwarzaniem
description: Co oznaczają typowe objawy problemów z odtwarzaniem, jak czytać log serwera i jak wysyłać diagnostykę odtwarzania.
---

Ta strona opisuje problemy, z którymi użytkownik lub operator może coś zrobić.

## Jak serwowane jest odtwarzanie

Przeglądarka prosi serwer o film. Serwer pyta YouTube i zwraca szczegóły strumienia, a przeglądarka
pobiera potem multimedia przez serwer, więc nigdy nie łączy się z Google. Większość filmów jest
odtwarzana jako bezpośrednie strumienie. Transmisje na żywo używają manifestu DASH. Gdy YouTube
odmawia bezpośredniej ścieżki, odtwarzacz przełącza się na SABR, który wymaga tokenu
proof-of-origin (PO) generowanego przez serwer.

## Objawy

| Objaw                                                                          | Prawdopodobna przyczyna                                             | Co zrobić                                                                                                           |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Odtwarzanie filmu SABR zatrzymuje się po mniej więcej minucie                  | Brakuje tokenu PO albo został odrzucony                             | Poszukaj linii `[po-token]` w logu serwera. Zaktualizuj do najnowszego wydania i zgłoś problem, jeśli nie ustępuje. |
| Wiele nieudanych żądań multimediów, a potem zawieszenie na około 15 sekund     | Żądania odtwarzania wychodzą z twojego serwera z różnych adresów IP | Zadbaj o działający ruch wychodzący IPv4; zobacz [łączność z YouTube](connectivity.md).                             |
| Odtwarzacz zgłasza błąd, a w logu są linie `[po-token]`                        | YouTube zmienił swoje wyzwanie                                      | Zaktualizuj do najnowszego wydania i zgłoś problem, jeśli nie ustępuje.                                             |
| Odtwarzacz kręci się bez końca i nie pojawiają się żadne żądania multimediów   | Karta przeglądarki była ukryta albo kod odtwarzacza nie wczytał się | Przenieś kartę na pierwszy plan i odśwież stronę.                                                                   |
| Transmisja na żywo pokazuje błąd albo kręci się i nigdy nie wraca do działania | Adresy URL strumienia wygasły albo ich host resetuje połączenia     | Odtwarzacz sam wczytuje odtwarzanie ponownie. Jeśli to nie pomoże, odśwież stronę.                                  |
| Każdy film zawodzi na jednym serwerze                                          | YouTube blokuje adres IP serwera lub stawia mu wyzwania             | Zobacz [łączność z YouTube](connectivity.md).                                                                       |

## Czytanie logu serwera

Serwer loguje nietypowe zdarzenia odtwarzania z tymi prefiksami:

- `[sabr]`: nietypowe odpowiedzi SABR.
- `[proxy]`: błędy upstream podczas przekazywania multimediów.
- `[limit]`: dławienie wynikające z [limitów liczby żądań i rozmiaru](../operate/limits.md).
- `[po-token]`: problemy z generatorem tokenów proof-of-origin.
- `[playback-diag]`: zdarzenia wysyłane przez przeglądarki, które włączyły diagnostykę.

Pierwsze trzy oraz `[po-token]` są logowane zawsze. Odfiltrujesz je tak:

```sh
docker compose logs sousvide 2>&1 | grep -E '\[(sabr|proxy|limit|po-token|playback-diag)\]'
```

## Wysyłanie diagnostyki odtwarzania

Włącz **Settings → Player → Send playback diagnostics**, żeby wysyłać do swojego serwera zdarzenia
dotyczące zawieszeń i streamowania. Domyślnie jest wyłączone. Każda paczka zawiera ID sesji
odtwarzania, ID filmu, protokół i user agent przeglądarki, bez adresów URL filmów, tokenów i cookies.
Każde przesłanie może zawierać do 500 zdarzeń i jest ograniczone do 64 KB. Wyłączenie ustawienia
powoduje odrzucanie kolejnych przesłań; odśwież otwarty odtwarzacz, żeby przestał zbierać zdarzenia.

## Zgłaszanie problemu

Podaj wersję wydania (pokazywaną przez `/healthz`), ID filmu, informację, czy to transmisja na żywo,
oraz odpowiednie linie logu. Nie wklejaj tokenów ani sekretów. Zobacz
[SUPPORT.md](https://github.com/crutchcrew/sousvide/blob/main/SUPPORT.md), żeby dowiedzieć się, gdzie
pytać.
