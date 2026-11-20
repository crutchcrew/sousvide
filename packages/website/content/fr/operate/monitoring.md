---
title: Supervision
description: Contrôles de santé, métriques Prometheus, tableau de bord Grafana et fail2ban contre les échecs de connexion.
---

## Contrôles de santé et métriques

`GET /healthz` est le contrôle de vivacité du conteneur. `GET /readyz` renvoie 200 lorsque sa base de
données, ses migrations, ses circuits amont et son générateur de jetons de lecture sont prêts, ou 503
en mode dégradé.

Définissez `SOUSVIDE_METRICS_TOKEN` avec un jeton privé d'au moins 32 caractères. `GET /metrics` sert
des métriques Prometheus au format texte lorsqu'on fournit `Authorization: Bearer <token>`. Sans jeton
configuré, la production renvoie 404 ; hors production, seuls les clients directs sur l'interface de
bouclage peuvent les collecter. Les en-têtes client transmis ne sont pas pris en compte pour cette
décision. Le même jeton bearer active des vérifications JSON détaillées sur `/readyz` ; sans lui,
l'état de disponibilité ne renvoie qu'un statut.

Une tâche de collecte Prometheus (remplacez la cible par l'adresse de l'application joignable depuis
Prometheus) :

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

Ne mettez que le jeton dans le fichier d'identifiants et restreignez ses permissions. Pour une cible
HTTPS distante, définissez `scheme: https` et utilisez son nom d'hôte et son port TLS. Préservez le
label `job` de l'application avec `honor_labels: true`.

Importez [le tableau de bord Grafana](https://github.com/crutchcrew/sousvide/blob/main/deploy/grafana-dashboard.json) et chargez
[les alertes Prometheus](https://github.com/crutchcrew/sousvide/blob/main/deploy/prometheus-alerts.yml) avec les `rule_files` de Prometheus. Ils
couvrent les requêtes, les flux du proxy, le cache, les circuits amont, les tâches, les jetons PO,
SQLite et les vérifications canari.

## Échecs de connexion et fail2ban

Chaque échec dû à de mauvais identifiants (un mauvais mot de passe à la connexion, au changement de
mot de passe ou à la suppression du compte) écrit une ligne au niveau `warn` (les refus dus à la
limite de débit ou au délai d'attente progressif ne sont pas journalisés), avec l'IP du client
déterminée comme décrit pour `SOUSVIDE_TRUST_PROXY` (l'adresse réelle, donc listez-y votre proxy) et
le nom d'utilisateur encodé en pourcentage. Le mot de passe n'est jamais journalisé :

```
[auth] signin failed ip=203.0.113.7 user=alice
```

Un exemple de filtre fail2ban, `/etc/fail2ban/filter.d/sousvide.conf` (faites pointer une jail sur le
journal du conteneur ou du service) :

```ini
[Definition]
failregex = \[auth\] signin failed ip=<HOST> user=\S*$
```

Une jail fail2ban a aussi besoin d'une source de journaux. Pour systemd, utilisez le backend journal
avec un filtre sur votre service ; pour Docker, redirigez les journaux du conteneur vers un fichier et
utilisez ce fichier comme `logpath`. Choisissez `maxretry`, `findtime` et `bantime` en fonction de vos
utilisateurs. Vérifiez les correspondances avec `fail2ban-regex` avant d'activer la jail. Derrière
un reverse proxy, appliquez les bannissements là où arrivent les vraies connexions des clients,
généralement sur l'hôte du proxy ; un pare-feu sur l'hôte de l'application risque de ne voir que
l'adresse du proxy.
