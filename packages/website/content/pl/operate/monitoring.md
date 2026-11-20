---
title: Monitorowanie
description: Health checki, metryki Prometheus, dashboard Grafana i fail2ban dla nieudanych logowań.
---

## Health checki i metryki

`GET /healthz` to sprawdzenie żywotności (liveness) kontenera. `GET /readyz` zwraca 200, gdy baza
danych, migracje, obwody upstream i generator tokenów odtwarzania są gotowe, albo 503, gdy działanie
jest ograniczone.

Ustaw `SOUSVIDE_METRICS_TOKEN` na prywatny token o długości co najmniej 32 znaków. `GET /metrics`
serwuje tekstowe metryki Prometheus po podaniu `Authorization: Bearer <token>`. Bez skonfigurowanego
tokenu produkcja zwraca 404; poza produkcją metryki mogą pobierać tylko bezpośredni klienci
z loopbacku. Przekazywane nagłówki klienta nie są brane pod uwagę przy tej decyzji. Ten sam token
bearer włącza szczegółowe kontrole JSON na `/readyz`; bez niego sprawdzenie gotowości zwraca tylko
status.

Zadanie scrapowania Prometheus (zastąp cel adresem aplikacji osiągalnym z Prometheus):

```yaml
scrape_configs:
  - job_name: sousvide
    honor_labels: true
    metrics_path: /metrics
    static_configs:
      - targets: ['sousvide:7676']
    authorization:
      type: Bearer
      credentials_file: /etc/prometheus/secrets/sousvide-token
```

Umieść w pliku z danymi uwierzytelniającymi sam token i ogranicz jego uprawnienia. Dla zdalnego celu
HTTPS ustaw `scheme: https` i użyj jego nazwy hosta i portu TLS. Zachowaj etykietę `job` aplikacji
dzięki `honor_labels: true`.

Zaimportuj [dashboard Grafana](https://github.com/crutchcrew/sousvide/blob/main/deploy/grafana-dashboard.json) i wczytaj
[alerty Prometheus](https://github.com/crutchcrew/sousvide/blob/main/deploy/prometheus-alerts.yml) przez `rule_files` w Prometheus. Obejmują
one żądania, strumienie proxy, pamięć podręczną, obwody upstream, zadania, tokeny PO, SQLite
i kontrole canary.

## Nieudane logowania i fail2ban

Każda porażka z powodu błędnych danych uwierzytelniających (błędne hasło przy logowaniu, zmianie
hasła lub usuwaniu konta) zapisuje jedną linię na poziomie `warn` (odrzucenia z powodu limitu
liczby żądań i backoffu nie są logowane), z adresem IP klienta ustalonym tak, jak opisano przy
`SOUSVIDE_TRUST_PROXY` (prawdziwy adres, więc wpisz tam swoje proxy), oraz nazwą użytkownika
zakodowaną procentowo. Hasło nigdy nie jest logowane:

```
[auth] signin failed ip=203.0.113.7 user=alice
```

Przykładowy filtr fail2ban, `/etc/fail2ban/filter.d/sousvide.conf` (skieruj jail na log kontenera
lub usługi):

```ini
[Definition]
failregex = \[auth\] signin failed ip=<HOST> user=\S*$
```

Jail fail2ban potrzebuje też źródła logów. Dla systemd użyj backendu journal z dopasowaniem do
swojej usługi; dla Dockera przekieruj logi kontenera do pliku i użyj go jako `logpath`. Dobierz
`maxretry`, `findtime` i `bantime` do swoich użytkowników. Zanim włączysz jail, sprawdź dopasowania
za pomocą `fail2ban-regex`. Za reverse proxy egzekwuj bany tam, gdzie docierają prawdziwe połączenia
klientów, zwykle na hoście proxy; firewall na hoście aplikacji może widzieć tylko adres proxy.
