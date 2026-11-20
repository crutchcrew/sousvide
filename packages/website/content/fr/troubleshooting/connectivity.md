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
   une connexion domestique. Ni l'un ni l'autre n'est garanti.
4. Passez à la [dernière version](../operate/upgrades.md) si le canari signale un changement
   d'analyseur.
5. Demandez de l'aide en fournissant les lignes de journal ci-dessus ; voir
   [problèmes de lecture](playback.md#signaler-un-problème).
