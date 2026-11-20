---
title: Limites de débit et de taille
description: Limites de débit par route, limites de taille des envois et blocages de connexion, et ce à quoi s'appliquent les chiffres.
---

Les limites sont propres à chaque processus et tenues en mémoire (un redémarrage les remet à zéro). Les compteurs sont indexés par IP du client, ou par
utilisateur pour les routes avec connexion ; voir la [configuration du proxy](../reference/environment-variables.md#url-publique-proxys-et-https)
pour savoir comment l'IP est déterminée. Au-delà d'une limite, les routes JSON répondent `429` avec `Retry-After` ; les formulaires de connexion et
d'inscription redirigent en arrière avec une erreur. Voir les
[définitions des limites](https://github.com/crutchcrew/sousvide/blob/main/packages/app/src/server/limits.ts).

| Route                               | Limite                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Connexion                           | 5 par minute par IP et nom d'utilisateur, 30 par minute par IP (le changement de mot de passe et la suppression de compte partagent ces limites et les blocages ci-dessous) ; en IPv6, aussi 20 par minute par /48 et nom d'utilisateur, et 120 par minute par /48                                                                                                               |
| Inscription                         | 3 par heure par IP                                                                                                                                                                                                                                                                                                                                                               |
| Invitations                         | Vérifier un code et s'inscrire avec partagent 5 essais par IP, rechargés à raison de 10 par heure (en IPv6, aussi 20, rechargés à raison de 40 par heure, par /48) ; ils comptent aussi dans un total de 100 par heure pour toute l'instance, et un avertissement est journalisé quand ce total est épuisé                                                                       |
| Appairage TV                        | Nouveaux codes : rafale de 10, puis 1 par minute, par IP (en IPv6, aussi une rafale de 40, puis 4 par minute, par /48). Consulter, approuver ou refuser un code : rafale de 10, puis 1 toutes les 10 secondes, par utilisateur et par IP. Une TV qui interroge plus souvent que toutes les 5 secondes reçoit l'ordre de ralentir                                                 |
| Recherche                           | rafale de 30, puis 1 toutes les 2 secondes, par utilisateur (par IP hors connexion)                                                                                                                                                                                                                                                                                              |
| Écritures de progression de lecture | rafale de 60, puis 1 par seconde, par utilisateur ; corps de 1 Kio au plus                                                                                                                                                                                                                                                                                                       |
| Imports                             | historique, export de fichiers et envois Takeout 200 Mio (écrits en flux sur le disque) ; fichiers d'abonnements et de playlists 5 Mio chacun ; lot de playlists 50 Mio plus 64 Kio de surcoût multipart ; au plus 50 000 entrées d'historique par utilisateur (les plus récentes sont gardées), deux imports d'historique à la fois (503 avec Retry-After: 30 en cas de charge) |
| Envoi d'avatar                      | 2 Mio, refusé pendant la réception du corps ; l'image stockée est réencodée en WebP                                                                                                                                                                                                                                                                                              |
| Import Gravatar                     | 10 par heure par utilisateur ; le serveur lit au plus 2 Mio depuis gravatar.com, avec un délai de 5 s                                                                                                                                                                                                                                                                            |
| Résolutions du lecteur              | rafale de 20, puis 1 toutes les 3 secondes, par utilisateur (par IP hors connexion)                                                                                                                                                                                                                                                                                              |
| Proxy du lecteur                    | rafale de 120 requêtes, puis 4 par seconde ; 6 flux vidéo simultanés et `SOUSVIDE_PROXY_DAILY_BYTES` par jour par utilisateur (par IP hors connexion) ; corps POST de 1 Mio au plus                                                                                                                                                                                              |
| AirPlay et HLS                      | rafale de 500 requêtes, puis 4 par seconde, par IP, pour le HLS signé que récupèrent les récepteurs AirPlay et les applications natives en développement ; les limites de flux et d'octets du proxy du lecteur s'appliquent aussi                                                                                                                                                |
| Pages anonymes                      | Mode public uniquement, visiteurs non connectés, `/watch`, `/playlist`, `/@handle`, `/shorts` : rafale de 30, puis 1 toutes les 2 secondes par client, et rafale de 120, puis 2 par seconde pour l'ensemble des clients anonymes. Au-delà : `429` avec `Retry-After`                                                                                                             |
| Images anonymes                     | Mode public uniquement, visiteurs non connectés, `/_image` : rafale de 300, puis 5 par seconde par client, et rafale de 1000, puis 20 par seconde pour l'ensemble des clients anonymes. Au-delà : `429`                                                                                                                                                                          |

Les tables de limites de débit et de blocage sont plafonnées à 50 000 entrées. Une entrée qui limite encore n'est jamais
évincée : quand la table est pleine d'entrées actives, un nouveau client ou nom d'utilisateur est refusé pendant quelques
secondes, jusqu'à ce qu'une entrée devienne inactive, si bien qu'un afflux d'adresses (un /48 IPv6 contient 65 536 /64) ne peut pas remettre à zéro
les compteurs de qui que ce soit. Dans les tables de limites de débit, chaque réseau (un /48 IPv6, ou une adresse IPv4) ou
utilisateur connecté peut détenir au plus 1 000 entrées, si bien qu'un seul réseau ne peut pas remplir une table pour tous les autres.
La table des blocages de connexion n'a que le plafond global de 50 000 entrées.

Au-delà de la limite de débit, la connexion a deux niveaux de blocage (les noms d'utilisateur inconnus se comportent de la même façon, si bien qu'aucun
des deux ne révèle lesquels existent ; tous deux répondent comme une limite de débit) :

- **Par nom d'utilisateur et par client.** Un nom d'utilisateur dont la connexion échoue 10 fois en 15 minutes depuis un même
  client (IPv6 comptée par /64) est bloqué pour ce client : 30 secondes, durée doublée à chaque nouvel
  échec, jusqu'à 15 minutes. Une connexion réussie le débloque. Une autre IP n'est pas concernée, si bien qu'un
  attaquant ne peut pas bloquer le véritable utilisateur.
- **Par nom d'utilisateur, tous clients confondus.** Au-delà de 100 échecs en 15 minutes sur l'ensemble des IP, le nom d'utilisateur
  n'accepte plus qu'une tentative toutes les 5 secondes de la part de tout client qui ne s'y est jamais connecté auparavant. Un client
  qui s'y est connecté au cours des 30 derniers jours n'est jamais ralenti. Ces paires réussies ne sont gardées qu'en
  mémoire, si bien qu'un redémarrage les oublie jusqu'à ce que le propriétaire se reconnecte.

Les échecs de connexion sont journalisés pour fail2ban ; voir [échecs de connexion et fail2ban](monitoring.md#échecs-de-connexion-et-fail2ban).
