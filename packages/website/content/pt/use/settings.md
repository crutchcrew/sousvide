---
title: Configurações
description: Configurações de perfil, aparência, player, segurança, dados, recomendações e conteúdo oculto.
---

Abra **Settings** pelo menu do usuário no cabeçalho. Ele tem sete abas. Aparência e recomendações são
salvas assim que você as altera; os outros formulários têm um botão de salvar.

## Perfil

Defina o seu nome de exibição e um endereço de e-mail opcional. O perfil também guarda o seu avatar:

- Envie uma imagem (JPEG, PNG, WebP, GIF ou AVIF). O servidor a recodifica em WebP, e os envios são
  limitados a 2 MiB.
- Ou importe o seu Gravatar. Se você se cadastrar com um e-mail, o servidor procura um Gravatar uma
  vez. Sem uma imagem, as suas iniciais ficam no lugar.

## Aparência

- **Theme**: sistema, claro ou escuro. Sistema segue o seu dispositivo.

A escolha vale na hora e é salva na sua conta e em um cookie, para que as páginas sem login fiquem
iguais.

## Player

- **Send playback diagnostics**: desativado por padrão. Veja
  [problemas de reprodução](../troubleshooting/playback.md#envie-diagnósticos-de-reprodução).
- **Arrow key skip**: o quanto as setas para a esquerda e para a direita, e um toque duplo em
  qualquer um dos lados do vídeo, saltam, de 5 a 60 segundos, em passos de 5.
  O padrão é 10.
- **Keyboard shortcuts**: ativado por padrão. Ativa ou desativa as teclas de letras, números e
  pontuação na página de reprodução. Ela não afeta Espaço, Esc, Home, End nem as setas. Veja [os
  controles do player](watching.md#controles-do-player).
- **Preferred quality**: Auto, uma resolução de 144p a 2160p, ou Max. O padrão é Auto.
- **Preferred quality on cellular**: as mesmas opções, usadas em conexões de dados móveis.
- **Minimum offered quality**: a menor resolução, de 144p a 2160p, que o player oferece. O padrão é
  144p.
- **Show dislikes**: ativado por padrão. Mostra a contagem estimada de dislikes do Return YouTube
  Dislike ao lado do botão de não gostei. Veja [contagem de dislikes](watching.md#contagem-de-dislikes).
- **SponsorBlock**: um interruptor para usar segmentos, um interruptor **Show segments only on hover**
  (desativado por padrão; em uma tela sensível ao toque, os segmentos aparecem sempre que os controles
  do player aparecem) e duas caixas de seleção por categoria: **Segment** e **Skip button**. Por
  padrão, só o botão de pular vem ativado, para patrocinadores, intervalos e introduções, telas finais
  e créditos, trechos sem música e acesso exclusivo. Nada é pulado automaticamente. Veja
  [SponsorBlock](watching.md#sponsorblock).

Selecione **Save player settings** para manter as suas alterações.

## Segurança

Altere a sua senha (pelo menos 8 caracteres) ou exclua a sua conta. Alterar a senha desconecta os
seus outros navegadores e todos os apps conectados. Quando a instância tem a API compatível com o
Invidious ativada, **Connected apps** lista os apps em que você fez login com um token; revogue um
deles para desconectá-lo (veja [conecte apps](apps.md)).

Excluir uma conta remove permanentemente
as suas inscrições, playlists, vídeos das playlists, histórico e curtidas. O último administrador não
pode excluir a própria conta; promova outro usuário antes.

## Dados

Importe inscrições, playlists e histórico do Google Takeout, TubeHaus, Invidious, NewPipe, FreeTube ou de um
arquivo OPML. Veja [importe seus dados](subscriptions.md#importe-seus-dados).

**Download backup** salva toda a sua biblioteca, menos os grupos de inscrições, em um arquivo que você pode importar de novo. Veja
[faça backup da sua biblioteca](library.md#faça-backup-da-sua-biblioteca).

A mesma seção cria um arquivo para outro aplicativo. Veja [exporte para outro
aplicativo](library.md#exporte-para-outro-aplicativo).

## Recomendações

Escolha quais tipos de vídeo podem aparecer nas suas recomendações: VODs (transmissões ao vivo
anteriores), transmissões ao vivo e estações (transmissões 24/7). VODs e estações vêm ativados por
padrão, e transmissões ao vivo vêm desativadas. Desativar os VODs também tira os VODs das suas
inscrições do feed inicial; a página **Live** continua mostrando-os em **Past streams**.

Em **History**, **Watch History** e **Video watch progress** decidem se os vídeos que você assiste e a
sua posição neles são registrados. Os dois vêm ativados por padrão. Com **Watch History** ativado, o
feed inicial também registra quais vídeos mostrou a você e quais você abriu, e usa isso para ajustar
suas recomendações; esses registros são apagados após 30 dias. Desativar o histórico interrompe os
dois registros e mantém o que já existe. As recomendações continuam aparecendo, e **Not interested** e
**Don't recommend channel** continuam valendo, mas nada de novo é aprendido com o que o feed mostra ou
com o que você abre. Limpar o histórico na página History apaga seu histórico de exibição e os
registros do feed inicial; as contagens já somadas aos totais diários anônimos da instância
continuam.

Quando a instância usa a [AiSList](../reference/environment-variables.md#filtro-aislist), **Hide
AI-generated channels** mantém os canais dessa lista comunitária de conteúdo gerado por IA fora das
suas recomendações. Vem ativado por padrão; desative para vê-los de novo. A caixa de seleção não
aparece quando a instância está com a AiSList desativada.

**Search suggestions** sugere pesquisas enquanto você digita nos campos de pesquisa do site. Vem
ativado por padrão. O servidor então envia a consulta incompleta ao YouTube, e seu navegador só
entra em contato com o servidor; um link do YouTube colado, ou um endereço que comece com `http://`
ou `https://`, não é enviado, mas qualquer outro endereço é. Desative para que nada seja enviado até
você pesquisar. Em uma instância pública, visitantes sem login têm a mesma caixa de seleção no fim
de cada página, e a escolha fica guardada no navegador deles.

Esta aba também lista os canais e vídeos que você pediu para o sousvide não recomendar, com uma ação
**Allow** para cada um.

## Conteúdo oculto

Canais e vídeos ocultos, com uma ação para trazer cada um de volta. Veja
[conteúdo oculto](library.md#conteúdo-oculto).
