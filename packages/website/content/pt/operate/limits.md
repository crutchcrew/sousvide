---
title: Limites de taxa e de tamanho
description: Limites de taxa por rota, limites de tamanho de upload e bloqueios de login, e a que os números se aplicam.
---

Os limites são por processo e ficam em memória (um reinício os zera). Os buckets são indexados pelo IP do cliente ou,
nas rotas que exigem login, pelo usuário; veja a [configuração de proxy](../reference/environment-variables.md#url-pública-proxies-e-https)
para saber como o IP é determinado. Acima de um limite, as rotas JSON respondem `429` com `Retry-After`; os formulários de login e
de cadastro redirecionam de volta com um erro. Veja as
[definições dos limites](https://github.com/crutchcrew/sousvide/blob/main/packages/app/src/server/limits.ts).

| Rota                                 | Limite                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Login                                | 5 por minuto por IP e nome de usuário, 30 por minuto por IP (a troca de senha e a exclusão de conta compartilham esses limites e os bloqueios abaixo); em IPv6, também 20 por minuto por /48 e nome de usuário e 120 por minuto por /48                                                                                                                                                              |
| Cadastro                             | 3 por hora por IP                                                                                                                                                                                                                                                                                                                                                                                    |
| Convites                             | Verificar um código e se cadastrar com ele compartilham 5 tentativas por IP, repostas à taxa de 10 por hora (em IPv6, também 20, repostas à taxa de 40 por hora, por /48); elas também contam para um teto de 100 por hora para a instância inteira, e um aviso é registrado no log quando ele se esgota                                                                                             |
| Pareamento de TV                     | Novos códigos: rajada de 10, depois 1 por minuto, por IP (em IPv6, também rajada de 40, depois 4 por minuto, por /48). Consultar, aprovar ou recusar um código: rajada de 10, depois 1 a cada 10 segundos, por usuário e por IP. Uma TV que consulta com intervalo menor que 5 segundos recebe o aviso para desacelerar                                                                              |
| Busca                                | rajada de 30, depois 1 a cada 2 segundos, por usuário (por IP sem login)                                                                                                                                                                                                                                                                                                                             |
| Gravações do progresso de reprodução | rajada de 60, depois 1 por segundo, por usuário; corpo de no máximo 1 KiB                                                                                                                                                                                                                                                                                                                            |
| Importações                          | uploads de histórico, exportação de arquivo e Takeout com 200 MiB (gravados em disco por streaming); arquivos de inscrições e de playlists com 5 MiB cada; lote de playlists com 50 MiB mais 64 KiB de overhead multipart; no máximo 50.000 entradas de histórico por usuário (as mais recentes são mantidas), duas importações de histórico ao mesmo tempo (503 com Retry-After: 30 quando ocupado) |
| Upload de avatar                     | 2 MiB, recusado ainda enquanto o corpo chega; a imagem armazenada é recodificada em WebP                                                                                                                                                                                                                                                                                                             |
| Importação do Gravatar               | 10 por hora por usuário; o servidor lê no máximo 2 MiB de gravatar.com, com timeout de 5 s                                                                                                                                                                                                                                                                                                           |
| Resoluções do player                 | rajada de 20, depois 1 a cada 3 segundos, por usuário (por IP sem login)                                                                                                                                                                                                                                                                                                                             |
| Proxy do player                      | rajada de 120 requisições, depois 4 por segundo; 6 streams de vídeo simultâneos e `SOUSVIDE_PROXY_DAILY_BYTES` por dia por usuário (por IP sem login); corpo de POST de no máximo 1 MiB                                                                                                                                                                                                              |
| AirPlay e HLS                        | rajada de 500 requisições, depois 4 por segundo, por IP, para o HLS assinado que os receptores AirPlay e os apps nativos em desenvolvimento buscam; os limites de streams e de bytes do proxy do player também se aplicam                                                                                                                                                                            |
| Páginas anônimas                     | Só no modo público, para visitantes sem login, `/watch`, `/playlist`, `/@handle`, `/shorts`: rajada de 30, depois 1 a cada 2 segundos por cliente, e rajada de 120, depois 2 por segundo para todos os clientes anônimos juntos. Acima disso: `429` com `Retry-After`                                                                                                                                |
| Imagens anônimas                     | Só no modo público, para visitantes sem login, `/_image`: rajada de 300, depois 5 por segundo por cliente, e rajada de 1000, depois 20 por segundo para todos os clientes anônimos juntos. Acima disso: `429`                                                                                                                                                                                        |

As tabelas de limite de taxa e de bloqueio têm um teto de 50.000 entradas. Uma entrada que ainda está limitando nunca é
removida: quando a tabela está cheia de entradas ativas, um novo cliente ou nome de usuário é recusado por alguns
segundos até que uma delas fique ociosa, de modo que uma enxurrada de endereços (um /48 IPv6 contém 65.536 /64) não consegue zerar
os contadores de ninguém. Nas tabelas de limite de taxa, cada rede (um /48 IPv6 ou um único endereço IPv4) ou
usuário com login pode ocupar no máximo 1.000 entradas, para que uma rede não consiga encher uma tabela para todos os outros.
A tabela de bloqueio de login tem apenas o teto geral de 50.000 entradas.

Além do limite de taxa, o login tem duas camadas de bloqueio (nomes de usuário desconhecidos se comportam da mesma forma, então nenhuma delas
revela quais existem; ambas respondem como um limite de taxa):

- **Por nome de usuário e cliente.** Um nome de usuário que falha no login 10 vezes em 15 minutos a partir de um
  cliente (em IPv6, contado por /64) fica bloqueado para esse cliente: 30 segundos, dobrando a cada nova
  falha até 15 minutos. Um login bem-sucedido remove o bloqueio. Outro IP não é afetado, então um
  atacante não consegue impedir o acesso do usuário legítimo.
- **Por nome de usuário, todos os clientes.** Acima de 100 falhas em 15 minutos somando todos os IPs, o nome de usuário
  aceita uma tentativa a cada 5 segundos de qualquer cliente que nunca entrou com ele antes. Um cliente
  que entrou com ele nos últimos 30 dias nunca é desacelerado. Esses pares bem-sucedidos ficam só
  em memória, então um reinício os esquece até que o dono faça login de novo.

Os logins com falha são registrados no log para o fail2ban; veja [logins com falha e fail2ban](monitoring.md#logins-com-falha-e-fail2ban).
