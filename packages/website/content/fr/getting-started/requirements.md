---
title: Prérequis
description: Les besoins en processeur, mémoire, disque, architecture, environnement d'exécution et réseau pour faire tourner une instance.
---

Un petit foyer a besoin de 2 cœurs de processeur, de 1 Go de RAM et d'environ 1 Go de disque par
utilisateur. Faites-le tourner avec Docker sur un hôte Linux (`amd64` ou `arm64`) disposant d'un accès
HTTPS sortant en IPv4 vers YouTube et ses hôtes de médias. Les détails et le raisonnement suivent.

- **Processeur :** commencez avec deux cœurs pour un petit foyer. Les vidéos sont relayées sans
  transcodage ; les imports, l'actualisation des métadonnées et le traitement des images consomment
  tout de même du processeur. Il s'agit d'une estimation pour planifier, pas d'un minimum mesuré.
- **RAM :** prévoyez 1 Go pour une petite instance, et 2 Go ou plus pour compiler depuis les sources
  ou faire de gros imports. Les métadonnées sont mises en cache en mémoire, la consommation augmente
  donc avec l'activité. Ce sont des estimations de départ ; surveillez votre charge avant
  d'augmenter le nombre d'utilisateurs.
- **Disque :** comptez 1 Go de données applicatives par utilisateur comme budget de départ, plus la
  place pour l'image ou le checkout des sources et les dépendances. Cela suppose environ
  10 000 vidéos distinctes par utilisateur : environ 1 Ko chacune pour les métadonnées partagées de
  vidéos et de chaînes et les index, environ 200 octets par entrée de playlist, et encore 50 Mo pour
  les descriptions, le JSON des pages de visionnage, les avatars et les événements du fil. On arrive
  ainsi à environ 60–70 Mo de données vivantes. En budgétant la base de données active, le WAL,
  jusqu'à 11 copies de sauvegarde quotidiennes/hebdomadaires conservées et le travail temporaire, on
  arrondit à environ 1 Go. Cette estimation découle du
  [schéma de la base de données](https://github.com/crutchcrew/sousvide/tree/main/packages/app/src/server/db/schema) et de la
  [rétention des sauvegardes](https://github.com/crutchcrew/sousvide/blob/main/packages/app/src/server/jobs/backup.ts), pas d'un benchmark. Les vidéos partagées
  réduisent le total ; les longues descriptions, les gros imports et les nombreux abonnements
  l'augmentent. Ajoutez jusqu'à 512 Mio par instance pour le cache des miniatures dans le répertoire
  de données ; sa taille et son emplacement sont réglables (`SOUSVIDE_IMAGE_CACHE_BYTES`,
  `SOUSVIDE_IMAGE_CACHE_DIR`, voir la [configuration](../reference/environment-variables.md)).
- **Architecture :** le workflow de publication produit des images Linux pour `amd64` et `arm64`.
  Utilisez un hôte Docker capable d'exécuter des conteneurs Linux sur l'une de ces architectures.
  Les compilations depuis les sources nécessitent aussi une plateforme prise en charge par Bun et par
  les dépendances natives du projet.
- **Environnement d'exécution :** les conteneurs incluent Bun. Les compilations depuis les sources
  utilisent **Bun 1.4.5**, la version épinglée dans
  [`package.json`](https://github.com/crutchcrew/sousvide/blob/main/package.json). Git est nécessaire pour cloner les sources. Les installations
  Docker nécessitent Docker Engine et, pour Compose, le plugin Docker Compose.
- **Réseau :** un DNS fonctionnel et un accès HTTPS sortant (TCP 443) vers YouTube et ses hôtes de
  médias sont indispensables. Autorisez `youtube.com` et ses sous-domaines, `*.googlevideo.com`
  (y compris `manifest.googlevideo.com`), et les hôtes d'images comme `i.ytimg.com`, `*.ggpht.com`
  et `yt3.googleusercontent.com`.
  La génération des jetons de lecture utilise aussi des points d'accès Google comme `www.google.com`
  et `jnn-pa.googleapis.com`. Les noms d'hôte des médias varient ; n'autoriser qu'un seul nom d'hôte
  de média observé cassera d'autres vidéos. Prévoyez assez de bande passante pour tous les flux
  simultanés : le serveur reçoit chaque flux de YouTube et le renvoie au spectateur.

Les segments vidéo et les miniatures relayées sont diffusés en flux, pas enregistrés comme archive
vidéo. Le budget disque couvre les métadonnées, les données des utilisateurs et les sauvegardes ; il
n'augmente pas de la taille de chaque vidéo regardée. Gardez le répertoire de données privé : il
contient aussi la clé de signature générée `auth-secret`.
