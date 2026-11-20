---
title: Monitoramento
description: Verificações de saúde, métricas do Prometheus, o painel do Grafana e fail2ban para logins com falha.
---

## Verificações de saúde e métricas

`GET /healthz` é a verificação de liveness do contêiner. `GET /readyz` retorna 200 quando o banco de
dados, as migrações, os circuitos upstream e o gerador de tokens de reprodução estão prontos, ou 503
quando há degradação.

Defina `SOUSVIDE_METRICS_TOKEN` com um token privado de pelo menos 32 caracteres. `GET /metrics`
serve métricas do Prometheus em formato texto quando recebe `Authorization: Bearer <token>`. Sem um
token configurado, a produção retorna 404; fora de produção, só clientes diretos via loopback
conseguem fazer a coleta. Cabeçalhos de cliente repassados não são usados nessa decisão. O mesmo
bearer token habilita verificações detalhadas em JSON no `/readyz`; sem ele, a prontidão retorna só um
status.

Um job de coleta do Prometheus (substitua o alvo pelo endereço da aplicação acessível a partir do
Prometheus):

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

Coloque só o token no arquivo de credenciais e restrinja as permissões dele. Para um alvo HTTPS
remoto, defina `scheme: https` e use o nome de host e a porta TLS dele. Preserve o label `job` da
aplicação com `honor_labels: true`.

Importe [o painel do Grafana](https://github.com/crutchcrew/sousvide/blob/main/deploy/grafana-dashboard.json) e carregue
[os alertas do Prometheus](https://github.com/crutchcrew/sousvide/blob/main/deploy/prometheus-alerts.yml) usando `rule_files` do Prometheus.
Eles cobrem requisições, streams do proxy, cache, circuitos upstream, tarefas, PO tokens, SQLite e
verificações canário.

## Logins com falha e fail2ban

Cada falha por credencial errada (uma senha errada no login, na troca de senha ou na exclusão da
conta) registra uma linha em `warn` (rejeições por limite de taxa e por backoff não são registradas),
com o IP do cliente obtido como descrito em `SOUSVIDE_TRUST_PROXY` (o endereço real, então liste o seu
proxy ali) e o nome de usuário com codificação percentual. A senha nunca é registrada:

```
[auth] signin failed ip=203.0.113.7 user=alice
```

Um filtro de exemplo do fail2ban, `/etc/fail2ban/filter.d/sousvide.conf` (aponte uma jail para o log
do contêiner ou do serviço):

```ini
[Definition]
failregex = \[auth\] signin failed ip=<HOST> user=\S*$
```

Uma jail do fail2ban também precisa de uma fonte de logs. Com systemd, use o backend do journal com um
filtro para o seu serviço; com Docker, encaminhe os logs do contêiner para um arquivo e use esse
arquivo como `logpath`. Escolha `maxretry`, `findtime` e `bantime` de acordo com os seus usuários.
Confira as correspondências com `fail2ban-regex` antes de ativar a jail. Atrás de um proxy reverso,
aplique os banimentos onde chegam as conexões reais dos clientes, geralmente no host do proxy; um
firewall no host da aplicação pode enxergar apenas o endereço do proxy.
