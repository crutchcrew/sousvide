---
title: Connectivité YouTube
description: Pourquoi YouTube peut bloquer l'adresse d'un serveur, et pourquoi sousvide force son trafic amont en IPv4.
---

YouTube peut bloquer l'IP sortante d'un serveur ou lui imposer des défis. Les adresses de datacenter
peuvent y être confrontées même lorsque la lecture fonctionne depuis une connexion résidentielle. Une
adresse résidentielle ne garantit pas l'accès, et sousvide ne peut pas garantir que l'IP d'un
hébergeur fonctionnera.

L'IPv6 n'est pas une solution de contournement dans le chemin de lecture actuel. sousvide force son
transport amont partagé en IPv4 pour que la requête du lecteur et les requêtes de médias utilisent la
même adresse : les URL vidéo de Google sont liées à l'IP qui les a demandées. Cela évite les blocages
dus au passage de l'IPv4 à l'IPv6 ; cela ne lève pas un blocage d'IP. Le chemin de lecture a besoin
d'un IPv4 sortant fonctionnel, même sur un hôte double pile.

## Comment savoir si YouTube bloque votre serveur

Cherchez ces signes :

- **Une page de visionnage indique « YouTube is blocking this server ».** Le serveur a reçu la
  vérification anti-bot de YouTube (« Sign in to confirm you're not a bot ») pour cette vidéo. L'API
  du lecteur répond `503` avec `blocked`. La page précise que cela se résout généralement tout seul
  en quelques heures.
- **Une bannière indique « YouTube is unreachable right now. Showing saved data. »** Le circuit des
  fils ou de la navigation est ouvert après des échecs répétés. Le journal contient
  `[upstream] <name>: open (<n> failures)` à son ouverture, puis une ligne à chaque changement d'état.
  `/readyz` indique `upstreams` à false tant que le circuit de navigation ou du lecteur est ouvert ;
  utilisez le [jeton de métriques](../operate/monitoring.md) pour voir les détails.
- **Les administrateurs voient « YouTube changed: <check> parser(s) failing ».** Une vérification
  canari qui s'exécute toutes les heures a reçu une réponse qu'elle ne sait plus analyser, et le
  journal contient `[canary] <check>: shape changed`. Cela indique un changement côté YouTube plutôt
  qu'un problème avec votre IP.

Pour vérifier que l'hôte peut joindre YouTube en IPv4, lancez ceci sur le serveur :

```sh
curl -4 -sS -o /dev/null -w '%{http_code}\n' https://www.youtube.com/
```

Un `200` signifie que le HTTPS sortant en IPv4 fonctionne. Cela ne prouve pas que YouTube servira de
la vidéo à cette adresse, car la vérification anti-bot s'applique aux requêtes du lecteur.

## Que faire

1. Attendez quelques heures et réessayez ; les blocages se lèvent souvent d'eux-mêmes.
2. Assurez-vous que l'IPv4 sortant fonctionne et que rien sur l'hôte ne fait sortir le trafic de
   votre serveur par des adresses différentes.
3. Déplacez le serveur vers un autre réseau ou une autre adresse, par exemple d'un datacenter vers
   une connexion domestique, ou
   [faites passer son trafic YouTube par un proxy](#fonctionner-sur-une-adresse-cloud). Aucune de
   ces solutions n'est garantie.
4. Passez à la [dernière version](../operate/upgrades.md) si le canari signale un changement
   d'analyseur.
5. Demandez de l'aide en fournissant les lignes de journal ci-dessus ; voir
   [problèmes de lecture](playback.md#signaler-un-problème).

## Fonctionner sur une adresse cloud

YouTube affiche sa vérification anti-bot à de nombreuses adresses de cloud et de datacenter. Si
votre serveur en utilise une, vous pouvez faire sortir son trafic YouTube par un proxy HTTP qui a
une autre adresse. C'est facultatif : sousvide se connecte directement tant que vous ne définissez
pas de proxy.

Définissez `SOUSVIDE_YOUTUBE_PROXY` sur un proxy HTTP qui prend en charge CONNECT. Toutes les
requêtes vers les hôtes Google et YouTube passent alors par lui : métadonnées, lecture, médias,
sous-titres, images et flux des chaînes. SponsorBlock, Return YouTube Dislike et le téléchargement
de l'AiSList restent directs.

Le proxy doit envoyer tout ce trafic depuis une seule adresse. Les URL vidéo de Google ne
fonctionnent que depuis l'adresse qui les a demandées : un proxy qui alterne entre plusieurs
adresses, ou entre IPv4 et IPv6, interrompt donc la lecture.

Avec un proxy, Google voit sur ces requêtes l'adresse du proxy au lieu de celle de votre serveur.
sousvide transmet chaque nom d'hôte au proxy, et c'est donc le proxy qui le résout. Ce que le proxy
révèle à son tour, par exemple les requêtes DNS qu'il émet depuis votre réseau, dépend du proxy. Si
le proxy est en panne, les requêtes échouent : sousvide ne se rabat pas sur une connexion directe.

L'exigence d'IPv4 et la vérification `curl -4` ci-dessus concernent une connexion directe. Pour tester
le chemin par le proxy, exécutez ceci là où le proxy est joignable :

```sh
curl -x http://proxy:3128 -sS -o /dev/null -w '%{http_code}\n' https://www.youtube.com/
```

### Rotation d'adresse

`SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL` est destinée à un proxy capable de changer d'adresse. Quand la
requête de métadonnées ou de lecteur d'une vidéo reçoit la vérification anti-bot, sousvide envoie un
POST à cette URL et attend jusqu'à 45 secondes. Une réponse 2xx signifie que le proxy a une nouvelle
adresse.

sousvide repart alors de zéro pour tout ce qui appartenait à l'ancienne adresse : ses clients
YouTube, avec une nouvelle identité de visiteur, et les URL de flux qu'il avait conservées. Il
retente une fois la requête qui a échoué. Si elle échoue encore, vous voyez l'erreur habituelle. Une
nouvelle adresse ne garantit pas que YouTube l'accepte.

- La vérification anti-bot demande une nouvelle adresse, tout comme une recherche à laquelle Google
  répond par sa page « Sorry... ». Une vidéo privée ou soumise à une
  limite d'âge ne le fait pas.
- Les requêtes qui échouent en même temps partagent une seule rotation.
- Les rotations sont espacées d'au moins 60 secondes, avec au plus trois par période de 30 minutes.
  Les suivantes sont ignorées.
- Les recherches ont droit à une seule de ces trois rotations, et seulement si personne n'a ouvert ni lu de
  vidéo via l'instance depuis 15 minutes, car une rotation peut arrêter les vidéos en cours de lecture.
  D'ici là, une recherche refusée affiche l'erreur habituelle. Les 15 minutes repartent aussi de zéro
  quand sousvide redémarre. Si quelqu'un regarde toujours une vidéo, la recherche reste refusée jusqu'à
  la fin de la lecture ou jusqu'à ce que vous changiez vous-même l'adresse du proxy.
  Redémarrez ensuite sousvide, car il conserve des URL de flux de l'ancienne adresse.
- Une rotation due à la vérification anti-bot n'attend pas : une vidéo déjà en cours de lecture peut
  s'arrêter, car ses URL de flux appartiennent à l'ancienne adresse. Après toute rotation, c'est aussi
  le cas d'une vidéo restée en pause plus de 15 minutes. Rechargez la page.
- Chaque rotation écrit une ligne de journal `[youtube-proxy] rotation result=...` avec sa raison et
  est comptée dans `sousvide_youtube_proxy_rotations_total` par `result`
  (`ok`, `failed` ou `skipped`). Tant que les rotations sont ignorées pour la même
  cause, seule la première est journalisée.
