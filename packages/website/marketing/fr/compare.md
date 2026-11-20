---
title: Comparaison avec les autres front-ends YouTube
description: Ce qui distingue sousvide d'Invidious, Piped, FreeTube, NewPipe, Grayjay et Materialious.
---

Dernière mise à jour : 2026-11-21, pour la colonne sousvide et le texte concernant sousvide. Les entrées des autres
projets ont été vérifiées pour la dernière fois le 2026-10-04. Elles s'appuient sur le README et la documentation de chaque projet,
aux URL indiquées dans Sources. Les lignes que nous n'avons pas pu vérifier pour la plupart des projets sont
omises ; un détail qui n'a pas pu être vérifié est marqué _non vérifié_.

## Côte à côte

|                          | sousvide                                                                                                             | Invidious                                                                      | Piped                                                                  | FreeTube                                  | NewPipe                               | Grayjay                                                  | Materialious                                            |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------- |
| **Modèle**               | Serveur auto-hébergé (web)                                                                                           | Serveur auto-hébergé ou instances publiques (web)                              | Serveur auto-hébergé ou instances publiques (web)                      | Application de bureau (Win/macOS/Linux)   | Application mobile (Android)          | Application de bureau + mobile (Win/macOS/Linux/Android) | Serveur auto-hébergé (web, Android, Android TV, bureau) |
| **Multi-utilisateur**    | Oui                                                                                                                  | Oui                                                                            | Oui                                                                    | Profils locaux                            | Mono-utilisateur                      | Mono-utilisateur                                         | Optionnel (synchronisation chiffrée de bout en bout)    |
| **Import**               | Abonnements, playlists et historique depuis Google Takeout, Invidious, NewPipe et FreeTube ; abonnements depuis OPML | Import depuis YouTube, NewPipe, FreeTube                                       | Abonnements depuis Takeout, NewPipe, FreeTube et Invidious ; playlists | Import depuis YouTube, Invidious, NewPipe | Import depuis des sauvegardes NewPipe | _Non vérifié_                                            | Import/export des abonnements                           |
| **Abonnements**          | Oui                                                                                                                  | Oui                                                                            | Oui                                                                    | Oui (en local)                            | Oui (en local)                        | Oui (multiplateforme)                                    | Oui                                                     |
| **Historique**           | Oui (côté serveur)                                                                                                   | Oui                                                                            | Dans le navigateur (désactivé par défaut)                              | Oui (en local)                            | Oui (en local)                        | Oui (en local)                                           | Oui (synchronisé)                                       |
| **Watch Later / J'aime** | Oui                                                                                                                  | Playlists                                                                      | Playlists                                                              | Playlists                                 | Playlists locales                     | Playlists                                                | Playlists                                               |
| **Fil d'accueil**        | Vidéos populaires non vues des abonnements, mêlées à des recommandations                                             | Fil des abonnements, populaires/tendances                                      | Fil des abonnements, tendances                                         | Fil des abonnements, tendances            | Fil des abonnements, tendances        | Fil multi-sources                                        | Fil des abonnements                                     |
| **Lecteur**              | Shaka 5, DASH/SABR adaptatif, jetons PO côté serveur                                                                 | HTML5 ; companion (youtube.js) pour les URL de flux                            | HTML5 ; backend (NewPipeExtractor)                                     | Extracteur intégré ou API Invidious       | Personnalisé (basé sur ExoPlayer)     | Natif (ExoPlayer sur Android)                            | HTML5 via Invidious ou repli local                      |
| **Clients mobiles / TV** | Web ; clients Invidious comme Yattee et Clipious via l'API optionnelle (prévus : iOS, tvOS)                          | Web ; Yattee (iOS/tvOS/macOS) et Materialious (Android TV) comme clients tiers | Web (PWA) ; LibreTube (Android)                                        | Bureau uniquement                         | Android uniquement                    | Android, bureau                                          | Web, Android, Android TV, bureau                        |
| **API publique**         | API native, documentée ; API compatible Invidious optionnelle                                                        | REST/JSON, documentée                                                          | API JSON                                                               | Aucune                                    | Bibliothèque NewPipe Extractor        | Système de plugins (sources JavaScript)                  | Aucune documentée                                       |
| **Licence**              | AGPL-3.0                                                                                                             | AGPL-3.0                                                                       | AGPL-3.0                                                               | AGPL-3.0                                  | GPL-3.0                               | Source First 1.1 (non FOSS)                              | AGPL-3.0                                                |
| **Dernière version**     | Pré-1.0                                                                                                              | v2.20260804.1 (août 2026)                                                      | Commits actifs (sept. 2026)                                            | v0.25.3-beta (août 2026)                  | v0.29.1 (août 2026)                   | Build 391 (juil. 2026)                                   | v1.18.8 (oct. 2026)                                     |

## Principales différences

En bref : une interface moderne, des fonctionnalités complètes et des réglages que chacun ajuste. Le
lecteur gère la qualité adaptative, les chapitres, les sous-titres, SponsorBlock et l’image dans
l’image, et chaque compte choisit sa qualité préférée, ses catégories SponsorBlock, ses
recommandations et ses chaînes masquées.

### Des recommandations classées sur votre serveur

Votre fil d'accueil affiche ce que vous n'avez pas encore vu parmi vos abonnements, mêlé à des suggestions tirées
des vidéos similaires de YouTube. Votre serveur classe ces suggestions selon vos visionnages récents, vos J'aime et vos abonnements. Invidious s'ouvre
sur les vidéos populaires ou les tendances, et Piped sur les tendances ; tous deux proposent aussi un simple fil
d'abonnements chronologique. sousvide en a un aussi, sur sa propre page.

### Un conteneur, un fichier

sousvide tourne dans un seul conteneur et garde comptes, abonnements, historique et playlists dans un seul fichier
SQLite que vous pouvez sauvegarder ou déplacer. Une instance Invidious de production fait tourner trois conteneurs : Invidious, PostgreSQL et
le service invidious-companion dont il a besoin pour la lecture. L'installation officielle de Piped fait tourner de cinq
à huit conteneurs, dont PostgreSQL, un proxy et le front-end, sur trois noms d'hôte.

### Privé et sur invitation

Une nouvelle instance demande de se connecter. Le premier compte devient administrateur sans invitation ; ensuite, les comptes proviennent d'invitations que vous créez. Vous pouvez
plus tard rendre l'instance publique ou ouvrir les inscriptions. Invidious et Piped peuvent désactiver les inscriptions, mais n'ont pas de mode privé ou sur invitation.

### Bibliothèque et liste de blocage

Vous avez un historique de visionnage où vous pouvez chercher, des J'aime, Watch Later et une file de lecture, ainsi
qu'un moyen de masquer les chaînes et les vidéos que vous ne voulez jamais voir. Invidious garde l'historique sur le
serveur mais ne permet pas d'y chercher ; Piped le garde dans le navigateur et le désactive par défaut. Aucun des deux
n'a de J'aime, de Watch Later ou de liste de chaînes bloquées.

### Compromis

- **sousvide est en pré-1.0** : attendez-vous à des changements incompatibles, et pas d'API stable avant la 1.0.
- **Pas d'application mobile propre** : sousvide est pensé d'abord pour le web. Des clients natifs iOS et tvOS sont prévus
  mais pas encore disponibles. NewPipe, Grayjay et Yattee (un client natif pour les plateformes Apple) servent dès maintenant les utilisateurs
  sur mobile et TV. En attendant que sousvide ait les siennes, une instance avec l'API compatible Invidious activée
  fonctionne avec des applications écrites pour Invidious, comme Yattee et Clipious.
- **Pas d'instance hébergée par le projet** : sousvide est uniquement auto-hébergé. Invidious et Piped proposent des dizaines d'instances
  publiques.
- **Écosystème** : Invidious a une API mature utilisée par des applications tierces (Yattee, Materialious,
  LibRedirect). L'API native de sousvide, celle qu'utilise son application web, est
  [documentée](/fr/docs/reference/api) mais pas encore versionnée,
  et peut changer avant la 1.0. Son API compatible Invidious est optionnelle
  (`SOUSVIDE_ENABLE_INVIDIOUS_API=on`) et couvre les points d'accès qu'utilisent ces applications, pas tout Invidious : Yattee,
  Clipious et FreeTube peuvent utiliser une instance (Materialious aussi, sur une instance publique). LibRedirect peut
  envoyer les liens YouTube vers une instance, avec ou sans elle.

### Ce que le tableau ne montre pas

Le tableau n'a pas de lignes pour les fonctionnalités que nous n'avons pas vérifiées dans les autres projets. Sur la page de visionnage,
sousvide propose aussi les chapitres, les sous-titres et une transcription, les commentaires à lire, les segments SponsorBlock avec
un bouton pour les passer, et une estimation du nombre de dislikes issue de Return YouTube Dislike ; voir
[regarder des vidéos](/fr/docs/use/watching). Les directs se lisent avec jusqu'à 12 heures de retour en arrière, et les shorts
ont leur propre onglet de chaîne et leur propre filtre de recherche.

### Yattee et Materialious

**Yattee** est un lecteur natif pour iOS/tvOS/macOS. Il n'a pas de colonne à lui ; il est mentionné parce qu'il comble des lacunes sur les
plateformes Apple qu'Invidious et Piped ne couvrent pas seuls. Cette note porte sur
la bêta actuelle de Yattee 2 (2.0.0-beta.270, août 2026, via TestFlight) plutôt que sur la dernière version
stable (v1.5.1, janv. 2024). Yattee 2 fonctionne toujours avec les instances Invidious et Piped (les notes de version de sa bêta
corrigent la recherche et les sous-titres d'Invidious et les flux de Piped), et ajoute Yattee Server, un
backend auto-hébergé construit sur yt-dlp qui prend en charge plus de 1000 sites.

**Materialious** est un front-end Material Design pour Invidious avec son propre système de comptes optionnel,
la prise en charge d'Android TV et des versions régulières (v1.18.8, oct. 2026). Il figure ici parce qu'il ajoute des applications
natives sur plusieurs plateformes et une synchronisation chiffrée de bout en bout par-dessus un backend Invidious.

## Pourquoi nous avons créé sousvide

Les front-ends YouTube ne manquent pas, et nous avons utilisé la plupart d'entre eux. Nous en avons créé un de plus parce que :

1. **Aucun n'a l'ensemble de fonctionnalités que nous voulions.** Nous voulions un seul serveur auto-hébergé partagé par tout
   le foyer, avec des comptes personnels, l'historique YouTube importé, un fil d'accueil qui soit plus
   qu'une liste chronologique, et une lecture où le navigateur ne contacte jamais Google. Chacune des options
   ci-dessous en couvre une partie ; aucune ne couvre le tout.
2. **Même les options les plus récentes semblent datées.** Leurs interfaces, leur lecture et leur déploiement sont en retard sur
   ce que permettent les standards web actuels et le YouTube d'aujourd'hui. sousvide utilise le DASH adaptatif et SABR avec
   DVR en direct, gère les jetons PO sur le serveur, génère ses pages côté serveur, et se livre sous la forme d'un seul
   conteneur avec un seul fichier SQLite.
3. **Créer un bon logiciel coûte moins cher.** Les outils de développement modernes permettent à un seul ingénieur
   expérimenté de construire un produit complet et bien testé, et de lui garder des partis pris : une direction claire plutôt que toutes les options pour tout le monde.
4. **Nous l'utilisons tous les jours.** sousvide tourne sur notre propre serveur. Ce qui nous agace est corrigé, et les fonctionnalités
   gagnent leur place en étant utilisées.
5. **Rien d'autre à faire tourner.** Un seul processus et un seul fichier de base de données, sans base de données
   externe, cache ou file d'attente à côté.

sousvide est jeune : en pré-1.0, et sans application mobile pour l'instant.

## Sources

Toutes consultées le 2026-10-04, sauf les détails sur le déploiement, le fil d'accueil, l'import, l'historique et
l'accès d'Invidious et de Piped, vérifiés dans leur code source le 2026-11-21. Les affirmations concernant sousvide
proviennent de son propre code et de sa
[référence de l'API](/fr/docs/reference/api), à la date du 2026-11-21.

- [README d'Invidious](https://github.com/iv-org/invidious)
- [Documentation de l'API Invidious](https://docs.invidious.io/api/)
- [README d'invidious-companion](https://github.com/iv-org/invidious-companion)
- [README de Piped](https://github.com/TeamPiped/Piped)
- [Installation d'Invidious](https://github.com/iv-org/documentation/blob/master/docs/installation.md)
- [Configuration d'Invidious](https://github.com/iv-org/invidious/blob/master/config/config.example.yml)
- [Modèles Docker de Piped](https://github.com/TeamPiped/Piped-Docker/tree/main/template)
- [Auto-hébergement de Piped](https://docs.piped.video/docs/self-hosting/)
- [README de FreeTube](https://github.com/FreeTubeApp/FreeTube)
- [README de NewPipe](https://github.com/TeamNewPipe/NewPipe)
- [README de Grayjay Android](https://github.com/futo-org/grayjay-android) (miroir en lecture seule)
- [Grayjay Desktop](https://github.com/futo-org/Grayjay.Desktop) (miroir en lecture seule)
- [Licence de Grayjay](https://github.com/futo-org/grayjay-android/blob/master/LICENSE.md) (Source First License 1.1)
- [README de Materialious](https://github.com/Materialious/Materialious)
- [README de Yattee](https://github.com/yattee/yattee)
- [Versions de Yattee](https://github.com/yattee/yattee/releases) (2.0.0-beta.270, 2026-08-23)
- [Yattee Server](https://github.com/yattee/yattee-server)
