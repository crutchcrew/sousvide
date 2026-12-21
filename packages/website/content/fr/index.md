---
title: Documentation de sousvide
sidebarLabel: Introduction
description: Ce qu'est sousvide, ce qu'il sait faire aujourd'hui, et par où commencer pour l'installer, le configurer et l'exploiter.
---

sousvide est un front-end YouTube auto-hébergé et multi-utilisateur. Votre serveur récupère les
métadonnées YouTube et relaie la vidéo jusqu'au navigateur : le navigateur ne contacte donc jamais
Google. Comptes, abonnements, historique de visionnage et playlists tiennent dans un seul fichier
SQLite qui vous appartient.

## Ce qu'il fait

- Des comptes avec connexion, invitations et navigation anonyme facultative.
- Un fil d'accueil de vidéos populaires non vues issues de vos abonnements, mêlées à des
  recommandations, ainsi qu'un fil des dernières mises en ligne.
- Des abonnements à des chaînes, et des imports depuis Google Takeout, TubeHaus, Invidious, NewPipe, FreeTube
  et OPML.
- La recherche YouTube, et des pages de chaîne avec vidéos, shorts, directs, playlists et posts.
- La lecture adaptative, des directs avec fenêtre DVR, des chapitres, des sous-titres et la
  transcription, les commentaires, SponsorBlock, AirPlay et le picture-in-picture lorsque le
  navigateur les prend en charge.
- L'historique de visionnage, les j'aime, À regarder plus tard, les playlists et une file de lecture.
- Une API documentée, et une API compatible Invidious à activer soi-même pour que des
  [applications existantes](use/apps.md) puissent se connecter.
- L'hébergement avec Docker, des sauvegardes de la base de données, des métriques Prometheus et des
  contrôles de santé.

Le projet n'a pas encore atteint la 1.0 et privilégie le web. Des changements incompatibles sont
possibles, et l'[API](reference/api.md) est documentée mais pas encore versionnée. L'interface de l'application n'existe
qu'en anglais pour l'instant ; la documentation traduite garde les noms des boutons et des menus tels qu'ils
apparaissent à l'écran.
Voir la [comparaison avec d'autres front-ends](https://sousvide.crutchcrew.org/fr/compare/).

## Comment ça marche

Le navigateur ne parle qu'à votre serveur sousvide. Le serveur demande à YouTube les informations et
les flux des vidéos, puis relaie les segments vidéo et les miniatures jusqu'au navigateur. Les jetons
de lecture qu'exige YouTube sont générés sur le serveur. Comme chaque requête vers Google part de
votre serveur, son adresse IP compte : voir [connectivité YouTube](troubleshooting/connectivity.md).

## Par où commencer

- Vous découvrez le projet : le [démarrage rapide](getting-started/quick-start.md) lance une
  instance avec Docker Compose, et la page [prérequis](getting-started/requirements.md) liste ce
  qu'il faut prévoir.
- Installation : [Docker et Compose](install/docker.md), [depuis les sources](install/source.md) ou
  [derrière un reverse proxy](install/reverse-proxy.md).
- Configuration : [accès et comptes](configure/access.md), la liste de vérification pour une
  [instance publique](configure/public-instance.md) et les
  [variables d'environnement](reference/environment-variables.md).
- Exploitation : [supervision](operate/monitoring.md), [sauvegardes](operate/backups.md),
  [mises à jour](operate/upgrades.md) et [limites](operate/limits.md).
- Utilisation : [regarder des vidéos](use/watching.md), [abonnements](use/subscriptions.md),
  [bibliothèque](use/library.md), [paramètres](use/settings.md) et [applications](use/apps.md).
- Quelque chose ne marche plus : dépannage de la [lecture](troubleshooting/playback.md) et de la
  [connectivité YouTube](troubleshooting/connectivity.md).
- Avec un assistant IA : [Agent Skills](ai/skills.md) et [llms.txt](ai/llms-txt.md).

## Licence et code source

sousvide est distribué sous licence [AGPL-3.0](https://github.com/crutchcrew/sousvide/blob/main/LICENSE). Une instance doit proposer le code source correspondant
aux personnes qui l'utilisent à travers le réseau. Le lien vers le code source en pied de page
fournit cette offre pour la version distribuée. Si vous modifiez l'application, rendez le code source
de la version que vous exécutez disponible via ce lien.
