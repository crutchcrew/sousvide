---
title: Agent Skills
description: Instale as Agent Skills do sousvide para que um assistente de programação com IA possa implantar, configurar, operar e diagnosticar uma instância.
---

O repositório inclui Agent Skills no formato [agentskills.io](https://agentskills.io). Um assistente
de programação com IA que as suporta lê uma skill quando o seu pedido corresponde a ela, então você
pode pedir em linguagem natural que ele configure ou conserte uma instância.

## As skills

| Skill                   | Use para                                                            |
| ----------------------- | ------------------------------------------------------------------- |
| `sousvide-deploy`       | Instalar o sousvide com Docker Compose ou a partir do código-fonte  |
| `sousvide-configure`    | Escolher configurações: acesso, cadastro, proxy, limites            |
| `sousvide-operate`      | Operar a instância: monitoramento, backups, atualizações            |
| `sousvide-troubleshoot` | Diagnosticar problemas de reprodução, conectividade e inicialização |

## Instale

Com o comando `skills`:

```sh
npx skills add crutchcrew/sousvide
```

Com o marketplace de plugins do Claude Code:

```text
/plugin marketplace add crutchcrew/sousvide
/plugin install sousvide@sousvide
```

## Use as skills

Peça a tarefa com as suas próprias palavras, por exemplo "implante o sousvide com Docker Compose atrás
do Caddy" ou "por que a reprodução para depois de um minuto". O assistente escolhe a skill
correspondente. Revise os comandos que ele propõe antes que ele os rode em um servidor,
principalmente qualquer coisa que mexa no volume de dados.

Para a própria documentação em um formato que os assistentes leem bem, veja [llms.txt](llms-txt.md).
