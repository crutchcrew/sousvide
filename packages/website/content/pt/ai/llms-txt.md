---
title: llms.txt
description: Como modelos de linguagem e assistentes de programação podem ler a documentação do sousvide como Markdown puro.
---

A documentação está disponível em formatos pensados para modelos de linguagem e assistentes de
programação, seguindo a convenção [llms.txt](https://llmstxt.org/).

| Arquivo           | Conteúdo                                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------------------------- |
| `/llms.txt`       | Um resumo curto e um link para cada página, com uma descrição de uma linha para cada                     |
| `/llms-full.txt`  | Todas as páginas em um único arquivo, na ordem da barra lateral, cada uma com o título e a URL de origem |
| `/docs/<page>.md` | Uma página em Markdown, com o título e a descrição no topo                                               |

Os links nesses arquivos são absolutos. No `llms.txt` e nos arquivos de página, eles apontam para a
versão `.md` de cada página; a linha `Source:` de cada página no `llms-full.txt` informa o endereço
web dela.

## No site e em uma instância

O site serve esses arquivos para a versão mais recente. Toda instância serve os arquivos da versão que
roda, nos mesmos caminhos, na sua própria origem. Por exemplo, uma instância em
`https://sousvide.example.com` serve `https://sousvide.example.com/llms.txt`.

O acesso aos arquivos de uma instância segue o `/docs`: administradores sempre podem lê-los, e todos
podem quando `SOUSVIDE_PUBLIC_DOCS=true`. Caso contrário, uma requisição sem login a esses arquivos
recebe 401 (as páginas, em vez disso, redirecionam para o login), e um usuário logado que não é
administrador recebe 404. Veja [endpoints](../reference/endpoints.md#docs).

## Como usar

- Aponte um assistente para o `llms.txt` da instância que você roda, para que as respostas dele
  correspondam à sua versão.
- Passe a URL `.md` de uma única página para um assistente quando você só precisar de um tema.
- Para um assistente que pode rodar comandos no seu servidor, instale as
  [Agent Skills](skills.md) em vez disso; elas ensinam como implantar, configurar, operar e
  diagnosticar uma instância.
