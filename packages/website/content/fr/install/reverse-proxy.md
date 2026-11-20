---
title: Reverse proxys et HTTPS
sidebarLabel: Reverse proxy
description: Définissez l'URL publique, terminez le TLS et transmettez les bons en-têtes avec Caddy, nginx, Traefik ou l'option TLS intégrée.
---

Installez sousvide avec [Docker ou Compose](docker.md) ou [depuis les sources](source.md), puis créez le
premier compte administrateur tant que le service n'est joignable que par vous. Choisissez l'un des exemples de proxy
ci-dessous, ou utilisez le [TLS intégré](#tls-intégré). Remplacez `sousvide.example.com` par votre domaine, faites pointer
ses enregistrements DNS vers le serveur et autorisez les ports TCP entrants 80 et 443.

## Réglages de l'application

Définissez `SOUSVIDE_PUBLIC_ORIGIN` sur l'origine exacte vue par le navigateur, schéma et éventuel port non standard
compris, sans chemin ni barre oblique finale :

```dotenv
SOUSVIDE_PUBLIC_ORIGIN=https://sousvide.example.com
```

C'est obligatoire derrière un reverse proxy. Les envois de formulaires et les écritures d'API sont vérifiés par rapport à elle ;
sinon, l'inscription et la connexion échouent avec un 403, « Cross-origin request rejected ». Transmettre des
en-têtes ne remplace pas ce réglage. Redémarrez ou recréez sousvide après avoir modifié son
environnement.

Définissez `SOUSVIDE_TRUST_PROXY` avec uniquement les IP ou CIDR par lesquels le proxy se connecte, séparés par des virgules. Pour un proxy
qui se connecte directement à une installation depuis les sources via le loopback IPv4, utilisez `SOUSVIDE_TRUST_PROXY=127.0.0.1`.
Pour un proxy sur l'hôte qui atteint le port publié par Docker, l'application peut voir à la place la passerelle du bridge
Docker. Inspectez le réseau du conteneur et utilisez cette adresse de connexion.

Avec Compose, depuis le répertoire d'installation :

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' "$(docker compose ps -q sousvide)"
```

Avec `docker run` :

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' sousvide
```

L'exemple Traefik ci-dessous donne au proxy une adresse fixe et ne fait confiance qu'à celle-ci. N'utilisez jamais
`0.0.0.0/0` ni `::/0`. sousvide ne fait confiance à `X-Forwarded-For` que s'il vient d'un pair listé, lit la chaîne
en partant de la droite et ignore les sauts de confiance. Laisser `SOUSVIDE_TRUST_PROXY` vide derrière un proxy fait partager
à tous les utilisateurs une même limite de débit par IP, si bien qu'un seul visiteur peut bloquer la connexion pour tout le monde.

Le proxy doit conserver `Host` et envoyer `X-Forwarded-Proto` et `X-Forwarded-For`. Chaque proxy doit
ajouter l'adresse de son pair immédiat, ou remplacer par cette adresse une chaîne entrante non fiable.
Si un autre proxy ou un CDN se trouve devant, configurez aussi ses adresses de confiance à chaque saut.
Les exemples supposent que le proxy accepte directement les connexions des navigateurs.

Laissez `SOUSVIDE_TLS_CERT_PATH`, `SOUSVIDE_TLS_KEY_PATH` et `SOUSVIDE_HTTP_REDIRECT_PORT` non définies quand le proxy termine le TLS.
sousvide fonctionne en mode HTTPS lorsqu'il sert lui-même le TLS ou que `SOUSVIDE_PUBLIC_ORIGIN` commence par `https:`, si bien
qu'un proxy qui termine le TLS et parle en HTTP simple à sousvide en bénéficie aussi. En mode HTTPS, les cookies
de connexion sont `Secure` et nommés `__Host-at` et `__Host-rt`, HSTS est envoyé sauf avec `SOUSVIDE_HSTS=off`, et
`upgrade-insecure-requests` est ajouté aux réponses qui portent une Content Security Policy. Sinon,
les cookies sont nommés `at` et `rt`, sans ces protections.
Si votre proxy ajoute déjà HSTS, définissez `SOUSVIDE_HSTS=off` dans sousvide pour éviter les en-têtes en double.
Gardez le port 7676 privé : publiez-le sur le loopback pour un proxy sur l'hôte, ou utilisez un réseau Docker partagé
sans le publier pour un proxy en conteneur.

## Envois de fichiers et flux vidéo

Autorisez des corps de requête de **256 Mo** (268 435 456 octets, soit 256 Mio) sur `/api/imports/` pour les imports
Google Takeout. Autorisez 3 Mio sur `/api/account/avatar` pour le fichier d'avatar de 2 Mio plus l'encapsulation.
Gardez des limites plus basses ailleurs. Ce sont des plafonds côté proxy ; sousvide applique toujours ses propres limites,
dont 200 Mio pour l'historique, l'export de fichiers et les envois Takeout, et des limites plus basses pour les autres formats
d'import.

Les réponses vidéo via `/player/proxy` peuvent rester ouvertes plusieurs minutes. Utilisez un long délai de lecture
amont, par exemple 300 secondes entre deux lectures, et diffusez les réponses en flux sans mettre en mémoire tampon toute la
vidéo. Évitez un délai court sur la durée totale de la réponse ; les directs peuvent durer bien plus longtemps.

Ne définissez pas deux fois la même directive quand vous incluez un extrait partagé. Vérifiez ce que l'extrait
contient déjà avant d'ajouter des en-têtes, des limites de corps ou des délais. Dans nginx, répéter une directive
comme `proxy_read_timeout` dans le même contexte de configuration peut empêcher le démarrage. La limite de corps d'un
bloc location peut volontairement remplacer une limite héritée du serveur, comme dans l'exemple ci-dessous.

## Compression des réponses

sousvide compresse en gzip ses propres réponses HTML, JSON et texte quand le navigateur accepte gzip, et laisse
intactes la vidéo, les images et les réponses déjà encodées. Derrière un proxy, laissez un seul côté compresser. Si votre
proxy compresse les réponses, retirez l'en-tête `Accept-Encoding` du navigateur de la requête qu'il
transmet à sousvide. sousvide envoie alors des corps non compressés et le proxy les compresse une seule fois, avec
brotli ou zstd s'il les propose. Oublier cette étape ne casse pas les pages, puisque les proxys ignorent
les réponses qui portent déjà `Content-Encoding`, mais le travail s'exécute alors dans l'unique boucle
d'événements de sousvide et les meilleurs codecs du proxy restent inutilisés.

Limitez la compression du proxy aux types texte et JSON pour que la vidéo de `/player/proxy` et les miniatures
`/_image` passent sans modification.

- nginx : ajoutez `proxy_set_header Accept-Encoding "";` à côté des autres lignes `proxy_set_header` dans
  le serveur HTTPS et activez `gzip on;`, `gzip_vary on;` ainsi qu'une liste `gzip_types` de types texte et
  JSON. La valeur par défaut de `gzip_types` exclut déjà la vidéo et les images.
- Caddy : ajoutez `header_up -Accept-Encoding` dans `reverse_proxy` et une directive `encode zstd gzip`
  dans le bloc du site. Par défaut, `encode` ne compresse que les types assimilables à du texte.
- Traefik : associez un middleware `compress` avec `includedcontenttypes` listant `text/html`,
  `text/css`, `application/javascript` et `application/json`, et un middleware `headers` avec
  `customrequestheaders.Accept-Encoding=` (une valeur vide supprime l'en-tête).

Si le proxy ne compresse pas, ne changez rien : sousvide compresse et le proxy transmet le corps
gzip tel quel.

## Caddy

Cet exemple Caddy 2 tourne sur l'hôte et joint sousvide sur `127.0.0.1:7676`. Caddy obtient et
renouvelle les certificats et redirige automatiquement HTTP vers HTTPS. Enregistrez ceci sous `/etc/caddy/Caddyfile` :

```caddyfile
(sousvide_upstream) {
    reverse_proxy 127.0.0.1:7676 {
        transport http {
            read_timeout 300s
        }
    }
}

sousvide.example.com {
    handle /api/imports/* {
        request_body {
            max_size 268435456
        }
        import sousvide_upstream
    }

    handle /api/account/avatar {
        request_body {
            max_size 3145728
        }
        import sousvide_upstream
    }

    handle {
        request_body {
            max_size 1048576
        }
        import sousvide_upstream
    }
}
```

Caddy conserve `Host` et fournit les en-têtes de transfert par défaut ; des directives `header_up` supplémentaires
sont inutiles ici. L'extrait partagé est importé une fois par handler exclusif. Voir dans la documentation de Caddy les
[valeurs par défaut et délais du proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) et les
[limites de corps de requête](https://caddyserver.com/docs/caddyfile/directives/request_body).

Validez et rechargez :

```sh
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

## nginx

Ce site tourne sur l'hôte et termine le TLS au niveau de nginx. Obtenez d'abord un certificat, par exemple
avec le challenge DNS de Certbot. Pour HTTP-01, n'activez au départ que le serveur du port 80 ci-dessous et utilisez
`certbot certonly --webroot -w /var/www/certbot -d sousvide.example.com` ; créez d'abord le webroot.
Activez le serveur HTTPS une fois les fichiers de certificat présents. Enregistrez le site dans le répertoire de sites
inclus par nginx, dans le contexte `http` :

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name sousvide.example.com;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }
    location / {
        return 308 https://sousvide.example.com$request_uri;
    }
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name sousvide.example.com;

    ssl_certificate /etc/letsencrypt/live/sousvide.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/sousvide.example.com/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:SSL:10m;

    client_max_body_size 1m;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 300s;
    proxy_buffering off;

    location /api/imports/ {
        client_max_body_size 256m;
        proxy_pass http://127.0.0.1:7676;
    }

    location = /api/account/avatar {
        client_max_body_size 3m;
        proxy_pass http://127.0.0.1:7676;
    }

    location / {
        proxy_pass http://127.0.0.1:7676;
    }
}
```

Le [délai de lecture de nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_read_timeout)
s'applique entre deux lectures, et ne limite pas le flux à cinq minutes. Dans cet exemple, c'est sousvide qui fournit
HSTS. Configurez le deploy hook de renouvellement de Certbot pour recharger nginx après chaque renouvellement, puis validez
et rechargez le site :

```sh
sudo nginx -t
sudo systemctl reload nginx
```

## Traefik avec des labels Compose

Ce fichier Compose autonome remplace le fichier Compose limité à l'application ; il ne s'y superpose pas.
Créez le premier compte administrateur en suivant le [guide Docker](docker.md#créer-le-premier-compte-administrateur),
puis arrêtez ce déploiement sans supprimer son volume de données. Utilisez ci-dessous le nom de son volume existant
(`sousvide` pour l'exemple `docker run` ; généralement `<project>_sousvide` pour Compose). Listez les volumes
avec `docker volume ls`. Créez un fichier `.env` à côté du nouveau fichier :

```dotenv
SOUSVIDE_VERSION=<version>
SOUSVIDE_DATA_VOLUME=sousvide
ACME_EMAIL=you@example.com
```

Enregistrez ceci sous `compose.yaml`. Modifiez chaque occurrence de `sousvide.example.com`. L'exemple utilise
Traefik v3.6 et un sous-réseau dédié ; choisissez-en un autre s'il chevauche vos réseaux existants.

```yaml
services:
  traefik:
    image: traefik:v3.6
    restart: unless-stopped
    command:
      - --providers.docker=true
      - --providers.docker.exposedbydefault=false
      - --entrypoints.web.address=:80
      - --entrypoints.web.http.redirections.entrypoint.to=websecure
      - --entrypoints.web.http.redirections.entrypoint.scheme=https
      - --entrypoints.websecure.address=:443
      - --entrypoints.websecure.transport.respondingtimeouts.readtimeout=300s
      - --entrypoints.websecure.transport.respondingtimeouts.writetimeout=0s
      - --certificatesresolvers.letsencrypt.acme.email=${ACME_EMAIL:?set ACME_EMAIL}
      - --certificatesresolvers.letsencrypt.acme.storage=/letsencrypt/acme.json
      - --certificatesresolvers.letsencrypt.acme.httpchallenge.entrypoint=web
    ports:
      - '80:80'
      - '443:443'
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
      - certificates:/letsencrypt
    networks:
      proxy:
        ipv4_address: 172.30.76.2

  sousvide:
    image: ghcr.io/crutchcrew/sousvide:${SOUSVIDE_VERSION:?set SOUSVIDE_VERSION}
    restart: unless-stopped
    volumes:
      - sousvide:/data
    environment:
      SOUSVIDE_PUBLIC_ORIGIN: https://sousvide.example.com
      SOUSVIDE_TRUST_PROXY: 172.30.76.2
      SOUSVIDE_ACCESS: private
      SOUSVIDE_REGISTRATION: invite
    networks:
      - proxy
    labels:
      - traefik.enable=true
      - traefik.docker.network=sousvide-proxy
      - traefik.http.services.sousvide.loadbalancer.server.port=7676
      - traefik.http.services.sousvide.loadbalancer.passhostheader=true
      - traefik.http.routers.sousvide.rule=Host(`sousvide.example.com`)
      - traefik.http.routers.sousvide.entrypoints=websecure
      - traefik.http.routers.sousvide.tls.certresolver=letsencrypt
      - traefik.http.routers.sousvide.service=sousvide
      - traefik.http.routers.imports.rule=Host(`sousvide.example.com`) && PathPrefix(`/api/imports/`)
      - traefik.http.routers.imports.entrypoints=websecure
      - traefik.http.routers.imports.tls.certresolver=letsencrypt
      - traefik.http.routers.imports.service=sousvide
      - traefik.http.routers.imports.middlewares=takeout-limit
      - traefik.http.middlewares.takeout-limit.buffering.maxrequestbodybytes=268435456
      - traefik.http.middlewares.takeout-limit.buffering.memrequestbodybytes=1048576
      - traefik.http.routers.avatar.rule=Host(`sousvide.example.com`) && Path(`/api/account/avatar`)
      - traefik.http.routers.avatar.entrypoints=websecure
      - traefik.http.routers.avatar.tls.certresolver=letsencrypt
      - traefik.http.routers.avatar.service=sousvide
      - traefik.http.routers.avatar.middlewares=avatar-limit
      - traefik.http.middlewares.avatar-limit.buffering.maxrequestbodybytes=3145728

networks:
  proxy:
    name: sousvide-proxy
    ipam:
      config:
        - subnet: 172.30.76.0/24

volumes:
  sousvide:
    external: true
    name: ${SOUSVIDE_DATA_VOLUME:?set the existing data volume name}
  certificates:
```

Traefik transmet l'hôte et définit les en-têtes de transfert par défaut. Les routeurs d'envoi, plus spécifiques,
l'emportent sur le routeur basé uniquement sur l'hôte. N'associez le
[middleware de buffering](https://doc.traefik.io/traefik/reference/routing-configuration/http/middlewares/buffering/)
qu'aux envois : il met aussi les réponses en mémoire tampon, ce qui empêcherait la diffusion vidéo sur le routeur
général. Les autres routes conservent les limites de corps plus basses de sousvide. Prévoyez de l'espace disque pour Traefik
pour les envois mis en tampon simultanément. Ses
[délais de point d'entrée](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/)
accordent cinq minutes pour lire un envoi et aucune échéance totale d'écriture de la réponse, si bien que les longues vidéos continuent
d'être diffusées. Augmentez `readtimeout` pour les connexions d'envoi plus lentes.

```sh
docker compose config
docker compose up -d
docker compose logs traefik sousvide
```

## TLS intégré

sousvide peut servir directement le HTTPS. Définissez `SOUSVIDE_TLS_CERT_PATH` et `SOUSVIDE_TLS_KEY_PATH` sur des fichiers PEM lisibles
par son utilisateur d'exécution. Cet exemple utilise des certificats existants et expose un écouteur HTTP de redirection
séparé. Définissez `SOUSVIDE_VERSION` sur la version choisie, puis arrêtez et supprimez le conteneur en cours d'exécution
en conservant son volume de données. L'exemple monte le volume `sousvide` du
[guide `docker run`](docker.md#avec-docker-run) ; après une installation avec Compose, le volume s'appelle généralement
`<project>_sousvide` (listez-les avec `docker volume ls`), indiquez donc ce nom dans les deux
options `-v sousvide:/data`. Avec un volume erroné, ou un volume dont l'instance n'a jamais eu de premier administrateur, la prochaine personne à s'inscrire
deviendrait administrateur : la commande vérifie donc d'abord, en lecture seule, que la base de données du volume contient un compte administrateur
et s'arrête si ce n'est pas le cas. Vérifiez que votre compte existant peut se
connecter juste après son démarrage.

```sh
docker run --rm --entrypoint bun -v sousvide:/data "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION" -e \
  'import { Database } from "bun:sqlite"; const db = new Database("/data/sousvide.db", { readonly: true }); if (!db.query("SELECT 1 FROM users WHERE role = ?").get("admin")) { console.error("No admin account on this volume: not starting."); process.exit(1) }' \
  && docker run -d \
  --name sousvide \
  --restart unless-stopped \
  -p 443:7676 -p 80:8080 \
  -v sousvide:/data \
  -v /etc/sousvide-certs:/certs:ro \
  -e SOUSVIDE_PUBLIC_ORIGIN=https://sousvide.example.com \
  -e SOUSVIDE_TLS_CERT_PATH=/certs/fullchain.pem \
  -e SOUSVIDE_TLS_KEY_PATH=/certs/privkey.pem \
  -e SOUSVIDE_HTTP_REDIRECT_PORT=8080 \
  -e SOUSVIDE_ACCESS=private \
  -e SOUSVIDE_REGISTRATION=invite \
  "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
```

L'écouteur HTTP envoie une redirection 308 vers `SOUSVIDE_PUBLIC_ORIGIN`, qui doit utiliser `https:`. Le healthcheck
de l'image gère le TLS. Laissez `SOUSVIDE_TRUST_PROXY` vide quand les clients se connectent directement.

L'utilisateur de l'image est normalement UID 100, GID 101 ; vérifiez-le pour votre version avec
`docker run --rm --entrypoint id "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"`. Copiez les certificats
renouvelés dans un répertoire dédié lisible par cet utilisateur, plutôt que de monter les liens symboliques de Certbot
sans leurs cibles :

```sh
sudo install -d -o 100 -g 101 -m 0750 /etc/sousvide-certs
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/fullchain.pem /etc/sousvide-certs/fullchain.pem
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/privkey.pem /etc/sousvide-certs/privkey.pem
docker restart sousvide
```

Exécutez ces commandes dans le deploy hook de Certbot après chaque renouvellement. Le rechargement à chaud des certificats n'est pas disponible ;
un redémarrage est nécessaire. Des fichiers de certificat absents ou illisibles empêchent le démarrage. Pour une installation depuis les sources,
utilisez à la place la propriété de l'utilisateur du service et redémarrez son service systemd.

## Exposition sur Internet

- Créez le premier compte administrateur avant d'exposer l'instance, même avec les inscriptions fermées.
- Gardez `SOUSVIDE_ACCESS=private`, sauf si vous comptez autoriser l'usage anonyme. La lecture publique utilise
  l'IP et la bande passante de votre serveur ; les requêtes et flux anonymes restent soumis aux budgets de l'application.
- Préférez `SOUSVIDE_REGISTRATION=invite`. Créez des invitations avec la
  [CLI d'administration](../reference/admin-cli.md) : `docker compose exec sousvide sousvide-admin create-invite`
  avec Compose, `docker exec sousvide sousvide-admin create-invite` après `docker run`, ou
  `bun run admin -- create-invite` depuis `packages/app` pour une installation depuis les sources.
- Définissez exactement la `SOUSVIDE_PUBLIC_ORIGIN` en HTTPS et ne faites confiance qu'aux proxys qui se connectent.
- Définissez `SOUSVIDE_METRICS_TOKEN` avec au moins 32 caractères si vous avez besoin des métriques, ou bloquez `/metrics` au niveau du
  proxy. En production, `/metrics` renvoie 404 sans jeton.
- Gardez le volume de données et les sauvegardes privés. Le fichier `auth-secret` de `SOUSVIDE_DATA_DIR` peut servir à forger
  des sessions ; les sauvegardes de la base de données ne l'incluent pas. Exécutez l'image avec son utilisateur non root par défaut.

Pour faire tourner les clés de signature, placez la nouvelle clé en premier dans `SOUSVIDE_AUTH_SECRETS`, séparée des autres par des virgules (chaque clé doit
faire au moins 32 caractères), redémarrez, et conservez l'ancienne clé au moins 6 heures pour ne pas interrompre
la lecture (10 minutes suffisent seulement pour les sessions de connexion), ou 72 heures si les invitations inutilisées doivent rester
valides (voir [accès](../configure/access.md#invitations-et-cli-dadministration)), avant de la retirer et de
redémarrer à nouveau.

Voir [SECURITY.md](https://github.com/crutchcrew/sousvide/blob/main/SECURITY.md) pour signaler une vulnérabilité.

## Vérifier le déploiement

Les exemples doivent être validés sur votre hôte, avec ses certificats, son réseau et sa version de proxy. Lancez
la vérification de configuration correspondante ci-dessus, puis :

```sh
curl --fail -I https://sousvide.example.com/healthz
curl -I http://sousvide.example.com/healthz
```

Le HTTPS doit renvoyer 200 avec `Strict-Transport-Security`, et le HTTP rediriger vers HTTPS. Connectez-vous
une fois pour vérifier les envois de formulaires ; un 403 cross-origin signifie généralement que `SOUSVIDE_PUBLIC_ORIGIN` diffère de l'origine
du navigateur. Importez un fichier Takeout et lisez une vidéo pendant plus de cinq minutes. Un 413 généré par le proxy
renvoie à sa limite de corps ; un refus de l'application peut refléter la limite d'import plus basse de sousvide.
Si la lecture s'arrête à intervalle fixe, vérifiez les délais de réponse et de lecture amont de chaque proxy.
