---
title: Variables d'environnement
description: Toutes les variables que lit le serveur, avec leurs valeurs par défaut et les cas où les modifier.
---

Définissez les variables d'environnement sur le processus serveur, puis redémarrez-le. Les installations depuis les sources peuvent utiliser
`packages/app/.env` ; les conteneurs ont besoin des variables dans l'`environment` du service Compose ou dans les options
`--env` de Docker. Le fichier `.env` à la racine pour Compose fournit les substitutions de
[compose.yaml](https://github.com/crutchcrew/sousvide/blob/main/compose.yaml) ; une variable ajoutée là n'est pas transmise au conteneur
tant que le service n'y fait pas référence.

Les tableaux ci-dessous couvrent toutes les variables lues par
[`config.ts`](https://github.com/crutchcrew/sousvide/blob/main/packages/app/src/server/config.ts). Les valeurs par défaut concernent les installations depuis les sources, sauf
quand une valeur propre à l'image est indiquée. Une valeur vide compte comme non définie. Une configuration invalide empêche le démarrage
en production ; hors production, un avertissement est journalisé et les variables invalides reprennent leur valeur par défaut.
Les chemins sont relatifs au répertoire de travail du processus, sauf s'ils sont absolus.

## Stockage et exécution

| Variable                     | Valeur par défaut                                                   | Rôle et quand la modifier                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_DATABASE_PATH`     | `sousvide.db` ; image : `/data/sousvide.db`                         | Fichier SQLite. Modifiez-la pour placer la base de données sur un stockage persistant. Gardez ses fichiers WAL et SHM à côté.                                                                                                                                                                                                                                                                                                     |
| `SOUSVIDE_MIGRATIONS_PATH`   | `src/db/migrations` ; image : `/app/packages/app/src/db/migrations` | Répertoire des migrations. Ne la modifiez que si vous déplacez les fichiers de migration fournis.                                                                                                                                                                                                                                                                                                                                 |
| `SOUSVIDE_DATA_DIR`          | Répertoire contenant `SOUSVIDE_DATABASE_PATH` (`.` par défaut)      | Données de l'application, dont le fichier `auth-secret` généré. Modifiez-la pour déplacer ces données ; créez d'abord un répertoire accessible en écriture.                                                                                                                                                                                                                                                                       |
| `SOUSVIDE_BACKUP_DIR`        | `<database directory>/backups`                                      | Des copies de la base de données sont faites environ toutes les 24 heures (gigue de ±10 %) tant que le serveur tourne ; la première a lieu une minute après le démarrage s'il n'existe aucune sauvegarde, ou quand la plus récente a 24 heures. Elles n'incluent pas la clé de signature ; sauvegardez `SOUSVIDE_DATA_DIR` séparément. Modifiez-la pour un stockage de sauvegarde distinct ; indépendante de `SOUSVIDE_DATA_DIR`. |
| `SOUSVIDE_IMAGE_CACHE_DIR`   | `<SOUSVIDE_DATA_DIR>/image-cache`                                   | Emplacement du cache disque des miniatures transformées, pour que chacune ne soit téléchargée et réencodée qu'une fois. Il survit aux redémarrages ; on peut le supprimer sans risque. Modifiez-la pour placer le cache sur un stockage distinct ; créez d'abord un répertoire accessible en écriture.                                                                                                                            |
| `SOUSVIDE_IMAGE_CACHE_BYTES` | `536870912` (512 Mio)                                               | Taille maximale de ce cache en octets, un entier positif. Les miniatures utilisées le moins récemment sont supprimées en premier. Augmentez-la pour les grandes bibliothèques ; réduisez-la sur les petits disques.                                                                                                                                                                                                               |
| `SOUSVIDE_HOST`              | Non définie ; image : `0.0.0.0`                                     | Adresse d'écoute. L'image écoute sur toutes les interfaces ; depuis les sources, le serveur écoute sur `localhost` si elle n'est pas définie.                                                                                                                                                                                                                                                                                     |
| `SOUSVIDE_PORT`              | Non définie dans la configuration ; serveur et image : `7676`       | Port d'écoute, entier de 1 à 65535. Modifiez-la pour un autre port local ; mettez aussi à jour les mappages de ports et les contrôles de santé.                                                                                                                                                                                                                                                                                   |
| `NODE_ENV`                   | Non définie ; image : `production`                                  | `production` rend toute configuration invalide bloquante. Définissez-la pour les exécutions de production depuis les sources ; elle contrôle aussi l'accès aux métriques.                                                                                                                                                                                                                                                         |

L'image écoute sur `0.0.0.0` ; définissez `SOUSVIDE_HOST=127.0.0.1` pour un serveur lancé depuis les sources qui ne doit accepter
que les connexions locales.

## Accès et authentification

| Variable                        | Valeur par défaut | Rôle et quand la modifier                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SOUSVIDE_ACCESS`               | `private`         | `private` exige une connexion ; `public` autorise la navigation et la lecture anonymes. Ne la modifiez que si vous comptez servir des utilisateurs anonymes.                                                                                                                                                                                                 |
| `SOUSVIDE_REGISTRATION`         | `invite`          | `open`, `invite` ou `closed`. Détermine qui peut créer un compte après le premier administrateur.                                                                                                                                                                                                                                                            |
| `SOUSVIDE_ENABLE_INVIDIOUS_API` | `off`             | Optionnelle (`on`/`off`) : sert l'API `/api/v1/*` compatible Invidious pour Yattee, FreeTube et Materialious. Désactivée, elle renvoie un 404 en JSON. Les routes média signées fonctionnent dans les deux cas. Voir [API compatible Invidious](#api-compatible-invidious).                                                                                  |
| `SOUSVIDE_PUBLIC_DOCS`          | `false`           | `true` sert `/docs`, `/llms.txt` et `/llms-full.txt` à tout le monde, y compris aux visiteurs non connectés d'une instance privée. Sinon, seuls les administrateurs peuvent les lire.                                                                                                                                                                        |
| `SOUSVIDE_AUTH_SECRETS`         | Liste vide        | Secrets de signature séparés par des virgules, d'au moins 32 caractères chacun. Si elle n'est pas définie, `SOUSVIDE_DATA_DIR/auth-secret` est généré et conservé. Définissez-la pour des secrets gérés ou une rotation : le premier signe, tous vérifient. Conservez le secret existant lors d'une rotation si les jetons existants doivent rester valides. |

Voir [accès et comptes](../configure/access.md) pour la création du premier compte, les invitations et les commandes de récupération, et [points d'accès](endpoints.md#docs) pour savoir qui peut lire la documentation. Gardez
les secrets de signature privés ; les sauvegardes de la base de données n'incluent pas `SOUSVIDE_DATA_DIR/auth-secret`, sauvegardez donc à la fois la
base de données et l'intégralité du répertoire de données.

## URL publique, proxys et HTTPS

| Variable                           | Valeur par défaut | Rôle et quand la modifier                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_PUBLIC_ORIGIN`           | Non définie       | URL exacte vue par le navigateur, schéma et port non standard compris. Obligatoire derrière un reverse proxy, car les envois de formulaires sont vérifiés par rapport à elle. C'est aussi l'origine des liens absolus de `/llms.txt`, `/llms-full.txt` et des pages Markdown sous `/docs` : définissez-la donc dès que l'instance est jointe sous un autre nom. Utilisez une origine sans chemin ni barre oblique finale. |
| `SOUSVIDE_TRUST_PROXY`             | Liste vide        | IP ou CIDR de proxys séparés par des virgules, en IPv4 ou IPv6. Seuls les pairs connectés figurant dans la liste peuvent fournir des adresses `X-Forwarded-For` de confiance pour les limites. Indiquez l'adresse de votre proxy ; évitez de faire confiance à des clients sans rapport.                                                                                                                                  |
| `SOUSVIDE_TLS_CERT_PATH`           | Non définie       | Chaîne de certificats PEM pour le HTTPS intégré. À définir avec `SOUSVIDE_TLS_KEY_PATH` uniquement quand l'application termine le TLS. Les deux fichiers doivent être lisibles au démarrage ; redémarrez après chaque renouvellement.                                                                                                                                                                                     |
| `SOUSVIDE_TLS_KEY_PATH`            | Non définie       | Clé privée PEM pour le HTTPS intégré. À définir avec `SOUSVIDE_TLS_CERT_PATH`.                                                                                                                                                                                                                                                                                                                                            |
| `SOUSVIDE_HTTP_REDIRECT_PORT`      | Non définie       | Écouteur HTTP simple facultatif qui renvoie des redirections 308 vers `SOUSVIDE_PUBLIC_ORIGIN`. Nécessite le TLS intégré, une origine publique en `https:` et un port différent de `SOUSVIDE_PORT` ; plage 1–65535.                                                                                                                                                                                                       |
| `SOUSVIDE_HSTS`                    | `on`              | Envoie Strict-Transport-Security en HTTPS (TLS intégré ou origine publique en HTTPS). Mettez `off` si votre proxy l'envoie déjà.                                                                                                                                                                                                                                                                                          |
| `SOUSVIDE_HSTS_MAX_AGE`            | `31536000`        | Durée de validité HSTS en secondes, un an par défaut ; positive ou nulle. Modifiez-la pour ajuster combien de temps les navigateurs exigent le HTTPS.                                                                                                                                                                                                                                                                     |
| `SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS` | `false`           | Mettez `true` pour ajouter `includeSubDomains`, uniquement si tous les sous-domaines utilisent HTTPS.                                                                                                                                                                                                                                                                                                                     |

Voir [reverse proxys et HTTPS](../install/reverse-proxy.md) pour des exemples de déploiement complets.

## Annonce sur le réseau local (Bonjour)

| Variable                  | Valeur par défaut | Rôle et quand la modifier                                                                                                                                                                                           |
| ------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_ENABLE_BONJOUR` | `off`             | Annonce l’instance par mDNS sur IPv4. Choisissez `on` uniquement avec une adresse HTTP(S) `SOUSVIDE_PUBLIC_ORIGIN` accessible depuis le réseau local. L’entrée TXT `origin=` normalisée doit tenir dans 255 octets. |
| `SOUSVIDE_BONJOUR_NAME`   | `sousvide`        | Nom annoncé sur le réseau local, de 1 à 63 octets UTF-8. Les points et les caractères de contrôle sont interdits même si Bonjour est désactivé.                                                                     |

## Limites et supervision

| Variable                        | Valeur par défaut      | Rôle et quand la modifier                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_PROXY_DAILY_BYTES`    | `53687091200` (50 Gio) | Entier positif : octets de vidéo relayés par utilisateur, ou par IP hors connexion, par jour UTC. Modifiez-la selon votre budget de bande passante. Les compteurs sont remis à zéro au redémarrage.                                                                                                                                                                                                                          |
| `SOUSVIDE_PASSWORD_CONCURRENCY` | `2`                    | Entier positif : nombre de hachages et de vérifications de mot de passe (connexion, inscription, changement de mot de passe) exécutés simultanément. Chacun prend environ 64 Mio, si bien qu'une rafale de connexions ne peut pas épuiser la mémoire ; les tentatives en trop attendent, et au-delà de 32 en attente elles reçoivent un 503 avec `Retry-After`. Augmentez-la sur les hôtes qui ont de la mémoire disponible. |
| `SOUSVIDE_METRICS_TOKEN`        | Non définie            | Au moins 32 caractères. Active l'accès par jeton bearer à `/metrics` et aux contrôles détaillés de `/readyz`. Obligatoire pour les métriques en production ; non définie, elle donne un 404 en production et un accès limité au loopback hors production.                                                                                                                                                                    |
| `SOUSVIDE_CANARY_WEBHOOK_URL`   | Non définie            | URL facultative. Quand un contrôle canari change d'état, le canari horaire y envoie en POST un rapport JSON (`check`, `reason`, `at`, `sample`).                                                                                                                                                                                                                                                                             |

Voir [limites de débit et de taille](../operate/limits.md), [supervision](../operate/monitoring.md), [sauvegardes](../operate/backups.md) et [mises à jour](../operate/upgrades.md).

## Proxy sortant pour YouTube

| Variable                            | Valeur par défaut | Rôle et quand la modifier                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_YOUTUBE_PROXY`            | Non définie       | URL absolue en `http://` d'un proxy HTTP qui prend en charge CONNECT, sans identifiants, par exemple `http://proxy:3128`. Toutes les requêtes vers les hôtes Google et YouTube passent par lui. SponsorBlock, Return YouTube Dislike et le téléchargement de l'AiSList restent directs. Non définie : connexion directe.                                                                                                                |
| `SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL` | Non définie       | URL absolue en `http://` ou `https://`, sans identifiants, à laquelle sousvide envoie un POST pour obtenir une nouvelle adresse quand YouTube affiche sa vérification anti-bot, ou refuse une recherche alors que personne n'a ouvert ni lu de vidéo depuis 15 minutes. Nécessite `SOUSVIDE_YOUTUBE_PROXY`. Au moins 60 secondes d'écart, au plus trois en 30 minutes. Ne la définissez que pour un proxy capable de changer d'adresse. |

La plupart des installations n'ont besoin ni de l'une ni de l'autre. Une erreur dans l'une d'elles arrête sousvide au démarrage, y compris hors production : il ne se rabat pas sur une connexion directe. Voir [fonctionner sur une adresse cloud](../troubleshooting/connectivity.md#fonctionner-sur-une-adresse-cloud) pour ce que le proxy doit faire et ce que fait la rotation.

## SponsorBlock

| Variable                    | Valeur par défaut          | Rôle et quand la modifier                                                                                                                                                                                                                                                           |
| --------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_SPONSORBLOCK_URL` | `https://sponsor.ajay.app` | URL de base du serveur SponsorBlock qui fournit les segments. Faites-la pointer vers votre propre miroir, ou donnez-lui une valeur vide pour désactiver la fonctionnalité : l'instance n'envoie alors aucune requête, et la section SponsorBlock disparaît des réglages du lecteur. |

C'est le serveur qui recherche les segments ; les navigateurs ne contactent jamais SponsorBlock. Seuls les quatre premiers caractères
hexadécimaux du SHA-256 de l'identifiant de la vidéo quittent le serveur, sans aucune donnée utilisateur, et rien n'est renvoyé.
Les données de SponsorBlock sont sous licence [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/),
ce que mentionnent les réglages du lecteur.

## Dislikes YouTube

| Variable                                 | Valeur par défaut                                   | Rôle et quand la modifier                                                                                                                                                                                                                             |
| ---------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_YOUTUBE_DISLIKES_ENABLED`      | `true`                                              | `true` ou `false`. Mettez `false` pour désactiver le nombre de dislikes : l'instance ne contacte alors jamais la source des dislikes, et le réglage Show dislikes disparaît des réglages du compte.                                                   |
| `SOUSVIDE_YOUTUBE_DISLIKES_URL_OVERRIDE` | Non définie (`https://returnyoutubedislikeapi.com`) | URL de base d'un serveur qui répond à `/votes?videoId=` au format Return YouTube Dislike, par exemple un proxy de cache que vous gérez. Non définie, c'est l'API Return YouTube Dislike qui est utilisée. Une URL `http(s)` sans requête ni fragment. |

C'est le serveur qui récupère les chiffres ; les navigateurs ne contactent jamais la source des dislikes. Seul l'identifiant de la vidéo quitte le
serveur, sans aucune donnée utilisateur. Les chiffres sont des estimations de
[Return YouTube Dislike](https://returnyoutubedislike.com), et le bouton dislike fonctionne toujours comme
une note sans eux.

## Filtre AiSList

| Variable                  | Valeur par défaut                                                                              | Rôle et quand la modifier                                                                                                                                                                                                                                                                    |
| ------------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_ENABLE_AISLIST` | `on`                                                                                           | `on` ou `off`. Désactivée, l'instance ne télécharge pas la liste et ne filtre pas les recommandations. Activée, chaque utilisateur peut désactiver le filtre pour lui-même dans Settings → Recommendations.                                                                                  |
| `SOUSVIDE_AISLIST_URL`    | `https://raw.githubusercontent.com/crutchcrew/sousvide/main/packages/aislist/data/aislist.csv` | URL de la liste de chaînes, un CSV dont l'en-tête est `handle,channelId`. Faites-la pointer vers votre propre copie pour gérer la liste vous-même. Si le téléchargement échoue alors que l'instance n'a pas encore de liste, elle s'initialise à partir de la copie fournie avec la version. |

[AiSList](https://github.com/Override92/AiSList) est une liste communautaire de chaînes YouTube dont il est confirmé
qu'elles publient du contenu généré par IA. Le filtre écarte ces chaînes des recommandations uniquement : le fil
d'accueil, les vidéos similaires, `GET /api/v1/popular` et `GET /api/v1/trending`, ainsi que la partie `related` de
`GET /api/watch/:id` et `recommendedVideos` de `GET /api/v1/videos/:id`. Vos abonnements,
les résultats de recherche, les pages de chaînes et les liens directs vers des vidéos ne sont jamais concernés. Les utilisateurs connectés peuvent désactiver
le filtre pour eux-mêmes avec **Hide AI-generated channels** dans Settings → Recommendations ; les requêtes
sans utilisateur connecté suivent le réglage de l'instance.

L'instance télécharge la liste environ une fois par jour. La liste du dépôt est actualisée chaque jour par une
pull request. Elle est sous licence
[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) : usage
non commercial uniquement, les opérateurs de services commerciaux définissent donc `SOUSVIDE_ENABLE_AISLIST=off`.

## API compatible Invidious

`SOUSVIDE_ENABLE_INVIDIOUS_API=on` sert `/api/v1/*` et le manifeste DASH non signé qu'attendent les clients Invidious. Les routes
média signées (`/videoplayback`, `/vi`, `/ggpht`, `/sb`, manifestes signés) sont servies quelle que soit la valeur de l'option,
car l'API native les utilise. Les points d'accès
figurent dans la [référence de l'API](api.md#api-compatible-invidious) ; la configuration des clients est décrite dans
[connecter des applications](../use/apps.md).

- **Bande passante.** La vidéo, le HLS/DASH, les sous-titres et les images sont relayés par cette instance pour chaque
  client. Prévoyez ce trafic ; le mode public autorise la lecture anonyme dans les limites des budgets de proxy existants.
- **Connexion.** Les clients peuvent utiliser `/login`, l'authentification Basic ou un jeton d'API autorisé sur
  `/authorize_token`. Changer votre mot de passe déconnecte les applications connectées.
- **Révocation des jetons.** Gérez et révoquez les jetons dans Settings → Security → Connected apps. Les jetons
  expirent après 180 jours d'inactivité ; une demande de consentement peut fixer une expiration absolue avec `expire` (en secondes à partir de
  l'autorisation).
- **Limites du mode privé.** Yattee doit utiliser l'authentification Basic, ou fonctionner avec une instance
  publique. Materialious n'envoie ses identifiants que sur `auth/*` et ne prend pas en charge Basic, si bien que ses points d'accès
  de lecture échouent sur les instances privées.
