---
title: Variáveis de ambiente
description: Todas as variáveis que o servidor lê, com os valores padrão e quando vale a pena alterá-las.
---

Defina as variáveis de ambiente no processo do servidor e depois reinicie-o. Instalações a partir do código-fonte podem usar
`packages/app/.env`; contêineres precisam das variáveis no `environment` do serviço Compose ou nas opções
`--env` do Docker. O `.env` da raiz do Compose fornece as substituições para o
[compose.yaml](https://github.com/crutchcrew/sousvide/blob/main/compose.yaml); adicionar uma variável ali não a passa para o contêiner,
a menos que o serviço faça referência a ela.

As tabelas abaixo cobrem todas as variáveis lidas por
[`config.ts`](https://github.com/crutchcrew/sousvide/blob/main/packages/app/src/server/config.ts). Os padrões são os de instalações a partir do código-fonte, a menos que
um valor específico da imagem seja indicado. Valores vazios contam como não definidos. Uma configuração inválida impede a inicialização em produção;
fora de produção, ela registra um aviso no log e volta aos padrões para as variáveis inválidas.
Caminhos são relativos ao diretório de trabalho do processo, a menos que sejam absolutos.

## Armazenamento e runtime

| Variável                     | Padrão                                                             | Finalidade e quando alterar                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_DATABASE_PATH`     | `sousvide.db`; imagem: `/data/sousvide.db`                         | Arquivo SQLite. Altere para colocar o banco de dados em armazenamento persistente. Mantenha os arquivos WAL e SHM junto dele.                                                                                                                                                                                                                                                                                                       |
| `SOUSVIDE_MIGRATIONS_PATH`   | `src/db/migrations`; imagem: `/app/packages/app/src/db/migrations` | Diretório de migrations. Altere só se mover os arquivos de migration incluídos.                                                                                                                                                                                                                                                                                                                                                     |
| `SOUSVIDE_DATA_DIR`          | Diretório que contém `SOUSVIDE_DATABASE_PATH` (`.` por padrão)     | Dados da aplicação, incluindo o `auth-secret` gerado. Altere para mudar esses dados de lugar; crie antes um diretório com permissão de escrita.                                                                                                                                                                                                                                                                                     |
| `SOUSVIDE_BACKUP_DIR`        | `<database directory>/backups`                                     | Cópias do banco de dados feitas a cada 24 horas, aproximadamente (variação de ±10%), enquanto o servidor está rodando; a primeira roda um minuto depois da inicialização se não houver nenhum backup, ou quando o mais recente tiver 24 horas. Elas não incluem a chave de assinatura; faça backup de `SOUSVIDE_DATA_DIR` separadamente. Altere para usar um armazenamento de backup separado; independente de `SOUSVIDE_DATA_DIR`. |
| `SOUSVIDE_IMAGE_CACHE_DIR`   | `<SOUSVIDE_DATA_DIR>/image-cache`                                  | Onde as miniaturas transformadas ficam em cache no disco, para que cada uma seja baixada e recodificada uma única vez. O cache sobrevive a reinícios; pode ser apagado sem problemas. Altere para colocar o cache em outro armazenamento; crie antes um diretório com permissão de escrita.                                                                                                                                         |
| `SOUSVIDE_IMAGE_CACHE_BYTES` | `536870912` (512 MiB)                                              | Limite de tamanho desse cache em bytes, um inteiro positivo. As miniaturas usadas há mais tempo são removidas primeiro. Aumente para bibliotecas grandes; diminua em discos pequenos.                                                                                                                                                                                                                                               |
| `SOUSVIDE_HOST`              | Não definida; imagem: `0.0.0.0`                                    | Endereço em que o servidor escuta. A imagem escuta em todas as interfaces; a partir do código-fonte, o servidor escuta em `localhost`, a menos que esta variável esteja definida.                                                                                                                                                                                                                                                   |
| `SOUSVIDE_PORT`              | Não definida na configuração; servidor e imagem: `7676`            | Porta de escuta, inteiro de 1 a 65535. Altere para usar outra porta local; atualize também os mapeamentos de porta e os health checks.                                                                                                                                                                                                                                                                                              |
| `NODE_ENV`                   | Não definida; imagem: `production`                                 | `production` torna fatal uma configuração inválida. Defina para execuções de produção a partir do código-fonte; ela também controla o acesso às métricas.                                                                                                                                                                                                                                                                           |

A imagem faz bind em `0.0.0.0`; defina `SOUSVIDE_HOST=127.0.0.1` em um servidor rodando a partir do código-fonte que deva aceitar
apenas conexões locais.

## Acesso e autenticação

| Variável                        | Padrão      | Finalidade e quando alterar                                                                                                                                                                                                                                                                                                                             |
| ------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_ACCESS`               | `private`   | `private` exige login; `public` permite navegação e reprodução anônimas. Altere só se você pretende atender usuários anônimos.                                                                                                                                                                                                                          |
| `SOUSVIDE_REGISTRATION`         | `invite`    | `open`, `invite` ou `closed`. Escolha quem pode criar contas depois do primeiro admin.                                                                                                                                                                                                                                                                  |
| `SOUSVIDE_ENABLE_INVIDIOUS_API` | `off`       | Opcional (`on`/`off`): serve a API `/api/v1/*` compatível com o Invidious para Yattee, FreeTube e Materialious. Desligada, retorna 404 em JSON. As rotas de mídia assinadas funcionam de qualquer forma. Veja [API compatível com o Invidious](#api-compatível-com-o-invidious).                                                                        |
| `SOUSVIDE_PUBLIC_DOCS`          | `false`     | `true` serve `/docs`, `/llms.txt` e `/llms-full.txt` para todo mundo, inclusive visitantes sem login em uma instância privada. Caso contrário, só admins podem lê-los.                                                                                                                                                                                  |
| `SOUSVIDE_AUTH_SECRETS`         | Lista vazia | Segredos de assinatura separados por vírgula, cada um com pelo menos 32 caracteres. Sem definir, o servidor gera e persiste `SOUSVIDE_DATA_DIR/auth-secret`. Defina para usar segredos gerenciados ou fazer rotação: o primeiro assina, todos verificam. Na rotação, preserve o segredo existente se os tokens existentes precisarem continuar válidos. |

Veja [acesso e contas](../configure/access.md) para a configuração da primeira conta, convites e comandos de recuperação, e [endpoints](endpoints.md#docs) para saber quem pode ler a documentação. Mantenha os
segredos de assinatura em sigilo; os backups do banco de dados não incluem `SOUSVIDE_DATA_DIR/auth-secret`, então faça backup tanto do
banco de dados quanto do diretório de dados completo.

## URL pública, proxies e HTTPS

| Variável                           | Padrão       | Finalidade e quando alterar                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_PUBLIC_ORIGIN`           | Não definida | URL exata vista pelo navegador, incluindo o esquema e uma porta não padrão. Obrigatória atrás de um proxy reverso, porque os envios de formulário são verificados em relação a ela. Também é a origem dos links absolutos em `/llms.txt`, `/llms-full.txt` e nas páginas Markdown em `/docs`, então defina-a sempre que a instância for acessada por outro nome. Use uma origem sem caminho e sem barra no final. |
| `SOUSVIDE_TRUST_PROXY`             | Lista vazia  | IPs ou CIDRs de proxies separados por vírgula, IPv4 ou IPv6. Só os pares conectados que estiverem listados podem fornecer endereços `X-Forwarded-For` confiáveis para os limites. Defina com o endereço do seu proxy; evite confiar em clientes que não têm relação com ele.                                                                                                                                      |
| `SOUSVIDE_TLS_CERT_PATH`           | Não definida | Cadeia de certificados PEM para o HTTPS embutido. Defina junto com `SOUSVIDE_TLS_KEY_PATH` só quando a aplicação termina o TLS. Os dois arquivos precisam estar legíveis na inicialização; reinicie depois das renovações.                                                                                                                                                                                        |
| `SOUSVIDE_TLS_KEY_PATH`            | Não definida | Chave privada PEM para o HTTPS embutido. Defina junto com `SOUSVIDE_TLS_CERT_PATH`.                                                                                                                                                                                                                                                                                                                               |
| `SOUSVIDE_HTTP_REDIRECT_PORT`      | Não definida | Listener opcional em HTTP simples que responde com redirecionamentos 308 para `SOUSVIDE_PUBLIC_ORIGIN`. Exige o TLS embutido, uma origem pública `https:` e uma porta diferente de `SOUSVIDE_PORT`; intervalo de 1 a 65535.                                                                                                                                                                                       |
| `SOUSVIDE_HSTS`                    | `on`         | Envia Strict-Transport-Security em HTTPS (TLS embutido ou origem pública HTTPS). Defina `off` se o seu proxy já o envia.                                                                                                                                                                                                                                                                                          |
| `SOUSVIDE_HSTS_MAX_AGE`            | `31536000`   | Duração do HSTS em segundos, um ano por padrão; não negativa. Altere para ajustar por quanto tempo os navegadores exigem HTTPS.                                                                                                                                                                                                                                                                                   |
| `SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS` | `false`      | Defina `true` para adicionar `includeSubDomains`, mas só quando todos os subdomínios usarem HTTPS.                                                                                                                                                                                                                                                                                                                |

Veja [proxies reversos e HTTPS](../install/reverse-proxy.md) para exemplos completos de implantação.

## Anúncio na rede local (Bonjour)

| Variável                  | Padrão     | Finalidade e quando alterar                                                                                                                                                               |
| ------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_ENABLE_BONJOUR` | `off`      | Anuncia a instância via mDNS sobre IPv4. Use `on` somente com um `SOUSVIDE_PUBLIC_ORIGIN` HTTP(S) acessível pela rede local. A entrada TXT normalizada `origin=` deve caber em 255 bytes. |
| `SOUSVIDE_BONJOUR_NAME`   | `sousvide` | Nome anunciado na rede local, de 1 a 63 bytes UTF-8. Pontos e caracteres de controle são rejeitados mesmo com o Bonjour desativado.                                                       |

## Limites e monitoramento

| Variável                        | Padrão                 | Finalidade e quando alterar                                                                                                                                                                                                                                                                                                               |
| ------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_PROXY_DAILY_BYTES`    | `53687091200` (50 GiB) | Inteiro positivo: bytes de vídeo retransmitidos por usuário, ou por IP sem login, por dia UTC. Altere para caber no seu orçamento de banda. Os contadores zeram no reinício.                                                                                                                                                              |
| `SOUSVIDE_PASSWORD_CONCURRENCY` | `2`                    | Inteiro positivo: hashes e verificações de senha (login, cadastro, troca de senha) executados ao mesmo tempo. Cada um ocupa cerca de 64 MiB, então rajadas de login não conseguem esgotar a memória; as tentativas excedentes esperam e, com mais de 32 na fila, recebem um 503 com `Retry-After`. Aumente em hosts com memória sobrando. |
| `SOUSVIDE_METRICS_TOKEN`        | Não definida           | Pelo menos 32 caracteres. Habilita o acesso por bearer token a `/metrics` e às verificações detalhadas de `/readyz`. Obrigatória para métricas em produção; sem ela, a resposta é 404 em produção e o acesso fica restrito ao loopback fora de produção.                                                                                  |
| `SOUSVIDE_CANARY_WEBHOOK_URL`   | Não definida           | URL opcional. Quando uma verificação canário muda de status, o canário de hora em hora envia por POST um relatório JSON (`check`, `reason`, `at`, `sample`) para ela.                                                                                                                                                                     |

Veja [limites de taxa e de tamanho](../operate/limits.md), [monitoramento](../operate/monitoring.md), [backups](../operate/backups.md) e [atualizações](../operate/upgrades.md).

## Proxy de saída para o YouTube

| Variável                            | Padrão       | Finalidade e quando alterar                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_YOUTUBE_PROXY`            | Não definida | URL absoluta `http://` de um proxy HTTP com suporte a CONNECT, sem credenciais, por exemplo `http://proxy:3128`. Toda requisição para hosts do Google e do YouTube sai por ele. O SponsorBlock, o Return YouTube Dislike e o download da AiSList continuam diretos. Não definida, a conexão é direta.                                                                                                                                  |
| `SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL` | Não definida | URL absoluta `http://` ou `https://`, sem credenciais, para a qual o sousvide envia um POST pedindo um novo endereço quando o YouTube mostra a verificação anti-bot, ou recusa uma busca quando ninguém abriu nem reproduziu um vídeo nos últimos 15 minutos. Precisa de `SOUSVIDE_YOUTUBE_PROXY`. Com pelo menos 60 segundos de intervalo e no máximo três em 30 minutos. Defina apenas para um proxy que consiga trocar de endereço. |

A maioria das instalações não precisa de nenhuma das duas. Um erro em qualquer uma delas interrompe o sousvide na inicialização, também fora de produção: ele não recorre a uma conexão direta. Veja [rodando em um endereço de nuvem](../troubleshooting/connectivity.md#rodando-em-um-endereço-de-nuvem) para saber o que o proxy precisa fazer e o que a rotação faz.

## SponsorBlock

| Variável                    | Padrão                     | Finalidade e quando alterar                                                                                                                                                                                                                            |
| --------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SOUSVIDE_SPONSORBLOCK_URL` | `https://sponsor.ajay.app` | URL base do servidor SponsorBlock que fornece os segmentos. Aponte para o seu próprio espelho ou defina um valor vazio para desligar o recurso: a instância então não faz nenhuma requisição, e a seção SponsorBlock some das configurações do player. |

Quem consulta os segmentos é o servidor; os navegadores nunca entram em contato com o SponsorBlock. Só os quatro primeiros caracteres
hexadecimais do SHA-256 do ID do vídeo saem do servidor, sem nenhum dado de usuário, e nada é enviado de volta.
Os dados do SponsorBlock são licenciados sob [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/),
o que é creditado nas configurações do player.

## Dislikes do YouTube

| Variável                                 | Padrão                                               | Finalidade e quando alterar                                                                                                                                                                                                             |
| ---------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_YOUTUBE_DISLIKES_ENABLED`      | `true`                                               | `true` ou `false`. Defina `false` para desligar a contagem de dislikes: a instância então nunca entra em contato com a fonte dos dislikes, e a configuração Show dislikes some das configurações da conta.                              |
| `SOUSVIDE_YOUTUBE_DISLIKES_URL_OVERRIDE` | Não definida (`https://returnyoutubedislikeapi.com`) | URL base de um servidor que responde a `/votes?videoId=` no formato do Return YouTube Dislike, como um proxy de cache que você mesmo roda. Sem definir, usa a API do Return YouTube Dislike. Uma URL `http(s)` sem query nem fragmento. |

Quem consulta as contagens é o servidor; os navegadores nunca entram em contato com a fonte dos dislikes. Só o ID do vídeo sai do
servidor, sem nenhum dado de usuário. As contagens são estimativas do
[Return YouTube Dislike](https://returnyoutubedislike.com), e o botão de dislike continua funcionando como
avaliação mesmo sem elas.

## Filtro AiSList

| Variável                  | Padrão                                                                                         | Finalidade e quando alterar                                                                                                                                                                                                                                        |
| ------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SOUSVIDE_ENABLE_AISLIST` | `on`                                                                                           | `on` ou `off`. Desligado, a instância não baixa a lista nem filtra as recomendações. Ligado, cada usuário pode desligar o filtro para si mesmo em Settings → Recommendations.                                                                                      |
| `SOUSVIDE_AISLIST_URL`    | `https://raw.githubusercontent.com/crutchcrew/sousvide/main/packages/aislist/data/aislist.csv` | URL da lista de canais, um CSV com o cabeçalho `handle,channelId`. Aponte para a sua própria cópia se quiser fazer a curadoria da lista você mesmo. Se o download falhar enquanto a instância ainda não tem nenhuma lista, ela parte da cópia incluída na release. |

O [AiSList](https://github.com/Override92/AiSList) é uma lista comunitária de canais do YouTube que comprovadamente
publicam conteúdo gerado por IA. O filtro mantém esses canais fora apenas das recomendações: o feed
inicial, os vídeos relacionados, `GET /api/v1/popular` e `GET /api/v1/trending`, e a parte `related` de
`GET /api/watch/:id` e `recommendedVideos` de `GET /api/v1/videos/:id`. Suas inscrições,
resultados de busca, páginas de canal e links diretos para vídeos nunca são afetados. Usuários logados podem desligar o
filtro para si mesmos com **Hide AI-generated channels** em Settings → Recommendations; requisições
sem um usuário logado seguem a configuração da instância.

A instância baixa a lista mais ou menos uma vez por dia. A lista no repositório é atualizada diariamente por um
pull request. Ela é licenciada sob
[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/): somente
uso não comercial, então operadores de serviços comerciais definem `SOUSVIDE_ENABLE_AISLIST=off`.

## API compatível com o Invidious

`SOUSVIDE_ENABLE_INVIDIOUS_API=on` serve `/api/v1/*` e o manifesto DASH não assinado que os clientes do Invidious esperam. As rotas
de mídia assinadas (`/videoplayback`, `/vi`, `/ggpht`, `/sb`, manifestos assinados) são servidas independentemente do valor da flag,
porque a API nativa as usa. Os endpoints
estão na [referência da API](api.md#api-compatível-com-invidious); a configuração dos clientes está em
[conectar apps](../use/apps.md).

- **Largura de banda.** Vídeo, HLS/DASH, legendas e imagens são retransmitidos por esta instância para todos os
  clientes. Planeje-se para esse tráfego; o modo público permite reprodução anônima dentro dos orçamentos de proxy existentes.
- **Login.** Os clientes podem usar `/login`, autenticação Basic ou um token de API autorizado em
  `/authorize_token`. Trocar a sua senha desconecta os apps conectados.
- **Revogação de tokens.** Gerencie e revogue tokens em Settings → Security → Connected apps. Os tokens
  expiram depois de 180 dias sem uso; uma solicitação de consentimento pode definir uma expiração absoluta com `expire` (segundos a partir
  da autorização).
- **Limitações no modo privado.** Yattee precisa usar autenticação Basic ou rodar contra uma instância
  pública. O Materialious envia credenciais só em `auth/*` e não tem suporte a Basic, então seus endpoints
  de leitura falham em instâncias privadas.
