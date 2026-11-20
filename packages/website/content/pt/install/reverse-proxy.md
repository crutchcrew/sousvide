---
title: Proxies reversos e HTTPS
sidebarLabel: Proxy reverso
description: Defina a URL pública, termine o TLS e encaminhe os cabeçalhos certos com Caddy, nginx, Traefik ou a opção de TLS embutido.
---

Instale o sousvide com [Docker ou Compose](docker.md) ou [a partir do código-fonte](source.md) e crie a
primeira conta de administrador enquanto o serviço estiver acessível só para você. Escolha um dos exemplos de proxy
abaixo ou use o [TLS embutido](#tls-embutido). Substitua `sousvide.example.com` pelo seu domínio, aponte
os registros DNS dele para o servidor e libere a entrada nas portas TCP 80 e 443.

## Configurações da aplicação

Defina `SOUSVIDE_PUBLIC_ORIGIN` com a origem exata vista pelo navegador, incluindo o esquema e uma eventual porta
não padrão, sem caminho e sem barra no final:

```dotenv
SOUSVIDE_PUBLIC_ORIGIN=https://sousvide.example.com
```

Isso é obrigatório atrás de um proxy reverso. Os envios de formulário e as escritas pela API são verificados em relação a essa origem;
sem ela, o cadastro e o login falham com 403, "Cross-origin request rejected". Só encaminhar os
cabeçalhos não substitui essa configuração. Reinicie ou recrie o sousvide depois de alterar o
ambiente dele.

Defina `SOUSVIDE_TRUST_PROXY` apenas com os IPs ou CIDRs de onde o proxy se conecta, separados por vírgula. Para um proxy
que se conecta diretamente a uma instalação a partir do código-fonte pelo loopback IPv4, use `SOUSVIDE_TRUST_PROXY=127.0.0.1`.
Para um proxy no host que acessa a porta publicada do Docker, a aplicação pode ver o gateway da bridge do Docker
no lugar dele. Inspecione a rede do contêiner e use esse endereço de conexão.

Com Compose, a partir do diretório da instalação:

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' "$(docker compose ps -q sousvide)"
```

Com `docker run`:

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' sousvide
```

O exemplo do Traefik abaixo dá ao proxy um endereço fixo e confia só nesse endereço. Nunca use
`0.0.0.0/0` nem `::/0`. O sousvide só confia em `X-Forwarded-For` vindo de um par listado, lê a cadeia
da direita para a esquerda e pula os saltos confiáveis. Deixar `SOUSVIDE_TRUST_PROXY` vazio atrás de um proxy faz todos os usuários
compartilharem um único limite de taxa por IP, e assim um visitante consegue bloquear o login de todo mundo.

O proxy precisa preservar o `Host` e enviar `X-Forwarded-Proto` e `X-Forwarded-For`. Cada proxy deve
acrescentar o endereço do par imediatamente anterior ou substituir por esse endereço uma cadeia recebida que não seja confiável.
Se houver outro proxy ou uma CDN na frente, configure também os endereços confiáveis em cada salto.
Os exemplos pressupõem que o proxy recebe as conexões dos navegadores diretamente.

Deixe `SOUSVIDE_TLS_CERT_PATH`, `SOUSVIDE_TLS_KEY_PATH` e `SOUSVIDE_HTTP_REDIRECT_PORT` sem definir quando o proxy termina o TLS.
O sousvide roda em modo HTTPS quando ele mesmo serve TLS ou quando `SOUSVIDE_PUBLIC_ORIGIN` começa com `https:`, então um
proxy que termina o TLS e fala HTTP simples com o sousvide também ganha esse modo. No modo HTTPS, os cookies de
login são `Secure` e se chamam `__Host-at` e `__Host-rt`, o HSTS é enviado, a menos que `SOUSVIDE_HSTS=off`, e
`upgrade-insecure-requests` é adicionado às respostas que trazem uma Content Security Policy. Caso contrário,
os cookies se chamam `at` e `rt`, sem essas proteções.
Se o seu proxy já adiciona HSTS, defina `SOUSVIDE_HSTS=off` no sousvide para evitar cabeçalhos duplicados.
Mantenha a porta 7676 privada: publique-a no loopback para um proxy no host, ou use uma rede Docker compartilhada
sem publicá-la para um proxy em contêiner.

## Uploads e streams de vídeo

Permita corpos de requisição de **256 MB** (268.435.456 bytes, ou 256 MiB) em `/api/imports/` para importações do Google
Takeout. Permita 3 MiB em `/api/account/avatar` para o arquivo de avatar de 2 MiB mais o enquadramento.
Mantenha limites menores no restante. Esses são tetos do proxy; o sousvide continua aplicando os próprios limites,
incluindo 200 MiB para uploads de histórico, exportação de arquivo e Takeout, e limites menores para os outros formatos
de importação.

As respostas de vídeo via `/player/proxy` podem ficar abertas por minutos. Use um timeout longo de leitura do upstream,
como 300 segundos entre leituras, e faça streaming das respostas sem colocar o vídeo inteiro
em buffer. Evite um timeout curto para a duração total da resposta; transmissões ao vivo podem durar muito mais.

Não defina a mesma diretiva duas vezes ao incluir um snippet compartilhado. Confira o que o snippet
já contém antes de adicionar cabeçalhos, limites de corpo ou timeouts. No nginx, repetir uma diretiva
como `proxy_read_timeout` no mesmo escopo de configuração pode impedir a inicialização. O limite de corpo de um location
pode sobrescrever de propósito um limite herdado do server, como no exemplo abaixo.

## Compressão das respostas

O sousvide comprime com gzip as próprias respostas HTML, JSON e de texto quando o navegador aceita gzip, e não mexe em
vídeo, imagens e respostas que já vêm codificadas. Atrás de um proxy, deixe só um dos lados comprimir. Se o seu
proxy comprime as respostas, remova o cabeçalho `Accept-Encoding` do navegador da requisição que ele
encaminha ao sousvide. O sousvide então envia os corpos sem compressão e o proxy os comprime uma única vez, com
brotli ou zstd, quando oferece esses formatos. Esquecer isso não quebra as páginas, já que os proxies pulam
as respostas que já trazem `Content-Encoding`, mas aí o trabalho roda dentro do event loop único
do sousvide e os codecs melhores do proxy ficam sem uso.

Restrinja a compressão do proxy a tipos de texto e JSON, para que o vídeo de `/player/proxy` e as miniaturas de `/_image`
passem intactos.

- nginx: adicione `proxy_set_header Accept-Encoding "";` junto às outras linhas `proxy_set_header` no
  server HTTPS e habilite `gzip on;`, `gzip_vary on;` e uma lista `gzip_types` com tipos de texto e JSON.
  O `gzip_types` padrão já exclui vídeo e imagens.
- Caddy: adicione `header_up -Accept-Encoding` dentro de `reverse_proxy` e uma diretiva `encode zstd gzip`
  no bloco do site. Por padrão, `encode` só comprime tipos semelhantes a texto.
- Traefik: associe um middleware `compress` com `includedcontenttypes` listando `text/html`,
  `text/css`, `application/javascript` e `application/json`, e um middleware `headers` com
  `customrequestheaders.Accept-Encoding=` (um valor vazio remove o cabeçalho).

Se o proxy não comprime, não mude nada: o sousvide comprime e o proxy repassa o corpo
em gzip.

## Caddy

Este exemplo do Caddy 2 roda no host e acessa o sousvide em `127.0.0.1:7676`. O Caddy obtém e
renova os certificados e redireciona HTTP para HTTPS automaticamente. Salve isto como `/etc/caddy/Caddyfile`:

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

O Caddy preserva o `Host` e fornece os cabeçalhos de encaminhamento por padrão; diretivas `header_up` extras
são desnecessárias aqui. O snippet compartilhado é importado uma vez por handler exclusivo. Veja no Caddy os
[padrões e timeouts de proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) e os
[limites de corpo de requisição](https://caddyserver.com/docs/caddyfile/directives/request_body).

Valide e recarregue:

```sh
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

## nginx

Este site roda no host e termina o TLS no nginx. Obtenha um certificado primeiro, por exemplo
com o desafio DNS do Certbot. Para HTTP-01, habilite inicialmente só o server da porta 80 abaixo e use
`certbot certonly --webroot -w /var/www/certbot -d sousvide.example.com`; crie o webroot antes.
Habilite o server HTTPS depois que os arquivos do certificado existirem. Salve o site no diretório de sites
incluído pelo nginx, dentro do contexto `http`:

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

O [timeout de leitura do nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_read_timeout)
vale entre uma leitura e outra, em vez de limitar o stream a cinco minutos. Neste exemplo, quem fornece o HSTS é o
sousvide. Configure o deploy hook de renovação do Certbot para recarregar o nginx depois da renovação, depois valide
e recarregue o site:

```sh
sudo nginx -t
sudo systemctl reload nginx
```

## Traefik com labels do Compose

Este arquivo Compose independente substitui o arquivo Compose que contém só a aplicação; ele não se sobrepõe a ele.
Crie a primeira conta de administrador seguindo o [guia do Docker](docker.md#crie-a-primeira-conta-de-administrador)
e depois pare essa implantação sem apagar o volume de dados dela. Use abaixo o nome do volume existente
(`sousvide` no exemplo com `docker run`; normalmente `<project>_sousvide` com Compose). Liste os volumes
com `docker volume ls`. Crie um `.env` ao lado do novo arquivo:

```dotenv
SOUSVIDE_VERSION=<version>
SOUSVIDE_DATA_VOLUME=sousvide
ACME_EMAIL=you@example.com
```

Salve isto como `compose.yaml`. Altere todas as ocorrências de `sousvide.example.com`. O exemplo usa o
Traefik v3.6 e uma sub-rede dedicada; escolha outra sub-rede se ela se sobrepuser às suas redes existentes.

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

O Traefik encaminha o host e define os cabeçalhos de encaminhamento por padrão. Os routers de upload, mais
específicos, têm prioridade sobre o router que só olha o host. Associe o
[middleware de buffering](https://doc.traefik.io/traefik/reference/routing-configuration/http/middlewares/buffering/)
só aos uploads: ele também coloca as respostas em buffer, o que impediria o streaming de vídeo no router
geral. As demais rotas mantêm os limites de corpo menores do próprio sousvide. Reserve espaço em disco no Traefik para
uploads simultâneos em buffer. Os
[timeouts de entrypoint](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/)
dele dão cinco minutos para ler um upload e nenhum prazo total para escrever a resposta, então vídeos longos continuam
em streaming. Aumente `readtimeout` para conexões de upload mais lentas.

```sh
docker compose config
docker compose up -d
docker compose logs traefik sousvide
```

## TLS embutido

O sousvide pode servir HTTPS diretamente. Defina `SOUSVIDE_TLS_CERT_PATH` e `SOUSVIDE_TLS_KEY_PATH` com arquivos PEM legíveis
pelo usuário com que ele roda. Este exemplo usa certificados existentes e expõe um listener HTTP separado
para redirecionamento. Defina `SOUSVIDE_VERSION` com a release escolhida e pare e remova o contêiner em execução,
preservando o volume de dados dele. O exemplo monta o volume `sousvide` do
[guia do `docker run`](docker.md#usando-docker-run); depois de uma instalação com Compose, o volume normalmente é
`<project>_sousvide` (liste-os com `docker volume ls`), então coloque esse nome nas duas opções
`-v sousvide:/data`. Com um volume errado, ou um cuja instância nunca teve o primeiro admin, a próxima
pessoa a se cadastrar viraria admin, então o comando primeiro confere, somente leitura, se o banco de
dados do volume tem uma conta de admin e para se não tiver.
Confira se a sua conta existente consegue entrar logo depois que a instância iniciar.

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

O listener HTTP envia um redirecionamento 308 para `SOUSVIDE_PUBLIC_ORIGIN`, que precisa usar `https:`. O healthcheck
da imagem lida com o TLS. Deixe `SOUSVIDE_TRUST_PROXY` vazio quando os clientes se conectam diretamente.

O usuário da imagem normalmente é UID 100, GID 101; confira na sua release com
`docker run --rm --entrypoint id "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"`. Copie os certificados
renovados para um diretório dedicado legível por esse usuário, em vez de montar os
symlinks do Certbot sem os arquivos para os quais eles apontam:

```sh
sudo install -d -o 100 -g 101 -m 0750 /etc/sousvide-certs
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/fullchain.pem /etc/sousvide-certs/fullchain.pem
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/privkey.pem /etc/sousvide-certs/privkey.pem
docker restart sousvide
```

Rode esses comandos no deploy hook do Certbot depois da renovação. Não há recarga a quente de certificados;
é preciso reiniciar. Arquivos de certificado ausentes ou ilegíveis impedem a inicialização. Em uma instalação a partir do código-fonte,
use como dono o usuário do serviço e reinicie o serviço systemd dele.

## Rodando na internet

- Cadastre o primeiro admin antes de expor a instância, mesmo com o cadastro fechado.
- Mantenha `SOUSVIDE_ACCESS=private`, a menos que você pretenda permitir uso anônimo. A reprodução pública usa
  o IP e a largura de banda do seu servidor; requisições e streams anônimos continuam tendo orçamentos na aplicação.
- Prefira `SOUSVIDE_REGISTRATION=invite`. Crie convites com a
  [CLI de administração](../reference/admin-cli.md): `docker compose exec sousvide sousvide-admin create-invite`
  com Compose, `docker exec sousvide sousvide-admin create-invite` depois de `docker run`, ou
  `bun run admin -- create-invite` a partir de `packages/app` em uma instalação a partir do código-fonte.
- Defina o `SOUSVIDE_PUBLIC_ORIGIN` HTTPS exato e confie apenas nos proxies que se conectam.
- Defina `SOUSVIDE_METRICS_TOKEN` com pelo menos 32 caracteres se precisar de métricas, ou bloqueie `/metrics` no
  proxy. Em produção, `/metrics` retorna 404 sem token.
- Mantenha o volume de dados e os backups privados. O `auth-secret` em `SOUSVIDE_DATA_DIR` pode ser usado para forjar
  sessões; os backups do banco de dados não o incluem. Rode a imagem com o usuário padrão dela, que não é root.

Para fazer a rotação das chaves de assinatura, coloque a nova chave em primeiro lugar em `SOUSVIDE_AUTH_SECRETS`, separada por vírgula (cada chave precisa ter
pelo menos 32 caracteres), reinicie e mantenha a chave antiga por pelo menos 6 horas para não interromper
a reprodução (10 minutos bastam só para as sessões de login), ou por 72 horas se convites não usados precisarem
continuar válidos (veja [acesso](../configure/access.md#convites-e-a-cli-de-admin)), antes de removê-la e
reiniciar de novo.

Veja o [SECURITY.md](https://github.com/crutchcrew/sousvide/blob/main/SECURITY.md) para saber como relatar vulnerabilidades.

## Verifique a implantação

Os exemplos precisam ser validados no seu host, com os certificados, a rede e a versão do proxy dele. Rode
a verificação de configuração correspondente acima e, em seguida:

```sh
curl --fail -I https://sousvide.example.com/healthz
curl -I http://sousvide.example.com/healthz
```

O esperado é que o HTTPS retorne 200 com `Strict-Transport-Security` e que o HTTP redirecione para HTTPS. Faça login
uma vez para verificar os envios de formulário; um 403 de cross-origin normalmente significa que `SOUSVIDE_PUBLIC_ORIGIN` é diferente da origem
do navegador. Importe um arquivo do Takeout e reproduza um vídeo por mais de cinco minutos. Um 413 gerado pelo proxy
aponta para o limite de corpo dele; uma rejeição da aplicação pode refletir o limite de importação menor do sousvide.
Se a reprodução parar em um intervalo fixo, confira os timeouts de resposta e de leitura do upstream de cada proxy.
