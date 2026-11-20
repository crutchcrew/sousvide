---
title: Problemas de reprodução
description: O que significam os sintomas comuns de reprodução, como ler o log do servidor e como enviar diagnósticos de reprodução.
---

Esta página cobre os problemas sobre os quais um usuário ou operador consegue agir.

## Como a reprodução é servida

O navegador pede um vídeo ao servidor. O servidor consulta o YouTube e devolve os detalhes do stream,
e o navegador então busca a mídia por meio do servidor, então ele nunca entra em contato com o Google.
A maioria dos vídeos é reproduzida como stream direto. Transmissões ao vivo usam um manifesto DASH.
Quando o YouTube recusa o caminho direto, o player recorre ao SABR, que precisa de um token de prova
de origem (PO) gerado pelo servidor.

## Sintomas

| Sintoma                                                                             | Causa provável                                                                | O que fazer                                                                                                 |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| A reprodução para depois de cerca de um minuto em um vídeo SABR                     | O PO token está ausente ou foi rejeitado                                      | Procure linhas `[po-token]` no log do servidor. Atualize para a versão mais recente e reporte se persistir. |
| Muitas requisições de mídia com falha, depois um travamento de cerca de 15 segundos | As requisições de reprodução saem do seu servidor por endereços IP diferentes | Mantenha o IPv4 de saída funcionando; veja [conectividade com o YouTube](connectivity.md).                  |
| O player informa um erro, com linhas `[po-token]` no log                            | O YouTube mudou o desafio                                                     | Atualize para a versão mais recente e reporte se persistir.                                                 |
| O player fica carregando para sempre e nenhuma requisição de mídia aparece          | A aba do navegador estava oculta ou o código do player não carregou           | Traga a aba para o primeiro plano e recarregue a página.                                                    |
| Uma transmissão ao vivo mostra um erro ou fica carregando e nunca se recupera       | As URLs do stream expiraram ou o host delas reinicia as conexões              | O player recarrega a reprodução sozinho. Se não se recuperar, recarregue a página.                          |
| Todos os vídeos falham a partir de um servidor                                      | O YouTube bloqueia ou desafia o endereço IP do servidor                       | Veja [conectividade com o YouTube](connectivity.md).                                                        |

## Leia o log do servidor

O servidor registra eventos de reprodução incomuns com estes prefixos:

- `[sabr]`: respostas SABR incomuns.
- `[proxy]`: falhas upstream ao repassar mídia.
- `[limit]`: limitação, conforme os [limites de taxa e de tamanho](../operate/limits.md).
- `[po-token]`: problemas com o gerador de tokens de prova de origem.
- `[playback-diag]`: eventos enviados por navegadores que optaram pelos diagnósticos.

Os três primeiros e `[po-token]` são sempre registrados. Filtre-os com:

```sh
docker compose logs sousvide 2>&1 | grep -E '\[(sabr|proxy|limit|po-token|playback-diag)\]'
```

## Envie diagnósticos de reprodução

Ative **Settings → Player → Send playback diagnostics** para enviar eventos de travamento e de
streaming para o seu servidor. Vem desativado por padrão. Cada lote tem um ID de sessão de reprodução,
o ID do vídeo, o protocolo e o user agent do navegador, sem URLs de vídeo, tokens nem cookies. Cada
envio pode conter até 500 eventos e é limitado a 64 KB. Desativar a configuração rejeita envios
seguintes; recarregue um player aberto para que ele pare de coletar eventos.

## Reportando um problema

Inclua a versão (mostrada por `/healthz`), o ID do vídeo, se é uma transmissão ao vivo e as linhas de
log relevantes. Não cole tokens nem segredos. Veja o
[SUPPORT.md](https://github.com/crutchcrew/sousvide/blob/main/SUPPORT.md) para saber onde perguntar.
