---
title: Connecter des applications
description: Utilisez des applications Invidious comme Yattee, Clipious et FreeTube avec votre instance grâce à l'API compatible Invidious, à activer soi-même.
---

sousvide n'a pas encore d'application mobile ou TV ; des applications natives iOS et tvOS sont
prévues. D'ici là, les applications écrites pour [Invidious](https://invidious.io) peuvent utiliser
votre instance : elle sait répondre à l'API Invidious que parlent ces applications, et celles-ci diffusent
la vidéo en passant par votre serveur, exactement comme l'application web.

## Activer l'API

L'API compatible Invidious est désactivée par défaut. Un administrateur l'active avec
`SOUSVIDE_ENABLE_INVIDIOUS_API=on` (voir
[configuration](../reference/environment-variables.md#api-compatible-invidious)). Avec le fichier
Compose du dépôt, ajoutez la variable sous la clé `environment` du service :

```yaml
services:
  sousvide:
    environment:
      SOUSVIDE_ENABLE_INVIDIOUS_API: 'on'
```

Recréez ensuite le conteneur, car un simple redémarrage conserve l'ancien environnement, attendez qu'il
soit signalé comme sain, puis vérifiez que l'API répond :

```sh
docker compose up -d --wait && curl -fsS https://sousvide.example.com/api/v1/stats
```

Lorsque l'API est activée, `curl` affiche un court document JSON contenant `"branch":"sousvide"` ;
lorsqu'elle est désactivée, il échoue avec une erreur 404. Avec `docker run`, ajoutez
`-e SOUSVIDE_ENABLE_INVIDIOUS_API=on` et recréez le conteneur de la même manière.

Avant de l'activer, sachez ceci :

- **Chaque octet passe par votre serveur.** La vidéo, les sous-titres et les miniatures sont relayés
  pour chaque application, exactement comme pour les navigateurs : prévoyez la bande passante.
- **Elle respecte votre mode d'accès.** Sur une instance privée, une application doit se connecter
  avec un compte sousvide. Sur une instance publique, elle peut naviguer et lire sans connexion, dans
  les [limites](../operate/limits.md) habituelles.
- **Toutes les vidéos ne se lisent pas dans une application.** Les applications ont besoin des formats
  vidéo directs que décrit l'API Invidious. Une vidéo que YouTube ne propose que via SABR, que gère le
  lecteur web, échoue dans une application avec « No playable direct formats » ; ouvrez-la plutôt
  dans le navigateur. Les directs peuvent échouer de la même manière ; lorsque l'API renvoie une URL
  HLS pour l'un d'eux, les applications qui prennent en charge HLS le lisent.

## Configurer une application

Utilisez l'adresse que vous ouvrez dans un navigateur, par exemple `https://sousvide.example.com`.

| Application  | Où                                                                  | Remarques                                                                                                                                                                                    |
| ------------ | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Yattee       | Locations, Add Location, Invidious, puis l'URL de l'instance        | Sur une instance privée, ajoutez votre nom d'utilisateur et votre mot de passe sousvide (authentification Basic).                                                                            |
| Clipious     | Settings, Servers, Add server, puis l'URL de l'instance             | Sur une instance privée, utilisez l'authentification Basic avec votre nom d'utilisateur et votre mot de passe sousvide ; une connexion par jeton seule ne peut pas lire une instance privée. |
| FreeTube     | Settings, General, API: Backend Invidious, puis l'URL               | Fonctionne avec les instances privées grâce à l'authentification Basic.                                                                                                                      |
| Materialious | L'instance Invidious dans son environnement ou ses paramètres       | Instances publiques uniquement : elle n'envoie des identifiants que lorsqu'elle lit les données propres à votre compte.                                                                      |
| LibRedirect  | Service YouTube, Invidious, puis l'URL comme instance personnalisée | Envoie les liens YouTube vers les pages de sousvide ; fonctionne que l'API soit activée ou non.                                                                                              |

## Gérer les applications connectées

Lorsque l'API est activée, **Settings → Security → Connected apps** liste les applications auxquelles
vous vous êtes connecté avec un jeton, avec la date de dernière utilisation de chacune. Révoquez-en
une à cet endroit pour la déconnecter. Les jetons expirent aussi après 180 jours sans utilisation, et
changer de mot de passe déconnecte toutes les applications connectées. Les applications qui utilisent
l'authentification Basic envoient plutôt votre mot de passe à chaque requête et n'apparaissent donc pas
dans la liste ; changer de mot de passe les déconnecte aussi.

## Ce qui fonctionne

Les applications peuvent rechercher, ouvrir les chaînes, les playlists, les commentaires et les
tendances, lire des vidéos et des directs et, une fois connectées, consulter et modifier vos
abonnements, vos playlists et votre historique de visionnage. Quelques fonctionnalités d'Invidious ne
sont délibérément pas servies, comme la synchronisation des préférences et l'export des données ; la
[référence de l'API](../reference/api.md#api-compatible-invidious) liste chaque point d'accès et en
quoi il diffère d'Invidious.
