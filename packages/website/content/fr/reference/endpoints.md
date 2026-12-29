---
title: Points d'accès
description: Les points d'accès de santé, de métriques, de documentation et llms.txt qu'expose une instance, et qui peut y accéder.
---

Ces points d'accès sont destinés aux opérateurs, à la supervision et aux outils. Ils ne constituent
pas une API publique stable.

| Chemin                        | Rôle                                                                    | Accès                                                            |
| ----------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `/healthz`                    | Contrôle de vivacité utilisé par le healthcheck du conteneur            | Toujours ouvert, même en mode privé                              |
| `/readyz`                     | Contrôle de disponibilité                                               | Toujours ouvert ; détails avec le jeton de métriques             |
| `/metrics`                    | Métriques Prometheus                                                    | Bearer `SOUSVIDE_METRICS_TOKEN` ; 404 sans jeton en production   |
| `/docs`                       | La documentation de la version qu'exécute l'instance                    | Administrateurs ; tout le monde avec `SOUSVIDE_PUBLIC_DOCS=true` |
| `/docs/<page>.md`             | Une page de documentation en Markdown                                   | Comme `/docs`                                                    |
| `/llms.txt`, `/llms-full.txt` | Index et texte intégral de la documentation pour les modèles de langage | Comme `/docs`                                                    |

## /healthz

`GET /healthz` renvoie `200` avec `ok v<version>` lorsque la base de données est joignable, et `503`
avec `error v<version>` sinon. L'image Docker le vérifie toutes les 30 secondes.

## /readyz

`GET /readyz` renvoie `200` lorsque la base de données, les migrations, les circuits amont et le
générateur de jetons de lecture sont prêts, ou `503` si l'un d'eux est dégradé. Sans jeton, le corps
se limite à `ok` ou `degraded`. Avec `Authorization: Bearer <SOUSVIDE_METRICS_TOKEN>`, il renvoie du
JSON contenant `status` et un objet `checks` (`database`, `migrations`, `upstreams`, `minter`). Les
réponses ne sont jamais mises en cache.

## /metrics

`GET /metrics` sert des métriques Prometheus au format texte. Lorsque `SOUSVIDE_METRICS_TOKEN` est
défini, envoyez `Authorization: Bearer <token>`. Sans jeton, la production renvoie `404` ; hors
production, seules les requêtes directes sur l'interface de bouclage sans en-têtes de transfert
peuvent collecter les métriques. Voir [supervision](../operate/monitoring.md) pour une tâche de
collecte, le tableau de bord Grafana et les alertes.

## /docs

Chaque instance sert sur `/docs` la documentation de la version qu'elle exécute. Les pages sont
intégrées au moment de la compilation : elles correspondent donc toujours à la version en cours.

- Les administrateurs peuvent toujours ouvrir `/docs`.
- Avec `SOUSVIDE_PUBLIC_DOCS=true`, tout le monde le peut, y compris les visiteurs non connectés et
  sur les instances en mode d'accès privé.
- Sinon, les visiteurs non connectés sont redirigés vers la connexion (le Markdown, la recherche et
  les fichiers `llms` répondent 401 à la place), et les utilisateurs connectés qui ne sont pas
  administrateurs reçoivent une 404. Cela vaut aussi en mode d'accès public.

Ajoutez `.md` au chemin d'une page pour obtenir sa source Markdown, par exemple
`/docs/install/docker.md`. Une instance affiche sa documentation dans la
langue de l'interface ; une page sans traduction apparaît en anglais.

## /llms.txt et /llms-full.txt

`/llms.txt` liste les pages de la documentation avec une description d'une ligne pour chacune.
`/llms-full.txt` réunit toutes les pages dans un seul fichier. Les deux suivent la convention
[llms.txt](https://llmstxt.org/) et ont les mêmes règles d'accès que `/docs`. Voir
[llms.txt](../ai/llms-txt.md).
