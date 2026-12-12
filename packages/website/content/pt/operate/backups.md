---
title: Backup e restauração
description: Como funciona a tarefa automática de backup, como fazer uma cópia consistente manualmente e como restaurá-la.
---

## Backups

O SQLite roda em modo WAL. Não copie apenas um `sousvide.db` em uso: dados confirmados recentemente
ainda podem estar em `sousvide.db-wal`. Use o mecanismo de backup do SQLite ou pare todos os processos
que escrevem no banco de dados antes de copiar o diretório de dados. Não rode a CLI de administração
durante uma cópia offline.

A tarefa de backup roda pela primeira vez um minuto depois que o servidor inicia, se não existir
nenhum backup ou se o backup mais recente tiver 24 horas (pelo menos um minuto após a inicialização).
Depois, ela roda mais ou menos a cada 24 horas, com variação aleatória de ±10%. Ela faz cópias
consistentes do banco de dados com `VACUUM INTO`, verifica a integridade delas e mantém as sete cópias
diárias mais recentes mais quatro cópias de domingo (esses conjuntos podem se sobrepor). Elas são
gravadas em `SOUSVIDE_BACKUP_DIR`, por padrão `backups` ao lado do banco de dados. Confira os logs em
busca de falhas de backup e mantenha cópias em outro disco ou host; um backup dentro do mesmo volume
não protege contra a perda desse volume. Essas cópias do banco de dados não incluem a chave de
assinatura nem a configuração. Faça backup tanto do banco de dados quanto do diretório de dados
completo, que contém `SOUSVIDE_DATA_DIR/auth-secret` quando a chave é gerada ali.

Para uma instância a partir do código-fonte em funcionamento, instale o comando `sqlite3` no host e
use `.backup`. Rode a partir de `packages/app` com `db` definido como o
seu `SOUSVIDE_DATABASE_PATH` (`.data/sousvide.db` no [guia do código-fonte](../install/source.md)),
e substitua o caminho do backup se quiser outro. Com `mode=rw`, o `sqlite3` para com um erro quando
esse arquivo não existe, em vez de criar um banco de dados vazio:

```sh
db=.data/sousvide.db
mkdir -p /srv/backups/sousvide
sqlite3 "file:$db?mode=rw" ".backup '/srv/backups/sousvide/sousvide.db'"
sqlite3 'file:/srv/backups/sousvide/sousvide.db?mode=rw' 'PRAGMA integrity_check; SELECT count(*) FROM users;'
```

A verificação deve imprimir `ok` e depois o número de contas. Um erro como
`no such table: users` significa que a cópia está vazia ou veio do arquivo errado: confira `db` e
faça o backup de novo. Copie também `SOUSVIDE_DATA_DIR/auth-secret`, se
tiver sido gerado, e guarde com segurança o seu arquivo de ambiente, os `SOUSVIDE_AUTH_SECRETS`
configurados, a configuração do Compose e quaisquer arquivos de TLS. A imagem Docker não inclui a CLI
`sqlite3`. Uma cópia offline do contêiner não precisa de ferramentas extras:

```sh
backup_dir="./sousvide-backup-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$backup_dir"
docker compose stop sousvide
docker cp "$(docker compose ps --all --quiet sousvide):/data" "$backup_dir/data"
docker compose start sousvide
```

Para um contêiner chamado `sousvide` sem Compose, use `docker stop sousvide`,
`docker cp sousvide:/data "$backup_dir/data"` e `docker start sousvide`. Guarde o diretório copiado
inteiro, incluindo quaisquer arquivos WAL e SHM. Se o seu `SOUSVIDE_DATA_DIR` ou `SOUSVIDE_BACKUP_DIR`
ficar fora de `/data`, faça o backup dele separadamente.

## Restauração

1. Pare o servidor e todos os processos da CLI. Salve uma cópia dos dados atuais antes de substituir
   qualquer coisa.
2. Use a versão da aplicação que criou o backup. Para um `.backup` do SQLite ou uma cópia automática
   do banco de dados, substitua `SOUSVIDE_DATABASE_PATH` e remova os arquivos `-wal` e `-shm` antigos
   do destino antes de iniciar. Esses arquivos obsoletos pertencem ao banco de dados substituído. Para
   uma cópia offline do diretório, substitua o diretório inteiro, mantendo juntos o banco de dados e os
   arquivos WAL e SHM correspondentes.
3. Restaure o `auth-secret` gerado ou os `SOUSVIDE_AUTH_SECRETS` configurados e as configurações de
   ambiente. Coloque os arquivos de volta nos caminhos configurados. Garanta que o usuário do serviço
   consiga ler e escrever no diretório de dados; o Docker roda como o usuário `sousvide`, sem
   privilégios de root, então preserve o dono e as permissões privadas da chave.
4. Inicie o serviço. Confira `/healthz`, `/readyz`, os logs, o login, as inscrições e o histórico.

Para um contêiner Docker parado, `docker cp` consegue copiar os arquivos restaurados para `/data`; ele
não apaga arquivos antigos no destino, então limpe ou mova o conteúdo antigo primeiro, depois de
salvá-lo. Não misture um banco de dados de backup com arquivos WAL da instalação anterior. Teste a
restauração periodicamente em uma instância isolada para ter certeza de que os backups funcionam.
