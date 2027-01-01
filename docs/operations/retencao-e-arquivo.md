# Retenção, arquivo histórico e recuperação (TL-07 e TL-08)

**Situação: tudo desligado.** Nenhum prazo é política aprovada. Não há agendamento, botão nem rota HTTP que apague ou arquive.

## O que precisa existir para algo ser apagado

As três condições juntas, conferidas de novo a cada lote de até 1.000 registros:

1. `RETENTION_ENFORCEMENT=on` no processo do operador;
2. a política daquela empresa e categoria ligada, com o nome de quem aprovou;
3. o comando do operador.

O histórico operacional da Timeline tem uma quarta: só sai a linha que está, idêntica, em um arquivo verificado.

## Ciclo de vida por categoria

A regra está em `apps/api/src/maintenance/retention-rules.ts`; o relatório conta pela mesma condição.

| Categoria | Proposta | Mínimo aceito | Nunca sai |
|---|---|---|---|
| Histórico operacional | 730 dias, com arquivo | 7 | Evento ligado a cobrança |
| Bloqueios e falhas do executor | 90 dias | 30 | Execuções realizadas e tentativas negadas por permissão |
| Notificações, por pessoa | Lidas: 180; não lidas: 365 | 30 | A notificação em si: a chave dela impede avisar de novo |
| Eventos recebidos do WhatsApp | Processados: 30; com falha: 90 | 30 | Recebidos e ainda não tratados |
| Fila de saída | Processados: 30; falha: 180 | 30 | Pendentes; relatórios e alertas financeiros (a chave impede reenviar) |
| Entregas de webhook | 90 | 30 | Pendentes e as que a fila de saída ainda pode repetir |
| Idempotência | 30 | 30 | Dinheiro, mensagens, demonstração, em andamento e todo escopo não listado |
| Sessões | 90 depois do vencimento | 30 | Acesso revogado cujo prazo original não venceu |

Sem descarte, e a manutenção recusa: dinheiro, evidências, estado, auditoria, mensagens do WhatsApp, clientes e métricas de
uso. As três últimas pedem anonimização ou agregação, que dependem de decisão.

O limite de tentativas do executor olha no máximo 24 horas para trás, então o mínimo de 30 dias não o afeta.

**Redis:** contexto e uso da Luma, limites, códigos de uso único e cache de idempotência já têm prazo próprio. Das filas, o
concluído sai na hora e ficam até 2.000 falhas por fila. Nada a acrescentar.

## Arquivo histórico

- Um arquivo por empresa e mês encerrado (UTC): `timeline-<empresa>-AAAA-MM.nexoarq`.
- Blocos de 1.000 registros, comprimidos (gzip) e cifrados (AES-256-GCM), com chave derivada por arquivo.
- Empresa, período e ordem dos blocos fazem parte da autenticação. Arquivo cortado, alterado ou trocado é recusado.
- O banco guarda só o manifesto: período, quantidade, tamanho, sha256 e identificação da chave.

**Guarda da chave.** `ARCHIVE_ENCRYPTION_KEY` são 32 bytes em base64 (`openssl rand -base64 32`). Sem ela o arquivo é
irrecuperável. Guarde em um cofre de senhas, separada dos arquivos, e não a coloque no Railway nem no repositório.

**Guarda dos arquivos.** O disco do serviço no Railway é apagado a cada publicação. Rode a ferramenta em um computador do
operador, com `--dir` em disco cifrado, e mantenha uma segunda cópia. Nenhum serviço novo foi criado para isso.

## Comandos

Depois de `pnpm --filter @nexogestao/api build`, em `apps/api`, com `DATABASE_URL` definida:

```bash
node dist/maintenance/maintenance.cli.js preview --org ID --category outbox
```

```bash
node dist/maintenance/maintenance.cli.js archive --org ID --from 2026-01 --to 2026-03 --dir /disco/cifrado --operator NOME
```

```bash
node dist/maintenance/maintenance.cli.js verify --org ID --from 2026-01 --to 2026-03 --dir /disco/cifrado
```

```bash
node dist/maintenance/maintenance.cli.js restore --org ID --from 2026-02 --to 2026-02 --since 2026-02-10 --until 2026-02-15 --dir /disco/cifrado --operator NOME
```

`preview` não grava. `archive`, `verify` e `restore` não apagam. `policy`, `apply` e `prune` só depois de aprovação formal.
Sem argumentos, a ferramenta lista todos os comandos.

Cada lote apaga no máximo 1.000 registros. Se o banco informar mais que isso, o lote é desfeito e a execução termina como falha.

Interrompido, basta repetir: mês já arquivado é só conferido, descarte continua do que restou e recuperação não duplica.

## Limites

- Recuperar devolve o vínculo com cliente, O.S., agendamento ou pessoa só se o cadastro ainda for da empresa.
- Evento alterado depois de arquivado não é descartado, e o mês não aparece como concluído.
- Um mês é arquivado uma vez. Evento antigo gravado depois disso fica no banco.
- `DELETE` libera espaço para o próprio banco reutilizar; não reduz o volume. A recuperação física segue em
  [timeline-limpeza-producao.md](timeline-limpeza-producao.md), com autorização separada.
- Medido com 17 mil eventos sintéticos: arquivar 1,9 s, conferir 0,2 s, descartar 1,6 s, recuperar 2,3 s, em 0,5 MB (cerca de
  20 vezes menor que as linhas; dados reais comprimem menos).

## Central de Armazenamento (TL-09)

Em **Configurações → Central de armazenamento** (`/settings/retention`), somente leitura:

- **Consumo:** espaço estimado por tabela, crescimento das últimas 12 semanas e alertas.
- **Retenção:** o relatório que já existia, agora com a situação do descarte por prazo.
- **Arquivos e manutenção:** arquivos por mês e o que foi feito, com quantidades.
- **Todas as empresas:** consumo por empresa, tamanho do banco e cópias conferidas. Só para quem está em
  `PLATFORM_ADMIN_USER_IDS`; a API recusa os demais.

O PostgreSQL não mede bytes por empresa: o valor é linhas da empresa × tamanho médio da linha, com índices.

A cópia do banco só aparece depois que o operador a registra, já restaurada e conferida:

```bash
node dist/maintenance/maintenance.cli.js backup --finished 2026-12-27T14:18:00Z --sha256 HASH --operator NOME
```

`DATABASE_VOLUME_MB` (opcional, no serviço da API) informa o tamanho do volume e liga o alerta de 70%. Sem ela, a tela diz que
o limite não foi informado.
