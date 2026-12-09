import type { CommercialModuleId } from './commercial-catalog'
import { CommercialAccessDecision, decideRequiredModules } from './commercial-access-decision'
import { COMMERCIAL_ENFORCEMENT_STAGE, CommercialArea, CommercialEnforcementStage, ResolvedEntitlements } from './commercial-entitlements'

/**
 * Lote I — fluxos assíncronos e WhatsApp (MOD-03b sem rota HTTP). **Ligado no Lote K (I-2), estágio `off`.**
 *
 * Os três pontos abaixo chamam `CommercialAsyncGate` (`commercial-async-gate.ts`) no lugar indicado em
 * `at`. Em `off` a porta devolve "segue" sem consultar nada; recusa (só em `enforce`) pula o trabalho sem
 * gravar e sem lançar nos fluxos automáticos.
 *
 * A guarda HTTP do MOD-03b só vê requisições. Agendadores (`@Cron`), filas (BullMQ `Worker`) e envios
 * disparados por outras ações não passam por ela. Este inventário classifica cada fluxo, e os
 * **pontos de verificação** usam a mesma decisão da guarda (`decideRequiredModules`): estágio `off`
 * não consulta nada; legado e política desconhecida nunca são restringidos; sombra só registra.
 *
 * Tratamentos:
 * - `checkpoint`: o fluxo precisa verificar o módulo antes de agir (ponto indicado em `at`);
 * - `upstream_gated`: só processa dados criados por rotas ou pontos já cobertos; não precisa de
 *   verificação própria (e envios de WhatsApp dele passam pelo ponto `whatsapp.outbound`);
 * - `core`: Nexo Core, nunca restringido;
 * - `platform`: operação da plataforma, sem decisão comercial por organização.
 */
export type CommercialAsyncTreatment = 'checkpoint' | 'upstream_gated' | 'core' | 'platform'

export const COMMERCIAL_ASYNC_CHECKPOINTS = {
  /** Único ponto que cria mensagem de saída (`WhatsAppService.enqueueMessage`): cobre tela, automação, OS, agenda, cobrança e governança. */
  'whatsapp.outbound': { area: 'whatsapp', requires: ['whatsapp'], at: 'WhatsAppService.enqueueMessage' },
  /** Agenda de relatório financeiro configurada antes de um downgrade continuaria enviando e-mails. */
  'financeiro.report_schedule': { area: 'financeiro', requires: ['financeiro'], at: 'FinancialReportScheduleService.enqueueDue' },
  /** O motor de governança roda para toda organização, inclusive as sem Governança avançada. */
  'governanca.enforcement_run': { area: 'governanca_avancada', requires: ['governanca_avancada'], at: 'EnforcementJob.run' },
} as const satisfies Record<string, { area: CommercialModuleId; requires: readonly CommercialModuleId[]; at: string }>

export type CommercialAsyncAction = keyof typeof COMMERCIAL_ASYNC_CHECKPOINTS

export const COMMERCIAL_ASYNC_FLOWS: ReadonlyArray<{
  file: string
  entry: string
  area: CommercialArea | 'platform'
  treatment: CommercialAsyncTreatment
  checkpoint?: CommercialAsyncAction
  reason: string
}> = [
  { file: 'execution/execution.scheduler.ts', entry: 'ExecutionScheduler', area: 'gestao_servicos', treatment: 'upstream_gated', reason: 'Executa ações criadas pelas rotas de execução (Gestão de serviços); lembretes de cobrança passam por whatsapp.outbound.' },
  { file: 'finance/financial-ledger-monitor.ts', entry: 'FinancialLedgerMonitorScheduler', area: 'platform', treatment: 'platform', reason: 'Monitor de integridade do razão financeiro de toda a base; não age em nome do cliente.' },
  { file: 'finance/financial-report-schedule.ts', entry: 'FinancialReportScheduler', area: 'financeiro', treatment: 'checkpoint', checkpoint: 'financeiro.report_schedule', reason: 'Agenda recorrente: sobrevive a um downgrade e continuaria enviando relatórios.' },
  { file: 'finance/overdue.cron.ts', entry: 'OverdueCron', area: 'gestao_servicos', treatment: 'upstream_gated', reason: 'Vencimento das cobranças da OS (FI-1); o lembrete de WhatsApp passa por whatsapp.outbound.' },
  { file: 'governance/enforcement.scheduler.ts', entry: 'EnforcementScheduler', area: 'governanca_avancada', treatment: 'checkpoint', checkpoint: 'governanca.enforcement_run', reason: 'Roda o motor de governança para todas as organizações.' },
  { file: 'people/operational-state.scheduler.ts', entry: 'OperationalStateScheduler', area: 'core', treatment: 'core', reason: 'Estado operacional (GV-1: Core).' },
  { file: 'queue/processors/automation.processor.ts', entry: 'AutomationProcessor', area: 'core', treatment: 'upstream_gated', reason: 'Automação é Core; ações que enviam WhatsApp passam por whatsapp.outbound.' },
  { file: 'queue/processors/finance.processor.ts', entry: 'FinanceProcessor', area: 'gestao_servicos', treatment: 'upstream_gated', reason: 'Lembrete de cobrança enfileirado; o envio passa por whatsapp.outbound.' },
  { file: 'queue/processors/notification.processor.ts', entry: 'NotificationProcessor', area: 'core', treatment: 'core', reason: 'Notificações internas (Core).' },
  { file: 'queue/processors/webhook.processor.ts', entry: 'WebhookProcessor', area: 'core', treatment: 'core', reason: 'Webhooks de provedores (pagamento, WhatsApp de entrada): nunca bloquear, perderia eventos.' },
  { file: 'queue/processors/whatsapp-dlq.processor.ts', entry: 'WhatsAppDlqProcessor', area: 'whatsapp', treatment: 'upstream_gated', reason: 'Reprocessa mensagens já admitidas por whatsapp.outbound.' },
  { file: 'queue/processors/whatsapp.processor.ts', entry: 'WhatsAppProcessor', area: 'whatsapp', treatment: 'upstream_gated', reason: 'Entrega mensagens já admitidas por whatsapp.outbound; a entrada exige conta de provedor configurada pelo módulo.' },
  { file: 'whatsapp/whatsapp.dispatcher.job.ts', entry: 'WhatsAppDispatcherJob', area: 'whatsapp', treatment: 'upstream_gated', reason: 'Recuperação de mensagens já admitidas por whatsapp.outbound.' },
]

/**
 * Origens que chamam o ponto `whatsapp.outbound` (direto ou por `send*`/`queueMessage`). Lista
 * para revisão: uma origem nova faz a auditoria falhar até ser classificada aqui.
 */
export const WHATSAPP_OUTBOUND_ORIGINS: ReadonlyArray<{ file: string; origin: 'http' | 'async' | 'both'; area: CommercialArea; reason: string }> = [
  { file: 'appointments/appointments.service.ts', origin: 'both', area: 'gestao_servicos', reason: 'Confirmação e lembrete de agendamento.' },
  { file: 'demo/demo.service.ts', origin: 'http', area: 'core', reason: 'Demonstração oficial (onboarding).' },
  { file: 'execution/execution.runner.ts', origin: 'async', area: 'gestao_servicos', reason: 'Lembrete de cobrança pelo executor.' },
  { file: 'finance/finance.service.ts', origin: 'both', area: 'gestao_servicos', reason: 'Lembretes e links de cobrança (FI-1 + WhatsApp).' },
  { file: 'service-orders/service-orders.service.ts', origin: 'http', area: 'gestao_servicos', reason: 'Atualizações da OS ao cliente.' },
  { file: 'whatsapp/whatsapp-automation.service.ts', origin: 'async', area: 'whatsapp', reason: 'Lembrete automático pelo módulo WhatsApp.' },
  { file: 'whatsapp/whatsapp-execution.service.ts', origin: 'both', area: 'whatsapp', reason: 'Ações sugeridas na conversa.' },
  { file: 'whatsapp/whatsapp.controller.ts', origin: 'http', area: 'whatsapp', reason: 'Envio manual e por modelo na tela do WhatsApp.' },
  { file: 'whatsapp/whatsapp.test.controller.ts', origin: 'http', area: 'whatsapp', reason: 'Endpoint de teste (desligado fora de ambientes de teste).' },
]

/** Decisão de um ponto assíncrono. Mesma regra da guarda HTTP; com estágio `off`, não consulta direitos. */
export function commercialAsyncDecision(
  action: CommercialAsyncAction,
  resolve: () => Pick<ResolvedEntitlements, 'policy' | 'modules'> | null,
  stage: CommercialEnforcementStage = COMMERCIAL_ENFORCEMENT_STAGE,
): CommercialAccessDecision {
  const checkpoint = COMMERCIAL_ASYNC_CHECKPOINTS[action]
  return decideRequiredModules(checkpoint.area, [...checkpoint.requires], resolve, stage)
}

/** O ponto precisa ler direitos? Só com estágio diferente de `off`. */
export function commercialAsyncNeedsEntitlements(stage: CommercialEnforcementStage = COMMERCIAL_ENFORCEMENT_STAGE): boolean {
  return stage !== 'off'
}
