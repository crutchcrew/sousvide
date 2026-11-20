---
title: Liste de vérification d'une instance publique
sidebarLabel: Instance publique
description: Ce qu'il faut définir et vérifier avant qu'une instance soit accessible depuis Internet.
---

Parcourez cette liste avant d'exposer une instance. Chaque point renvoie vers la page qui donne les
détails.

## Avant qu'elle soit accessible

1. **Créez le premier administrateur.** Le premier compte d'une instance vide devient
   administrateur, même lorsque les inscriptions sont fermées. Inscrivez-vous tant que vous êtes seul
   à pouvoir joindre le service. Voir
   [accès et comptes](access.md#inscription-et-premier-administrateur).
2. **Choisissez le mode d'accès.** `SOUSVIDE_ACCESS=private` (par défaut) impose la connexion.
   N'utilisez `public` que si vous comptez servir des visiteurs anonymes : la lecture publique relaie
   la vidéo via l'IP et la bande passante de votre serveur. Voir [modes d'accès](access.md#modes-daccès).
3. **Choisissez le mode d'inscription.** Préférez `SOUSVIDE_REGISTRATION=invite` (par défaut). Créez
   les invitations avec la [CLI d'administration](../reference/admin-cli.md#create-invite).
4. **Utilisez HTTPS.** Terminez TLS dans un reverse proxy ou avec les options TLS intégrées. Voir
   [reverse proxies et HTTPS](../install/reverse-proxy.md).
5. **Définissez l'URL publique.** Définissez `SOUSVIDE_PUBLIC_ORIGIN` sur l'URL HTTPS exacte
   qu'utilisent les navigateurs, sans chemin ni barre oblique finale. Les envois de formulaires sont
   vérifiés par rapport à elle.
6. **Ne faites confiance qu'à votre proxy.** Définissez `SOUSVIDE_TRUST_PROXY` avec les IP ou CIDR
   depuis lesquels le proxy se connecte, et transmettez `Host`, `X-Forwarded-Proto` et
   `X-Forwarded-For`. Les limites de débit utilisent l'IP du client déterminée de cette façon.
   Voir [URL publique, proxies et HTTPS](../reference/environment-variables.md#url-publique-proxys-et-https).
7. **Vérifiez HSTS.** Le serveur envoie `Strict-Transport-Security` en HTTPS par défaut
   (`SOUSVIDE_HSTS=on`, un an). Définissez `SOUSVIDE_HSTS=off` si votre proxy l'envoie déjà, et
   `SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS=true` uniquement si tous les sous-domaines utilisent HTTPS.

## Limites et bande passante

Les limites de débit et les budgets de relais quotidiens s'appliquent à toutes les instances.
Comparez-les à votre bande passante : `SOUSVIDE_PROXY_DAILY_BYTES` fixe le volume de vidéo relayé par
utilisateur, ou par IP hors connexion, et par jour UTC. Voir
[limites de débit et de taille](../operate/limits.md). Pour bannir les tentatives de connexion
abusives, utilisez le [filtre fail2ban](../operate/monitoring.md#échecs-de-connexion-et-fail2ban).

## Secrets et données

- Gardez le volume de données et les sauvegardes privés. Le fichier `auth-secret` généré dans
  `SOUSVIDE_DATA_DIR` permet de forger des sessions, et les sauvegardes de la base de données ne
  l'incluent pas.
- Exécutez l'image avec son utilisateur non root par défaut.
- Pour faire tourner les clés de signature, voir
  [exploitation sur Internet](../install/reverse-proxy.md#exposition-sur-internet).
- Définissez `SOUSVIDE_METRICS_TOKEN` (au moins 32 caractères) si vous avez besoin des métriques, ou
  bloquez `/metrics` au niveau du proxy. Sans jeton, `/metrics` renvoie 404 en production. Voir
  [supervision](../operate/monitoring.md).

## La documentation sur l'instance

Chaque instance sert sa propre documentation sur `/docs`. Par défaut, elle est réservée aux
administrateurs. Définissez `SOUSVIDE_PUBLIC_DOCS=true` pour la rendre accessible à tous, y compris
aux visiteurs non connectés, même sur une instance privée. Ce réglage est indépendant de
`SOUSVIDE_ACCESS` ; le reste de l'instance reste protégé. Voir
[accès et comptes](access.md#accès-à-la-documentation) et [points d'accès](../reference/endpoints.md#docs).

## Une fois en ligne

- Effectuez les vérifications de [vérifier le déploiement](../install/reverse-proxy.md#vérifier-le-déploiement).
- Mettez en place les [sauvegardes](../operate/backups.md) et testez une restauration.
- Lisez [SECURITY.md](https://github.com/crutchcrew/sousvide/blob/main/SECURITY.md) pour savoir comment
  signaler des vulnérabilités.
