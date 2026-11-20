---
title: CLI de administração
description: Os comandos que criam convites, promovem usuários e redefinem senhas, a partir do código-fonte e da imagem Docker.
---

A CLI de administração gerencia uma instância pela linha de comando. Ela tem três comandos. Ela atua
diretamente sobre o banco de dados em `SOUSVIDE_DATABASE_PATH`; não chama o servidor web.

## Rodando a CLI

A imagem Docker inclui o `sousvide-admin`. Para o serviço Compose do repositório:

```sh
docker compose exec sousvide sousvide-admin <command>
```

Para um contêiner chamado `sousvide` iniciado com `docker run`:

```sh
docker exec sousvide sousvide-admin <command>
```

A partir do código-fonte, rode-a em `packages/app` com o mesmo ambiente e o mesmo caminho de banco de
dados do servidor:

```sh
bun run admin -- <command>
```

Os comandos no contêiner herdam o ambiente e o volume persistente do contêiner. Rode a CLI como o
usuário do serviço para que os arquivos gerados mantenham o dono correto. Um `SOUSVIDE_DATABASE_PATH`
errado pode criar um banco de dados separado e vazio. Execuções a partir do código-fonte também
precisam usar os mesmos `SOUSVIDE_DATA_DIR` e `SOUSVIDE_AUTH_SECRETS` do servidor para redefinir
senhas.

Sem um comando, ou com um comando desconhecido, a CLI imprime as instruções de uso e sai com status 1.
Ela também sai com status 1 quando um usuário não existe ou quando nenhum nome de usuário é
informado.

## create-invite

```sh
sousvide-admin create-invite
sousvide-admin create-invite --link
```

Imprime um código de convite de seis letras, de uso único, válido por 72 horas. O código é mostrado
uma vez; só um hash com chave é armazenado. No máximo 20 convites podem estar ativos ao mesmo tempo; o
comando falha quando há essa quantidade sem uso e sem expirar. Entregue o código em particular para a
pessoa que vai se cadastrar, que o digita na página de cadastro. `--link` imprime, em vez disso, o
link de cadastro com o código (por exemplo `https://sousvide.example/signup?invitation=ABCDEF`); ele
precisa de `SOUSVIDE_PUBLIC_ORIGIN`. Crie um código novo se um expirar ou for usado. Os convites
importam quando `SOUSVIDE_REGISTRATION` é `invite`, o padrão.

O comando precisa do segredo de autenticação da instância, `SOUSVIDE_AUTH_SECRETS` ou o arquivo
`auth-secret` em `SOUSVIDE_DATA_DIR`, porque o hash usa esse segredo como chave. Sem ele, o comando sai
com status 1 em vez de criar um segredo que o servidor não conheceria. Veja
[acesso e contas](../configure/access.md#convites-e-a-cli-de-admin).

## promote

```sh
sousvide-admin promote <username>
```

Torna administrador um usuário existente. Um servidor em execução percebe a mudança em até cinco
minutos.

## reset-password

```sh
sousvide-admin reset-password <username>
```

Define uma senha temporária aleatória, a imprime e revoga todas as sessões e todos os tokens de API
(apps conectados) desse usuário. Envie a senha em particular e peça ao usuário que a altere depois de
fazer login. Um servidor em execução ainda aceita, por até dez minutos, um token de acesso que já
emitiu, então um navegador logado é desconectado quando esse token expira; ele também conclui um login
de TV que o usuário aprovou nos últimos dez minutos e aceita um token de API ou uma senha em cache por
até cinco. Reinicie o servidor para encerrá-los na hora. Não existe etapa de recuperação por e-mail.

## Nomes de usuário

Os nomes de usuário passados para `promote` e `reset-password` têm os espaços das pontas removidos e
são convertidos para minúsculas.

## Relacionados

- [Acesso e contas](../configure/access.md): modos de cadastro e o primeiro administrador.
- [Variáveis de ambiente](environment-variables.md): `SOUSVIDE_DATABASE_PATH`, `SOUSVIDE_DATA_DIR` e
  `SOUSVIDE_AUTH_SECRETS`.
