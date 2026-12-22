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
configurações e suas escolhas de recomendação (**Not interested**, **Don't recommend channel**) não
fazem parte dele.

Para restaurar, [importe o arquivo](subscriptions.md#importe-seus-dados) na mesma página, neste
servidor ou em outro. A importação só adiciona o que falta: suas avaliações atuais e as posições
mais recentes são mantidas, e os vídeos que faltam vão para o topo da sua playlist de mesmo título.
Se essa playlist for compartilhada com mais gente do que a do backup, a do backup é adicionada
separadamente, com “(imported)” no título.
