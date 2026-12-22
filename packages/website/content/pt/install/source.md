---
title: A partir do código-fonte
description: Faça o build do sousvide com Bun, inicie-o em produção e rode-o como serviço systemd no Linux.
---

Use o **Bun 1.4.5**, a versão fixada no [`package.json`](https://github.com/crutchcrew/sousvide/blob/main/package.json). Instale o Git e o
Bun antes de começar. Reserve pelo menos 2 GB de RAM para o build, como estimativa para planejamento.
Rode os comandos da aplicação como um usuário comum.

## Clone e faça o build

```sh
git clone https://github.com/crutchcrew/sousvide.git
cd sousvide
git checkout "v<version>"
bun --version
bun install --frozen-lockfile
bun run build:app
```

Escolha uma versão na [página de Releases do GitHub](https://github.com/crutchcrew/sousvide/releases)
e substitua `<version>` pela versão da tag, sem o `v` inicial. Instale a partir da raiz do
repositório: um único lockfile cobre todos os pacotes do workspace. O comando de build da raiz gera a
aplicação web em `packages/app`.

## Configure e rode

Entre no diretório da aplicação e crie o arquivo de ambiente dela:

```sh
cd packages/app
cp .env.example .env
mkdir -p .data
chmod 700 .data
chmod 600 .env
```

Edite o `.env` com estas configurações iniciais, mantendo quaisquer outras de que você precise:

```dotenv
NODE_ENV=production
SOUSVIDE_HOST=127.0.0.1
SOUSVIDE_PORT=7676
SOUSVIDE_DATABASE_PATH=.data/sousvide.db
SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
SOUSVIDE_ACCESS=private
SOUSVIDE_REGISTRATION=invite
```

O Bun carrega o `.env` a partir do diretório de trabalho. Caminhos relativos do banco de dados e das
migrações são resolvidos a partir desse diretório. Deixe `SOUSVIDE_MIGRATIONS_PATH=src/db/migrations`
para esta estrutura. O diretório de dados, por padrão, é o diretório do banco de dados, então `.data`
guarda o banco de dados e a chave de assinatura gerada; os backups do banco de dados vão para
`.data/backups` por padrão. A tarefa de backup roda pela primeira vez um minuto depois que o servidor
inicia, se não existir nenhum backup ou se o backup mais recente tiver 24 horas, e depois mais ou
menos a cada 24 horas, com variação aleatória de ±10%, enquanto o servidor estiver rodando. Esses
backups do banco de dados não incluem a chave de assinatura; guarde os backups do banco de dados e
faça também uma cópia completa de `.data`, que inclui a chave.

O servidor mantém privados o banco de dados e os backups, seja qual for a umask do processo: cria
com modo `0700` um diretório de dados ou de backups que esteja faltando, e com modo `0600` o banco
de dados, seus arquivos `-wal` e `-shm` e cada backup. Ele não muda o modo de um diretório ou
arquivo que já existe, então entregue os caminhos que você mesmo gerencia, como um
`SOUSVIDE_BACKUP_DIR` em outro disco, ao usuário do serviço com modo `0700`. Se outros usuários
puderem ler um diretório de backups existente, o servidor avisa uma vez no log. Um banco de dados
que você restaura à mão mantém o modo do arquivo copiado e o passa para seus novos arquivos `-wal` e
`-shm`, então mantenha os arquivos restaurados em `0600`.

```sh
bun run start
```

A inicialização cria o banco de dados e roda as migrações. Em outro terminal, verifique
`curl --fail http://localhost:7676/healthz`, depois abra `http://localhost:7676` e cadastre-se.
A primeira conta vira a de administrador sem convite, mesmo que o cadastro esteja fechado. Em um host
remoto, use o [exemplo de túnel SSH](docker.md#crie-a-primeira-conta-de-administrador) para se cadastrar antes
de expor o serviço.

Após o cadastro, defina `SOUSVIDE_PUBLIC_ORIGIN` com a URL que o navegador usa e reinicie. Mantenha o
vínculo ao loopback quando um proxy reverso rodar no mesmo host. O
[guia de proxy reverso](reverse-proxy.md) cobre HTTPS e cabeçalhos repassados. Para administração,
rode `bun run admin -- promote <username>` a partir de `packages/app`, usando o mesmo `.env` e o
mesmo banco de dados.

## Serviço systemd no Linux

Este exemplo usa um usuário dedicado `sousvide`, um checkout já compilado em `/opt/sousvide`, o Bun
em `/usr/local/bin/bun` e os dados em `/var/lib/sousvide`. Confira `command -v bun` e ajuste o
`ExecStart` para um caminho absoluto de executável que o usuário do serviço consiga ler. Uma
instalação do Bun dentro do seu próprio diretório home pode não ser acessível a esse usuário.

Faça o build do checkout como acima antes de ativar o serviço. Mantenha o checkout e as dependências
legíveis pelo usuário do serviço. Crie o usuário e o diretório de dados:

```sh
sudo useradd --system --home-dir /var/lib/sousvide --shell /usr/sbin/nologin sousvide
sudo install -d -o sousvide -g sousvide -m 0700 /var/lib/sousvide
```

Crie `/etc/sousvide.env`, pertencente ao root, com modo `0600`:

```dotenv
NODE_ENV=production
SOUSVIDE_HOST=127.0.0.1
SOUSVIDE_PORT=7676
SOUSVIDE_DATABASE_PATH=/var/lib/sousvide/sousvide.db
SOUSVIDE_MIGRATIONS_PATH=/opt/sousvide/packages/app/src/db/migrations
SOUSVIDE_DATA_DIR=/var/lib/sousvide
SOUSVIDE_BACKUP_DIR=/var/lib/sousvide/backups
SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
SOUSVIDE_ACCESS=private
SOUSVIDE_REGISTRATION=invite
```

Crie `/etc/systemd/system/sousvide.service`:

```ini
[Unit]
Description=sousvide
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
User=sousvide
Group=sousvide
WorkingDirectory=/opt/sousvide/packages/app
EnvironmentFile=/etc/sousvide.env
ExecStart=/usr/local/bin/bun run start
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Inicie o serviço e confira os logs:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now sousvide
sudo systemctl status sousvide
sudo journalctl -u sousvide -n 100 --no-pager
curl --fail http://localhost:7676/healthz
```

Cadastre o primeiro administrador enquanto o acesso é local, como descrito acima. Se você já se
cadastrou usando a configuração manual, pare esse processo e mova o conteúdo do diretório `.data`
dele (o banco de dados com os arquivos `-wal` e `-shm` e a chave de assinatura `auth-secret`)
diretamente para `/var/lib/sousvide`, e não o diretório `.data` em si, antes de iniciar pelo systemd.
Mude o dono para `sousvide`.
Não rode dois servidores sobre o mesmo banco de dados. Defina o `SOUSVIDE_PUBLIC_ORIGIN` final em
`/etc/sousvide.env` ao configurar o acesso externo e depois rode `sudo systemctl restart sousvide`.
