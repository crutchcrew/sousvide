---
title: Acesso e contas
description: Escolha quem pode navegar e quem pode se cadastrar, crie convites e gerencie admins pela linha de comando.
---

Acesso e cadastro são configurações separadas. Reinicie o serviço depois de alterar qualquer uma delas. Veja
[variáveis de ambiente](../reference/environment-variables.md) para saber como passar variáveis de ambiente.

## Modos de acesso

| `SOUSVIDE_ACCESS`  | Comportamento                                                                                                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private` (padrão) | Navegar e assistir exigem login. Login, cadastro, health checks e arquivos estáticos continuam acessíveis; URLs assinadas de AirPlay levam suas próprias credenciais. |
| `public`           | Visitantes podem navegar e assistir sem conta. Dados pessoais e alterações na conta continuam exigindo login.                                                         |

O modo privado redireciona visitantes anônimos de páginas para o login e retorna 401 para APIs protegidas
e para requisições do player e de imagens. No modo público, os botões de curtir e de se inscrever, para quem está sem login, levam ao login.
A reprodução anônima exige tickets assinados de curta duração emitidos por uma página de vídeo, então um visitante
sem login só consegue assistir aos vídeos que abriu na instância.

O modo público retransmite o vídeo dos visitantes anônimos pelo seu servidor. Planeje a largura de banda e os
[limites de taxa](../operate/limits.md). Uma playlist privada continua privada em qualquer
modo; playlists públicas e não listadas só permitem espectadores anônimos no modo público.

## Acesso à documentação

A documentação da instância em `/docs` tem um interruptor próprio, `SOUSVIDE_PUBLIC_DOCS`, independente do modo de acesso.
Por padrão, só admins podem lê-la, mesmo em uma instância `public`: visitantes sem login são enviados ao
login, e usuários logados que não são admins recebem um 404. Com `SOUSVIDE_PUBLIC_DOCS=true`, todo mundo pode ler
`/docs`, `/llms.txt` e `/llms-full.txt`, inclusive quem está sem login, e nada mais é liberado. Veja
[endpoints](../reference/endpoints.md#docs).

## Cadastro e o primeiro admin

| `SOUSVIDE_REGISTRATION` | Comportamento depois da primeira conta                              |
| ----------------------- | ------------------------------------------------------------------- |
| `open`                  | Qualquer pessoa pode se cadastrar.                                  |
| `invite` (padrão)       | O cadastro exige um código de convite não usado e não expirado.     |
| `closed`                | Novos cadastros ficam desativados, inclusive cadastros com convite. |

Em uma instância vazia, a primeira conta pode se cadastrar **sem convite em qualquer modo de
cadastro**, inclusive `closed`, e se torna a admin. Deixe o servidor acessível só para você até
ter aberto `/signup` e criado essa conta. Depois, exponha-o seguindo o
[guia de proxy reverso](../install/reverse-proxy.md).

## Convites e a CLI de admin

Convites são códigos de seis letras (as letras `A–Z` sem `I` e `O`; tanto faz maiúsculas ou minúsculas). Cada um é
de uso único, expira depois de 72 horas e é armazenado só como um hash com chave (HMAC-SHA-256 com uma chave derivada
do seu segredo de autenticação), então uma cópia do banco de dados não serve para adivinhar códigos. No máximo 20 convites podem
estar ativos ao mesmo tempo; espere um ser usado ou expirar antes de criar mais. Entregue o código impresso
em particular à pessoa que vai se cadastrar, que o digita, ou abre o link, na página de cadastro. Crie um
novo código se um expirar ou for usado.

Seis letras são muito mais fáceis de adivinhar que um token de 128 bits, então a proteção vem dos limites. Verificar
um código e se cadastrar com ele compartilham uma cota de 5 tentativas por endereço de cliente, reposta à taxa de 10 por hora,
e a instância inteira aceita no máximo 100 tentativas de seis letras por hora. Esse teto barra quem tenta adivinhar espalhado
por muitos endereços, mas também significa que alguém que o esgote pode pausar os cadastros por convite por até
uma hora (o servidor registra um aviso no log quando ele dispara). Usuários existentes, o cadastro aberto e a primeira
conta não são afetados. Esses limites ficam em memória, então um reinício os zera. Veja
[limites de taxa e de tamanho](../operate/limits.md).

Os convites usam como chave o segredo de autenticação da instância, então a CLI de admin precisa do mesmo `SOUSVIDE_AUTH_SECRETS`, ou
do mesmo `SOUSVIDE_DATA_DIR` contendo `auth-secret`, que o servidor em execução. Sem um deles, ela se recusa a criar um convite
em vez de gerar um segredo que o servidor não conheceria.

Se você trocar o arquivo `auth-secret` gerado por `SOUSVIDE_AUTH_SECRETS`, ou fizer a rotação dos segredos, mantenha o
segredo antigo na lista `SOUSVIDE_AUTH_SECRETS` (depois do novo, que é o que assina) enquanto convites ou
sessões criados com ele precisarem continuar válidos: convites de seis letras não usados por até 72 horas, sessões
logadas até expirarem. Sem ele, eles param de funcionar. Leia o segredo do arquivo você mesmo e
não o cole em tickets, logs ou no histórico do shell.

Para o serviço Compose do repositório:

```sh
docker compose exec sousvide sousvide-admin create-invite
docker compose exec sousvide sousvide-admin promote alice
docker compose exec sousvide sousvide-admin reset-password alice
```

Para um contêiner chamado `sousvide` iniciado com `docker run`:

```sh
docker exec sousvide sousvide-admin create-invite
docker exec sousvide sousvide-admin promote alice
docker exec sousvide sousvide-admin reset-password alice
```

A partir do código-fonte, rode em `packages/app` com o mesmo ambiente e o mesmo caminho de banco de dados do servidor:

```sh
bun run admin -- create-invite
bun run admin -- promote alice
bun run admin -- reset-password alice
```

`promote` torna admin um usuário existente. O servidor em execução percebe isso em até cinco minutos.
`reset-password` imprime uma senha temporária aleatória e revoga todas as sessões e todos os tokens de API
(apps conectados) desse usuário. Envie a senha em particular e peça para o usuário trocá-la depois de entrar.
Um servidor em execução ainda aceita um token de acesso que já emitiu por até dez minutos, então um
navegador logado é desconectado quando esse token expira; ele também conclui um login de TV que o usuário
aprovou nos últimos dez minutos e aceita um token de API ou uma senha em cache por até cinco.
Reinicie o servidor para encerrá-los na hora. Não existe etapa de recuperação por e-mail.
Os nomes de usuário passados a esses comandos têm os espaços das pontas removidos e são convertidos para minúsculas.

A CLI opera diretamente sobre `SOUSVIDE_DATABASE_PATH`; ela não chama o servidor web. Um caminho de banco de dados errado
pode criar um banco de dados vazio separado. Execuções a partir do código-fonte também precisam usar o mesmo `SOUSVIDE_DATA_DIR` e o mesmo
`SOUSVIDE_AUTH_SECRETS` do servidor para redefinir senhas. Comandos exec no contêiner herdam o ambiente
e o volume persistente do contêiner. Rode a CLI como o usuário do serviço, para que os arquivos gerados mantenham o
dono correto.

O último admin não pode excluir a própria conta; promova outro usuário primeiro.
