---
title: Biblioteca
description: Histórico, vídeos curtidos, Watch Later, playlists e conteúdo oculto.
---

A barra lateral tem links para a sua biblioteca: **Playlists**, **Watch later** e **History**.
**Liked** abre a página Playlists, ao lado de Watch later. Eles exigem uma conta.

## Histórico

**History** lista os vídeos que você assistiu, agrupados por dia. A caixa de pesquisa acima da lista
encontra vídeos pelo título ou pelo nome do canal. **Mark as watched**, no menu de um vídeo, adiciona
um vídeo que você viu em outro lugar. Remova um vídeo com o botão de remover dele ou use **Clear all
history**. O player lembra a sua posição, então um vídeo continua de onde você parou.
Para trazer o histórico de outro app, veja [importe seus dados](subscriptions.md#importe-seus-dados). Uma
instância guarda no máximo 50.000 entradas de histórico por usuário, mantendo as mais recentes; veja
[limites de taxa e de tamanho](../operate/limits.md).

## Sessão privada

Para assistir a algo sem que fique registrado, abra o menu da conta e escolha **Start private
session**. Ela vale só para aquela aba, mesmo ao mudar de página ou recarregar, até você abrir
**Private** (um ícone de máscara em telas estreitas) no cabeçalho e escolher **End private
session**. Suas configurações não mudam e suas outras abas continuam registrando.

Durante a sessão, os vídeos que você assiste não entram no histórico, as posições salvas ficam como
estavam e nada do que você vê ou abre no feed inicial afeta suas recomendações. O que já estava em
andamento quando você iniciou a sessão, como uma posição sendo salva ou o feed inicial carregando,
ainda é registrado. Um vídeo assistido na sessão continua sem registro depois que ela termina, até
você abri-lo de novo. Um link aberto em uma nova aba não é privado e é registrado como de costume.
Uma aba duplicada também pode começar privada: veja se **Private** aparece no cabeçalho.

Se o navegador bloquear o armazenamento da aba, o aplicativo não consegue saber se ela é privada. O
cabeçalho mostra então **Not recording** (um ponto de interrogação em telas estreitas), e nada é
registrado naquela aba até você abri-lo e escolher **Record in this tab**. Isso funciona quando o
navegador permite o armazenamento.

Uma sessão privada não torna você anônimo. Ela não cobre:

- O histórico do seu navegador.
- Os logs do servidor e de um proxy na frente dele, nem os detalhes de vídeos que o servidor guarda em
  cache para todos.
- As requisições do servidor ao YouTube e a outros serviços.
- O que você faz de propósito: salvar, curtir, ocultar ou se inscrever, **Mark as watched** e mudar as
  configurações.

## Curtidas e Watch Later

Curta um vídeo com o botão de curtir abaixo do player. Os vídeos curtidos aparecem em **Liked**.
Guarde um vídeo para depois com **Save to Watch later** na página do vídeo ou no menu de um vídeo; ele
aparece em **Watch later**. Os dois abrem em uma página de playlist, onde você pode remover vídeos.

## Playlists

Salve um vídeo em uma playlist com **Save to playlist** na página do vídeo ou no menu de um vídeo. A
mesma caixa de diálogo cria uma playlist nova. Em **Playlists**, cada playlist mostra a quantidade de
vídeos, a privacidade e a última atualização.

Em uma página de playlist, você pode:

- Reproduzi-la com **Play** ou embaralhá-la com **Shuffle**.
- Editar o nome e a descrição.
- Definir a privacidade como **private**, **unlisted** ou **public**. Playlists novas são privadas.
- Reordenar os vídeos arrastando-os ou com as setas para cima e para baixo.
- Remover vídeos ou excluir a playlist.

Uma playlist privada continua privada em qualquer modo de acesso. Playlists públicas e não listadas
ficam visíveis para espectadores anônimos apenas quando a instância está no modo de acesso público.

Você também pode copiar uma playlist do YouTube para as suas playlists com **Copy to my playlists**.
Os mixes de rádio do YouTube não são suportados.

## Conteúdo oculto

Oculte um vídeo ou um canal pelo menu de um vídeo. Em **Settings → Hidden content**, os canais e
vídeos ocultos aparecem listados, cada um com uma ação para trazê-lo de volta.

- Um canal oculto some do seu feed de inscrições e das recomendações. Você continua inscrito, e os
  vídeos recentes dele aparecem na aba **Hidden** do
  [feed de inscrições](subscriptions.md#feed-de-inscrições).
- Um vídeo oculto some dos seus feeds e listas. Ocultar um vídeo não muda as suas recomendações.

**Not interested** e **Don't recommend channel** são coisas separadas: elas só afetam as
recomendações. Veja [configurações de recomendação](settings.md#recomendações).

## Faça backup da sua biblioteca

Abra **Settings → Data** e escolha **Download backup** para baixar um único arquivo `.json` com toda
a sua biblioteca: inscrições, playlists com privacidade, descrição e ordem, Watch later, vídeos de
que você gostou e não gostou, histórico com a sua posição em cada vídeo, e canais e vídeos ocultos.
As playlists privadas estão incluídas, então mantenha o arquivo em um lugar privado. Sua conta, suas
configurações, seus grupos de inscrições e suas escolhas de recomendação (**Not interested**, **Don't recommend channel**) não
fazem parte dele.

No início, tudo está marcado. O backup só contém o que estiver marcado; para um backup completo,
deixe todas as caixas marcadas.

Para restaurar, [importe o arquivo](subscriptions.md#importe-seus-dados) na mesma página, neste
servidor ou em outro. A importação só adiciona o que falta: suas avaliações atuais e as posições
mais recentes são mantidas, e os vídeos que faltam vão para o topo da sua playlist de mesmo título.
Se essa playlist for compartilhada com mais gente do que a do backup, a do backup é adicionada
separadamente, com “(imported)” no título.

Um arquivo de outro aplicativo nunca adiciona vídeos a uma playlist que você compartilha. Se a sua
playlist de mesmo título for pública ou não listada, eles vão para outra, privada, com “(imported)”
no título.

## Exporte para outro aplicativo

Para levar sua biblioteca para outro aplicativo, escolha o formato dele na mesma seção de **Settings
→ Data**, desmarque o que não quer incluir e baixe o arquivo. O que um formato não comporta aparece
ali com o motivo.

| Formato         | Para                                                                  | O que mantém                                                                                                                                                                |
| --------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| sousvide backup | sousvide, neste servidor ou em outro                                  | Tudo, menos os grupos de inscrições: inscrições, playlists, vídeos de que você gostou e não gostou, Watch later, histórico com horários e posições, canais e vídeos ocultos |
| Google Takeout  | Aplicativos que importam um Google Takeout, como LibreTube e TubeHaus | Inscrições, playlists com descrição e privacidade, vídeos de que você gostou, Watch later, histórico com horários, mas sem posições                                         |
| FreeTube        | FreeTube                                                              | Inscrições, playlists com descrição, vídeos de que você gostou como Favorites, Watch later, histórico com horários e posições                                               |
| Invidious       | Invidious                                                             | Inscrições, playlists com descrição e privacidade, vídeos de que você gostou e Watch later como playlists privadas, histórico sem horários nem posições                     |
| TubeHaus        | TubeHaus                                                              | Inscrições, playlists, vídeos de que você gostou e Watch later como playlists, histórico sem horários nem posições                                                          |
| OPML            | Leitores de feeds e qualquer aplicativo que importe OPML              | Somente inscrições                                                                                                                                                          |

Os formatos para o NewPipe e o Piped:

| Formato               | Para                         | O que mantém                                                                                                     |
| --------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| NewPipe               | NewPipe 0.27 ou mais recente | Inscrições, playlists, vídeos de que você gostou e Watch later como playlists, histórico com horários e posições |
| NewPipe subscriptions | NewPipe                      | Somente inscrições                                                                                               |
| Piped                 | Piped                        | Inscrições, playlists, vídeos de que você gostou e Watch later como playlists                                    |

Importar o arquivo do NewPipe substitui todas as inscrições, o histórico e as playlists do NewPipe,
até os tipos de dados que você deixou de fora. No NewPipe, abra **Settings → Backup and restore**,
escolha **Export database** para guardar uma cópia e depois **Import database**. O arquivo NewPipe
subscriptions não substitui nada: **Import subscriptions**, no mesmo lugar, adiciona os canais dele
aos seus.

Para manter o que o NewPipe já tem, junte tudo à sua biblioteca antes:

1. No NewPipe, abra **Settings → Backup and restore** e escolha **Export database**.
2. [Importe esse ZIP](subscriptions.md#importe-seus-dados) no sousvide, que o adiciona à sua
   biblioteca.
3. Exporte para o NewPipe com todos os tipos de dados marcados e importe esse arquivo no NewPipe.

Mesmo assim, você perde os grupos de canais, as playlists on-line salvas, o histórico de busca,
quantas vezes assistiu a cada vídeo e tudo o que vier de outros serviços além do YouTube. As
playlists chamadas “Watch later” ou “Liked videos” voltam com “(imported)” no nome.

O arquivo do Piped é um ZIP que o Piped não consegue abrir, então descompacte-o primeiro. Depois
importe `subscriptions.json` na página Subscriptions do Piped e `playlists.json` na página
Playlists. As playlists vazias ficam de fora, e importar `playlists.json` duas vezes cria as
playlists dele duas vezes.

No Invidious, abra **Settings → Import/export data** e escolha **Import Invidious JSON data**. Por
padrão, o Invidious aceita no máximo 500 vídeos por playlist, então a exportação divide uma mais
longa em partes, como “Mix” e “Mix (part 2)”; para o TubeHaus o limite é 5.000. Se o seu servidor
Invidious tiver um limite menor, a importação para na primeira playlist que o ultrapassar. Importar
o mesmo arquivo duas vezes no Invidious cria as playlists dele duas vezes.

Os arquivos do Google Takeout e do FreeTube são ZIP. Descompacte-os primeiro: a maioria dos
aplicativos aceita os arquivos de dentro um por vez. No FreeTube, abra **Settings → Data** e escolha
`freetube-profiles.db` em **Import Subscriptions**, `freetube-playlists.db` em **Import Playlists**
e `freetube-history.db` em **Import History**. Um vídeo importado substitui a entrada dele no
histórico do FreeTube, mesmo que ela seja mais recente, então salve antes uma cópia com **Export
History**.

Para levar sua biblioteca de um servidor sousvide para outro, use o backup do sousvide. Importado de
volta no sousvide, um arquivo do Google Takeout ou do FreeTube perde as posições e a descrição e a
privacidade das playlists: um Takeout não tem posições, e o sousvide não lê o resto. Ele também
recusa um Takeout com mais de 200 arquivos de playlists, contando Watch later, os vídeos de que você
gostou e `playlists.csv`.
