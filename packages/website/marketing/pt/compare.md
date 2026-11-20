---
title: Comparação com outros front-ends do YouTube
description: Como o sousvide se diferencia do Invidious, Piped, FreeTube, NewPipe, Grayjay e Materialious.
---

Última atualização: 2026-11-21, para a coluna do sousvide e o texto sobre o sousvide. As informações dos outros
projetos foram verificadas pela última vez em 2026-10-04. Elas se baseiam no README e na
documentação de cada projeto, nas URLs listadas em Fontes. Linhas que não conseguimos verificar para a maioria dos projetos ficaram
de fora; um detalhe que não pôde ser confirmado está marcado como _não verificado_.

## Lado a lado

|                            | sousvide                                                                                                | Invidious                                                                           | Piped                                                           | FreeTube                                  | NewPipe                          | Grayjay                                        | Materialious                                                |
| -------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------- | -------------------------------- | ---------------------------------------------- | ----------------------------------------------------------- |
| **Modelo**                 | Servidor auto-hospedado (web)                                                                           | Servidor auto-hospedado ou instâncias públicas (web)                                | Servidor auto-hospedado ou instâncias públicas (web)            | App desktop (Win/macOS/Linux)             | App mobile (Android)             | App desktop + mobile (Win/macOS/Linux/Android) | Servidor auto-hospedado (web, Android, Android TV, desktop) |
| **Multiusuário**           | Sim                                                                                                     | Sim                                                                                 | Sim                                                             | Perfis locais                             | Usuário único                    | Usuário único                                  | Opcional (sincronização com criptografia E2E)               |
| **Importação**             | Inscrições, playlists e histórico do Google Takeout, Invidious, NewPipe e FreeTube; inscrições via OPML | Importação do YouTube, NewPipe, FreeTube                                            | Inscrições do Takeout, NewPipe, FreeTube e Invidious; playlists | Importação do YouTube, Invidious, NewPipe | Importação de backups do NewPipe | _Não verificado_                               | Importação/exportação de inscrições                         |
| **Inscrições**             | Sim                                                                                                     | Sim                                                                                 | Sim                                                             | Sim (local)                               | Sim (local)                      | Sim (multiplataforma)                          | Sim                                                         |
| **Histórico**              | Sim (no servidor)                                                                                       | Sim                                                                                 | No navegador (desligado por padrão)                             | Sim (local)                               | Sim (local)                      | Sim (local)                                    | Sim (sincronizado)                                          |
| **Watch Later / curtidas** | Sim                                                                                                     | Playlists                                                                           | Playlists                                                       | Playlists                                 | Playlists locais                 | Playlists                                      | Playlists                                                   |
| **Feed inicial**           | Populares não assistidos das inscrições, misturados com recomendações                                   | Feed de inscrições, populares/em alta                                               | Feed de inscrições, em alta                                     | Feed de inscrições, em alta               | Feed de inscrições, em alta      | Feed de várias fontes                          | Feed de inscrições                                          |
| **Player**                 | Shaka 5, DASH/SABR adaptativo, PO tokens no servidor                                                    | HTML5; companion (youtube.js) para as URLs de stream                                | HTML5; backend (NewPipeExtractor)                               | Extrator embutido ou API do Invidious     | Próprio (baseado no ExoPlayer)   | Nativo (ExoPlayer no Android)                  | HTML5 via Invidious ou fallback local                       |
| **Clientes mobile / TV**   | Web; clientes do Invidious como Yattee e Clipious pela API opcional (planejados: iOS, tvOS)             | Web; Yattee (iOS/tvOS/macOS) e Materialious (Android TV) como clientes de terceiros | Web (PWA); LibreTube (Android)                                  | Só desktop                                | Só Android                       | Android, desktop                               | Web, Android, Android TV, desktop                           |
| **API pública**            | API nativa, documentada; API opcional compatível com o Invidious                                        | REST/JSON, documentada                                                              | API JSON                                                        | Nenhuma                                   | Biblioteca NewPipe Extractor     | Sistema de plugins (fontes em JavaScript)      | Nenhuma documentada                                         |
| **Licença**                | AGPL-3.0                                                                                                | AGPL-3.0                                                                            | AGPL-3.0                                                        | AGPL-3.0                                  | GPL-3.0                          | Source First 1.1 (não FOSS)                    | AGPL-3.0                                                    |
| **Última versão**          | Pré-1.0                                                                                                 | v2.20260804.1 (ago. 2026)                                                           | Commits ativos (set. 2026)                                      | v0.25.3-beta (ago. 2026)                  | v0.29.1 (ago. 2026)              | Build 391 (jul. 2026)                          | v1.18.8 (out. 2026)                                         |

## Principais diferenças

Em resumo: uma interface moderna, um conjunto completo de recursos e configurações que cada pessoa
ajusta. O player oferece qualidade adaptativa, capítulos, legendas, SponsorBlock e
picture-in-picture, e cada conta define sua qualidade preferida, categorias do SponsorBlock,
recomendações e canais ocultos.

### Recomendações ordenadas no seu servidor

O seu feed inicial mostra o que você ainda não assistiu das suas inscrições, misturado com sugestões tiradas
dos vídeos relacionados do YouTube. O seu servidor ordena essas sugestões pelo que você assistiu recentemente, pelas suas curtidas e pelas suas inscrições. O Invidious abre
com vídeos populares ou em alta, e o Piped com os em alta; os dois também oferecem um feed cronológico simples
de inscrições. O sousvide também tem um, em uma página própria.

### Um contêiner, um arquivo

O sousvide roda como um único contêiner e guarda contas, inscrições, histórico e playlists em um
único arquivo SQLite que você pode copiar como backup ou mover. Um Invidious em produção roda três
contêineres: o Invidious, o PostgreSQL e o serviço invidious-companion de que ele precisa para a
reprodução. A configuração oficial do Piped roda de cinco a oito contêineres, incluindo o
PostgreSQL, um proxy e o front-end, em três nomes de host.

### Privado e só com convite

Uma instância nova exige login. A primeira conta vira a de administrador sem precisar de convite; a partir daí, as contas vêm de convites que você cria. Depois, você pode tornar a instância pública ou abrir o cadastro.
O Invidious e o Piped podem desligar o cadastro, mas não têm modo só com convite nem modo privado.

### Biblioteca e lista de bloqueio

O sousvide tem histórico de reprodução pesquisável, curtidas, Watch Later e uma fila de reprodução, além de um jeito
de esconder os canais e vídeos que você nunca quer ver. O Invidious guarda o histórico no servidor, mas não permite
pesquisar nele; o Piped o guarda no navegador e o deixa desligado por padrão. Nenhum dos dois tem curtidas, Watch Later
ou lista de bloqueio de canais.

### Prós e contras

- **O sousvide é pré-1.0**: espere mudanças incompatíveis, e nenhuma API estável antes da 1.0.
- **Nenhum app mobile próprio**: o sousvide é web em primeiro lugar. Clientes nativos para iOS e tvOS estão planejados,
  mas não disponíveis. NewPipe, Grayjay e Yattee (um cliente nativo para as plataformas da Apple) atendem usuários de mobile
  e TV hoje. Até o sousvide ter os seus, uma instância com a API compatível com o Invidious
  ligada funciona com apps feitos para o Invidious, como Yattee e Clipious.
- **Nenhuma instância hospedada pelo projeto**: o sousvide é só auto-hospedado. O Invidious e o Piped oferecem dezenas de
  instâncias públicas.
- **Ecossistema**: o Invidious tem uma API madura usada por apps de terceiros (Yattee, Materialious,
  LibRedirect). A API nativa do sousvide, a mesma que o seu app web usa, está
  [documentada](/pt/docs/reference/api), mas ainda não é versionada,
  e pode mudar antes da 1.0. A sua API compatível com o Invidious é opcional
  (`SOUSVIDE_ENABLE_INVIDIOUS_API=on`) e cobre os endpoints que esses apps usam, não o Invidious inteiro: Yattee,
  Clipious e FreeTube conseguem usar uma instância (o Materialious também, se ela for pública). O LibRedirect consegue
  enviar links do YouTube para uma instância com ou sem ela.

### O que a tabela deixa de fora

A tabela não tem linhas para recursos que não verificamos nos outros projetos. Na página de vídeo,
o sousvide também tem capítulos, legendas e transcrição, comentários para ler, segmentos do SponsorBlock com
um botão para pular e uma contagem estimada de dislikes do Return YouTube Dislike; veja
[assistir a vídeos](/pt/docs/use/watching). Transmissões ao vivo rodam com até 12 horas de retrocesso, e os shorts
têm sua própria aba no canal e seu próprio filtro de busca.

### Yattee e Materialious

O **Yattee** é um player nativo para iOS/tvOS/macOS. Ele não tem coluna própria; é mencionado porque
preenche lacunas nas plataformas da Apple que nem o Invidious nem o Piped cobrem sozinhos. Esta nota
descreve o beta atual do Yattee 2 (2.0.0-beta.270, ago. 2026,
via TestFlight) em vez da última versão estável (v1.5.1, jan. 2024). O Yattee 2 continua funcionando
com instâncias do Invidious e do Piped (as notas de versão do beta corrigem a busca e as legendas do
Invidious e os streams do Piped) e adiciona o Yattee Server, um backend auto-hospedado construído
sobre o yt-dlp que suporta mais de 1000 sites.

O **Materialious** é um front-end em Material Design para o Invidious, com um sistema de contas opcional próprio,
suporte a Android TV e versões ativas (v1.18.8, out. 2026). Ele está incluído porque adiciona apps nativos
em várias plataformas e sincronização com criptografia E2E sobre um backend Invidious.

## Por que criamos o sousvide

Front-ends do YouTube não faltam, e já usamos a maioria deles. Criamos mais um porque:

1. **Nenhum deles tem o conjunto de recursos que queríamos.** Queríamos um único servidor auto-hospedado compartilhado pela
   casa inteira, com contas pessoais, histórico do YouTube importado, um feed inicial que fosse mais
   do que uma lista cronológica e uma reprodução em que o navegador nunca entra em contato com o Google. Cada opção
   abaixo cobre parte disso; nenhuma cobre tudo.
2. **Até as opções mais novas parecem datadas.** As interfaces, a reprodução e a implantação ficam atrás
   do que os padrões web atuais e o YouTube de hoje permitem. O sousvide usa DASH e SABR adaptativos com
   DVR ao vivo, lida com PO tokens no servidor, renderiza as suas páginas no servidor e é distribuído como um único
   contêiner com um único arquivo SQLite.
3. **Construir software bom ficou mais barato.** As ferramentas modernas de desenvolvimento permitem que um único engenheiro
   experiente construa um produto completo e bem testado, e o mantenha opinativo: uma direção clara em vez de todas as opções para todo mundo.
4. **Usamos todos os dias.** O sousvide roda no nosso próprio servidor. O que nos incomoda é corrigido, e os recursos
   conquistam o seu lugar sendo usados.
5. **Nada mais para manter rodando.** Um processo e um arquivo de banco de dados, sem banco de dados,
   cache ou fila externos ao lado.

O sousvide é jovem: pré-1.0, e ainda sem app mobile.

## Fontes

Todas acessadas em 2026-10-04, exceto os detalhes de implantação, feed, importação, histórico e acesso do Invidious
e do Piped, que foram verificados no código-fonte deles em 2026-11-21. As afirmações sobre o sousvide vêm do próprio
código e da
[referência da API](/pt/docs/reference/api), na data de 2026-11-21.

- [README do Invidious](https://github.com/iv-org/invidious)
- [Documentação da API do Invidious](https://docs.invidious.io/api/)
- [README do invidious-companion](https://github.com/iv-org/invidious-companion)
- [README do Piped](https://github.com/TeamPiped/Piped)
- [Instalação do Invidious](https://github.com/iv-org/documentation/blob/master/docs/installation.md)
- [Configuração do Invidious](https://github.com/iv-org/invidious/blob/master/config/config.example.yml)
- [Modelos Docker do Piped](https://github.com/TeamPiped/Piped-Docker/tree/main/template)
- [Auto-hospedagem do Piped](https://docs.piped.video/docs/self-hosting/)
- [README do FreeTube](https://github.com/FreeTubeApp/FreeTube)
- [README do NewPipe](https://github.com/TeamNewPipe/NewPipe)
- [README do Grayjay Android](https://github.com/futo-org/grayjay-android) (espelho somente leitura)
- [Grayjay Desktop](https://github.com/futo-org/Grayjay.Desktop) (espelho somente leitura)
- [Licença do Grayjay](https://github.com/futo-org/grayjay-android/blob/master/LICENSE.md) (Source First License 1.1)
- [README do Materialious](https://github.com/Materialious/Materialious)
- [README do Yattee](https://github.com/yattee/yattee)
- [Versões do Yattee](https://github.com/yattee/yattee/releases) (2.0.0-beta.270, 2026-08-23)
- [Yattee Server](https://github.com/yattee/yattee-server)
