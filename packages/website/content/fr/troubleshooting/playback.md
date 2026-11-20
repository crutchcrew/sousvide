---
title: Problèmes de lecture
description: Ce que signifient les symptômes de lecture courants, comment lire le journal du serveur et comment envoyer des diagnostics de lecture.
---

Cette page couvre les problèmes sur lesquels un utilisateur ou un opérateur peut agir.

## Comment la lecture est servie

Le navigateur demande une vidéo au serveur. Le serveur interroge YouTube et renvoie les détails du
flux, puis le navigateur récupère les médias via le serveur : il ne contacte donc jamais Google. La
plupart des vidéos sont lues en flux directs. Les directs utilisent un manifeste DASH. Quand YouTube
refuse la voie directe, le lecteur se rabat sur SABR, qui nécessite un jeton de preuve d'origine
(proof-of-origin, PO) généré par le serveur.

## Symptômes

| Symptôme                                                                                 | Cause probable                                                                    | Que faire                                                                                                                        |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| La lecture s'arrête au bout d'environ une minute sur une vidéo SABR                      | Le jeton PO est absent ou rejeté                                                  | Cherchez des lignes `[po-token]` dans le journal du serveur. Passez à la dernière version et signalez le problème s'il persiste. |
| De nombreuses requêtes de médias échouent, puis la lecture se bloque environ 15 secondes | Les requêtes de lecture quittent votre serveur depuis des adresses IP différentes | Gardez l'IPv4 sortant fonctionnel ; voir [connectivité YouTube](connectivity.md).                                                |
| Le lecteur signale une erreur, avec des lignes `[po-token]` dans le journal              | YouTube a modifié son défi                                                        | Passez à la dernière version et signalez le problème s'il persiste.                                                              |
| Le lecteur tourne indéfiniment et aucune requête de média n'apparaît                     | L'onglet du navigateur était masqué, ou le code du lecteur n'a pas pu se charger  | Ramenez l'onglet au premier plan et rechargez la page.                                                                           |
| Un direct affiche une erreur ou tourne sans jamais se rétablir                           | Les URL du flux ont expiré ou leur hôte réinitialise les connexions               | Le lecteur recharge la lecture de lui-même. S'il ne se rétablit pas, rechargez la page.                                          |
| Toutes les vidéos échouent depuis un même serveur                                        | YouTube bloque l'adresse IP du serveur ou lui impose des défis                    | Voir [connectivité YouTube](connectivity.md).                                                                                    |

## Lire le journal du serveur

Le serveur journalise les événements de lecture inhabituels avec ces préfixes :

- `[sabr]` : réponses SABR inhabituelles.
- `[proxy]` : échecs en amont pendant le relais des médias.
- `[limit]` : bridage, dû aux [limites de débit et de taille](../operate/limits.md).
- `[po-token]` : problèmes avec le générateur de jetons de preuve d'origine.
- `[playback-diag]` : événements envoyés par les navigateurs qui ont activé les diagnostics.

Les trois premiers et `[po-token]` sont toujours journalisés. Filtrez-les avec :

```sh
docker compose logs sousvide 2>&1 | grep -E '\[(sabr|proxy|limit|po-token|playback-diag)\]'
```

## Envoyer des diagnostics de lecture

Activez **Settings → Player → Send playback diagnostics** pour envoyer à votre serveur les événements
de blocage et de diffusion. C'est désactivé par défaut. Chaque lot contient un identifiant de session
de lecture, l'identifiant de la vidéo, le protocole et le user agent du navigateur, sans URL de vidéo,
jeton ni cookie. Chaque envoi peut contenir jusqu'à 500 événements et est plafonné à 64 Ko.
Désactiver le réglage rejette les envois suivants ; rechargez un
lecteur ouvert pour qu'il cesse de collecter des événements.

## Signaler un problème

Indiquez la version (affichée par `/healthz`), l'identifiant de la vidéo, s'il s'agit d'un direct,
et les lignes de journal pertinentes. Ne collez ni jetons ni secrets. Consultez
[SUPPORT.md](https://github.com/crutchcrew/sousvide/blob/main/SUPPORT.md) pour savoir où demander de
l'aide.
