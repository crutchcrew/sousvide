---
title: Regarder des vidéos
description: Commandes du lecteur, qualité et vitesse de lecture, chapitres, sous-titres et transcription, SponsorBlock, commentaires, file d'attente, directs, AirPlay et picture-in-picture.
---

Ouvrez une vidéo depuis le fil d'accueil, une page de chaîne, des résultats de recherche ou une
playlist. La page affiche le lecteur, le titre et les actions de la vidéo, la file d'attente, la
description et les commentaires.

## Commandes du lecteur

La barre de commandes comprend lecture et pause, le volume, l'affichage du temps, la barre de
progression et ces boutons :

- **Autoplay** lance une vidéo similaire quand la vidéo se termine et que rien ne suit dans la file
  ou la playlist. Il est désactivé par défaut ; l'élément suivant de la file ou de la playlist est lu
  dans tous les cas. Une carte avec un compte à rebours de cinq secondes propose la vidéo suivante,
  avec **Play now** et **Cancel**.
- **Settings** ouvre le menu décrit ci-dessous. Un badge sur son icône indique la qualité en cours de
  lecture lorsqu'elle est HD ou supérieure.
- **AirPlay** et **Picture-in-picture** apparaissent lorsque le navigateur les prend en charge.
- **Fullscreen**, qu'un double-clic sur la vidéo active ou désactive également.

Les raccourcis clavier fonctionnent partout sur la page de lecture, sauf pendant la saisie dans un
champ ou quand un menu ou une boîte de dialogue est ouvert :

| Touche                                         | Action                                                                      |
| ---------------------------------------------- | --------------------------------------------------------------------------- |
| Espace ou K                                    | Lecture ou pause                                                            |
| J et L                                         | Reculer ou avancer de 10 secondes                                           |
| Gauche et droite                               | Reculer ou avancer de la durée de saut des flèches (10 secondes par défaut) |
| 0 à 9                                          | Aller de 0 % à 90 % de la vidéo                                             |
| Début et Fin                                   | Aller au début ou à la fin, ou au direct pour une diffusion                 |
| Ctrl (Option sous macOS) avec gauche et droite | Aller au chapitre précédent ou suivant                                      |
| , et .                                         | Reculer ou avancer d'une image en pause                                     |
| < et >                                         | Ralentir ou accélérer                                                       |
| Haut et bas                                    | Modifier le volume                                                          |
| M                                              | Couper ou rétablir le son                                                   |
| F                                              | Passer en plein écran ou en sortir                                          |
| C                                              | Activer ou désactiver les sous-titres                                       |
| /                                              | Rechercher                                                                  |
| ?                                              | Afficher la liste des raccourcis, aussi présente dans le menu des réglages  |

L'option **Keyboard shortcuts** des [paramètres du lecteur](settings.md#lecteur) désactive les
touches de lettres, de chiffres et de ponctuation. Quand le curseur de volume a le focus, seule la
touche Espace agit sur le lecteur.

Touchez deux fois ou double-cliquez sur le côté gauche ou droit de la vidéo pour reculer ou avancer
d'autant. Continuez à toucher en succession rapide pour enchaîner les sauts ; la vidéo affiche le
saut total, par exemple +20 sec.
Les 35 % extérieurs de l'image de chaque côté servent au saut, et un simple toucher à cet endroit
lance ou met en pause la lecture après un court délai. Le centre lance ou met en pause d'un clic et
bascule en plein écran d'un double-clic. Les flux où l'on ne peut pas se déplacer n'ont pas de zones
latérales.

Maintenez le doigt ou le clic sur la vidéo pendant la lecture pour passer en vitesse 2x jusqu'à ce
que vous relâchiez. Cela ne s'active pas en bord de direct.
Modifiez la durée de saut dans les [paramètres du lecteur](settings.md#lecteur).

## Le menu des paramètres

- **Quality** est un curseur parcourant les résolutions disponibles, qui se termine par Auto.
- **Playback speed** propose de 0.25x à 2x par pas de 0.25.
- **Stream** bascule entre les protocoles disponibles (DASH, SABR ou HLS), lorsque plusieurs sont
  proposés.
- **Captions** et **Audio language** apparaissent quand la vidéo en dispose.
- **Ambient light**, lorsque disponible, et **Loop**, masqué pour les directs.

Votre qualité préférée se règle dans les [paramètres du lecteur](settings.md#lecteur). Auto choisit
la qualité tout seul. Une préférence distincte s'applique sur une connexion cellulaire.

## Chapitres

Quand la vidéo comporte des chapitres, la barre de progression affiche des repères et son infobulle
indique le titre du chapitre. Les chapitres sont aussi listés sous la description. Ils proviennent
de la description du créateur ou des chapitres automatiques de YouTube. Survoler la barre de
progression affiche aussi un aperçu de ce moment, lorsque la vidéo en propose.

## Sous-titres et transcription

Choisissez une piste de sous-titres sous **Captions** dans le menu des paramètres ; les pistes
générées automatiquement sont listées aussi. Les sous-titres s'affichent en bas de l'image, sur deux
lignes au plus à la fois, et remontent tant que les commandes sont visibles. Les directs n'ont pas de
sous-titres.

**Show transcript**, dans le menu d'actions supplémentaires sous le lecteur, affiche une piste de
sous-titres sous forme de texte horodaté. **Copy transcript** copie le texte, et un menu de langue
apparaît quand la vidéo a plusieurs pistes. Le serveur récupère les sous-titres et la transcription :
votre navigateur ne contacte donc jamais YouTube pour cela.

## SponsorBlock

SponsorBlock signale les passages repérés par les spectateurs, comme les placements de sponsors,
l'autopromotion et les rappels d'interaction. Chaque catégorie a deux cases à cocher dans les
paramètres du lecteur :

| Case        | Comportement                                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------------- |
| Segment     | La catégorie est affichée sur la barre de progression                                                               |
| Skip button | Un bouton apparaît tant que la lecture se trouve dans le segment (un bouton de sourdine pour les segments à couper) |

Si les deux sont décochées, la catégorie n'est pas utilisée. Rien n'est sauté ni coupé
automatiquement. Quand un segment sponsorisé commence, un bouton **Skip sponsor** apparaît ;
sélectionnez-le, appuyez sur la flèche droite ou sur L, ou touchez deux fois le côté droit de la
vidéo pour sauter le segment. Un déplacement qui tombe à l'intérieur d'un segment propose le même
bouton. Les temps forts proposent un bouton **Jump to highlight** vers le début de la vidéo, et les
mentions d'accès exclusif affichent un badge. L'accès exclusif n'a pas de case Segment, car il
qualifie la vidéo entière.

Les segments apparaissent sur la barre de progression comme des chapitres à part entière, teintés
d'un jaune pâle, et en survoler un affiche le nom de sa catégorie. Un segment qui chevauche la limite
d'un chapitre du créateur remplace cette limite. Activez **Show segments only on hover** pour les
garder masqués jusqu'à ce que vous survoliez la barre de progression, que vous lui donniez le focus au
clavier ou que vous la fassiez glisser. Sur un écran tactile, les segments s'affichent chaque fois
que les commandes du lecteur sont visibles.

C'est le serveur qui recherche les segments, et votre navigateur ne contacte jamais SponsorBlock. Un
opérateur peut faire pointer le serveur vers un autre serveur SponsorBlock ou désactiver la
fonctionnalité avec [`SOUSVIDE_SPONSORBLOCK_URL`](../reference/environment-variables.md#sponsorblock).
Lorsqu'elle est désactivée, la section SponsorBlock disparaît des paramètres du lecteur. Choisissez
les catégories dans les [paramètres du lecteur](settings.md#lecteur).

## Commentaires

Les commentaires de la vidéo se trouvent sous la description. Triez-les par **Top** ou **Newest**, et
ouvrez les réponses d'un commentaire sous celui-ci ; d'autres se chargent à mesure que vous faites
défiler. Dans une fenêtre étroite, la section commence par une carte avec le nombre de commentaires
et le commentaire principal ; sélectionnez-la pour ouvrir la liste. Les commentaires sont en lecture
seule : vous ne pouvez ni publier, ni répondre, ni aimer. Ils ne sont pas affichés pendant un direct.
Le serveur les récupère, et votre navigateur ne contacte jamais YouTube.

## File d'attente et playlists

La file d'attente se trouve à côté du lecteur. Elle affiche la playlist depuis laquelle vous avez
ouvert la vidéo, avec **Shuffle** et **Loop playlist**, après les vidéos que vous avez ajoutées avec
**Add to queue** depuis le menu d'une vidéo. Les vidéos ajoutées sont conservées pendant la session
du navigateur. Retirez un élément avec son bouton de suppression.

## Directs

Un bouton **Live** indique si vous êtes au bord du direct ; sélectionnez-le pour y revenir. Les
directs conservent une fenêtre DVR allant jusqu'à 12 heures, ce qui permet de revenir en arrière. Les
flux 24 h/24 sont marqués **Station**. Si les URL d'un direct expirent, le lecteur recharge le flux
de lui-même.

## AirPlay et picture-in-picture

AirPlay est proposé dans Safari lorsqu'une vidéo dispose d'un flux AirPlay. Choisir un récepteur lui
confie la lecture, et arrêter AirPlay reprend à la position actuelle. Une diffusion dure au plus six
heures ; relancez-la pour continuer. Les vidéos qui n'utilisent que SABR, ou des DRM, n'ont pas de
flux AirPlay. Le picture-in-picture repose sur la prise en charge propre au navigateur.

## Actions sur une vidéo

Sous le lecteur, vous pouvez aimer une vidéo, l'enregistrer dans À regarder plus tard ou dans une
playlist, la partager et copier son lien YouTube. Le menu d'actions supplémentaires contient aussi
**Show transcript**, ainsi que **Not interested** et **Don't recommend channel** lorsque vous êtes
connecté. Voir [bibliothèque](library.md) et [contenu masqué](library.md#contenu-masqué).

### Nombre de « je n'aime pas »

Le bouton « je n'aime pas » affiche un nombre. YouTube ne publie plus les « je n'aime pas » : ce
nombre est donc une estimation fournie par [Return YouTube Dislike](https://returnyoutubedislike.com).
Le serveur l'interroge avec l'identifiant de la vidéo et rien d'autre, et votre navigateur ne
contacte jamais ce service. Désactivez **Show dislikes** dans les
[paramètres du lecteur](settings.md#lecteur) pour arrêter cette recherche et masquer le nombre ; le
bouton enregistre toujours votre évaluation. Un opérateur peut utiliser une autre source ou
désactiver les compteurs avec
[`SOUSVIDE_YOUTUBE_DISLIKES_ENABLED` et `SOUSVIDE_YOUTUBE_DISLIKES_URL_OVERRIDE`](../reference/environment-variables.md#dislikes-youtube),
et la désactivation des compteurs supprime le réglage.

## Visionnage sans connexion

Sur une instance en mode d'accès public, les visiteurs peuvent regarder sans compte. Enregistrer,
aimer et s'abonner nécessitent une connexion. Voir [modes d'accès](../configure/access.md#modes-daccès).
