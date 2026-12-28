---
title: Endpointy
description: Endpointy health, metryk, dokumentacji i llms.txt, które udostępnia instancja, oraz kto ma do nich dostęp.
---

Te endpointy są przeznaczone dla operatorów, monitoringu i narzędzi. Nie są stabilnym publicznym API.

| Ścieżka                       | Przeznaczenie                                              | Dostęp                                                      |
| ----------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------- |
| `/healthz`                    | Sprawdzenie żywotności używane przez healthcheck kontenera | Zawsze otwarty, nawet w trybie prywatnym                    |
| `/readyz`                     | Sprawdzenie gotowości                                      | Zawsze otwarty; szczegóły z tokenem metryk                  |
| `/metrics`                    | Metryki Prometheus                                         | Bearer `SOUSVIDE_METRICS_TOKEN`; 404 bez tokenu w produkcji |
| `/docs`                       | Dokumentacja wersji, którą uruchamia instancja             | Administratorzy; wszyscy przy `SOUSVIDE_PUBLIC_DOCS=true`   |
| `/docs/<page>.md`             | Jedna strona dokumentacji jako Markdown                    | Tak samo jak `/docs`                                        |
| `/llms.txt`, `/llms-full.txt` | Indeks dokumentacji i pełny tekst dla modeli językowych    | Tak samo jak `/docs`                                        |

## /healthz

`GET /healthz` zwraca `200` z `ok v<version>`, gdy baza danych jest osiągalna, a w przeciwnym razie
`503` z `error v<version>`. Obraz Dockera sprawdza go co 30 sekund.

## /readyz

`GET /readyz` zwraca `200`, gdy baza danych, migracje, obwody upstream i generator tokenów
odtwarzania są gotowe, albo `503`, gdy którykolwiek z nich działa w ograniczonym zakresie. Bez tokenu
treść odpowiedzi to tylko `ok` lub `degraded`. Z `Authorization: Bearer <SOUSVIDE_METRICS_TOKEN>`
zwraca JSON ze `status` i obiektem `checks` (`database`, `migrations`, `upstreams`, `minter`).
Odpowiedzi nigdy nie są buforowane.

## /metrics

`GET /metrics` serwuje tekstowe metryki Prometheus. Gdy ustawiony jest `SOUSVIDE_METRICS_TOKEN`,
wysyłaj `Authorization: Bearer <token>`. Bez tokenu produkcja zwraca `404`; poza produkcją metryki
mogą pobierać tylko bezpośrednie żądania z loopbacku bez nagłówków przekazywania. Zadanie
scrapowania, dashboard Grafana i alerty opisuje [monitorowanie](../operate/monitoring.md).

## /docs

Każda instancja serwuje pod `/docs` dokumentację wersji, którą uruchamia. Strony są dołączane podczas
budowania, więc zawsze pasują do uruchomionej wersji.

- Administratorzy zawsze mogą otworzyć `/docs`.
- Przy `SOUSVIDE_PUBLIC_DOCS=true` mogą to zrobić wszyscy, także niezalogowani goście i na
  instancjach w prywatnym trybie dostępu.
- W przeciwnym razie niezalogowani goście są przekierowywani do logowania (pliki Markdown,
  wyszukiwania i `llms` odpowiadają zamiast tego 401), a zalogowani użytkownicy, którzy nie są
  administratorami, dostają 404. Dotyczy to także publicznego trybu dostępu.

Dodaj `.md` do ścieżki strony, żeby dostać jej źródło w Markdown, na przykład
`/docs/install/docker.md`. Instancja pokazuje dokumentację w języku
interfejsu, a strony bez tłumaczenia po angielsku.

## /llms.txt i /llms-full.txt

`/llms.txt` wymienia strony dokumentacji z jednolinijkowym opisem każdej. `/llms-full.txt` zawiera
wszystkie strony w jednym pliku. Oba są zgodne z konwencją [llms.txt](https://llmstxt.org/) i mają te
same zasady dostępu co `/docs`. Zobacz [llms.txt](../ai/llms-txt.md).
