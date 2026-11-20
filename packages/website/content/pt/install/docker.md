---
title: Docker e Compose
description: Rode o sousvide com docker run ou Compose, mantenha os dados em um volume e crie a primeira conta de administrador.
---

A imagem é `ghcr.io/crutchcrew/sousvide:<version>`, para `linux/amd64` e `linux/arm64`. Escolha uma
versão na [página de Releases do GitHub](https://github.com/crutchcrew/sousvide/releases) e use a tag
dela sem o `v` inicial. As tags da imagem:

| Tag               | Aponta para                                                              |
| ----------------- | ------------------------------------------------------------------------ |
| `0.1.0`           | Essa versão. Fixe esta.                                                  |
| `0.1`             | A versão de correção mais recente da 0.1                                 |
| `latest`          | A versão estável mais recente                                            |
| `0.1.1-nightly.3` | Uma pré-versão nightly, gerada a partir de um merge em `main`            |
| `nightly`         | A pré-versão nightly mais recente: trabalho não lançado que pode quebrar |
| `sha-<commit>`    | O nightly de um commit, pelos sete primeiros caracteres dele             |

Fixe uma versão explícita para que uma reinicialização não selecione silenciosamente uma versão nova.

A imagem escuta na porta **7676**, roda como usuário sem privilégios de root e guarda o banco de
dados SQLite em `/data/sousvide.db`. Um volume nomeado montado em `/data` preserva o banco de dados, a
chave de assinatura gerada, o cache de imagens e os [backups](../operate/backups.md) quando o
contêiner é substituído. O Docker inicializa um volume nomeado novo com o dono do diretório definido
na imagem. Se você usar um diretório do host no lugar, primeiro dê permissão de escrita a ele para o
usuário da imagem.

## Usando docker run

1. Instale o Docker e escolha a versão da imagem nas Releases do GitHub:

   ```sh
   export SOUSVIDE_VERSION="<version>"
   docker pull "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
   ```

2. Inicie o contêiner com armazenamento persistente e acesso apenas local:

   ```sh
   docker run -d \
     --name sousvide \
     --restart unless-stopped \
     -p 127.0.0.1:7676:7676 \
     -v sousvide:/data \
     -e SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676 \
     -e SOUSVIDE_ACCESS=private \
     -e SOUSVIDE_REGISTRATION=invite \
     "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
   ```

3. Verifique a inicialização:

   ```sh
   docker logs sousvide
   docker inspect --format '{{.State.Health.Status}}' sousvide
   curl --fail http://localhost:7676/healthz
   ```

   A primeira inicialização cria o banco de dados e aplica as migrações. A imagem verifica
   `/healthz` a cada 30 segundos, com um período de carência de 10 segundos na inicialização, um
   timeout de 5 segundos e três novas tentativas. Espere por `healthy`; confira os logs se a
   inicialização falhar. Mantenha o healthcheck embutido da imagem.

4. Siga [Crie a primeira conta de administrador](#crie-a-primeira-conta-de-administrador) abaixo.

## Usando o Compose

1. Instale o Docker Engine e o plugin Docker Compose. Baixe o `compose.yaml` da versão escolhida para
   um diretório novo da instalação:

   ```sh
   mkdir sousvide && cd sousvide
   curl -fsSLO "https://raw.githubusercontent.com/crutchcrew/sousvide/v<version>/compose.yaml"
   ```

2. Crie um arquivo `.env` ao lado do `compose.yaml`:

   ```dotenv
   SOUSVIDE_VERSION=<version>
   SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
   SOUSVIDE_ACCESS=private
   SOUSVIDE_REGISTRATION=invite
   ```

   O Compose usa este arquivo para preencher as configurações do serviço. `private` exige login;
   `public` permite navegação e reprodução anônimas. O cadastro pode ser `invite`, `open` ou
   `closed`. A primeira conta consegue se cadastrar em qualquer modo e vira a de administrador.

3. Baixe a imagem e inicie:

   ```sh
   docker compose config
   docker compose pull
   docker compose up -d --wait
   docker compose ps
   docker compose logs sousvide
   curl --fail http://localhost:7676/healthz
   ```

   O serviço herda o healthcheck da imagem e usa um volume nomeado para `/data`.
   `docker compose down` preserva esse volume. `docker compose down --volumes` o apaga e remove suas
   contas, biblioteca, chave de assinatura e backups; use só para descartar a instância.

4. Siga a configuração de conta abaixo.

## Crie a primeira conta de administrador

Abra `http://localhost:7676` e cadastre sua conta. Nenhum convite é necessário em uma instância
vazia. A primeira conta vira a de administrador. Faça isso enquanto o serviço estiver acessível só
para você.

Em um host remoto, mantenha o vínculo ao loopback e conecte-se por um túnel SSH a partir do seu
computador:

```sh
ssh -N -L 7676:127.0.0.1:7676 user@your-server
```

Depois abra `http://localhost:7676` no seu computador e cadastre-se por lá.

Após o cadastro, defina `SOUSVIDE_PUBLIC_ORIGIN` com a URL exata que os seus navegadores vão usar,
incluindo esquema e porta. Os envios de formulário são verificados contra ela; atrás de um proxy
reverso, essa configuração é obrigatória. Para acesso pela rede local com Compose, defina
`SOUSVIDE_BIND_IP` com o IP do servidor na rede local e recrie o serviço com `docker compose up -d`.
Com `docker run`, pare e remova o contêiner e depois repita o comando de execução com o vínculo à
rede local e a origem, mantendo o mesmo volume nomeado.

Use HTTPS antes de enviar credenciais pela internet. Se você adicionar um proxy reverso, configure
`SOUSVIDE_TRUST_PROXY` apenas com os IPs ou CIDRs que se conectam a partir dele e repasse `Host`,
`X-Forwarded-Proto` e `X-Forwarded-For`. O [guia de proxy reverso e HTTPS](reverse-proxy.md)
traz os detalhes da implantação.
