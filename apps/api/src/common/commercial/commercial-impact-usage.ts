import type { CommercialModuleId } from './commercial-catalog'
import { CommercialArea, classifyRoutePath, commercialExtraRequirements } from './commercial-entitlements'

/**
 * R6 (PR 6 da sequência A1–A7): o que o relatório de impacto mede além de `projectedLosses`.
 *
 * - `featureAccess`: funcionalidades críticas → rota representativa da API → área → concedida
 *   ou não pela composição proposta. Fica separada de `projectedLosses`, que conta módulos e
 *   não muda com a reclassificação de rotas (GV-1, FI-1).
 * - Uso por módulo: contagem dos registros criados nos últimos 90 dias nas tabelas principais de
 *   cada módulo, em lote (uma consulta por tabela por página de organizações), só leitura.
 *
 * Nada aqui aplica restrição: é insumo para D4 (migração) e D5 (composição).
 */

export const USAGE_WINDOW_DAYS = 90

/** Chave de uma fonte de uso no relatório: `<módulo>.<tabela>`. */
export function usageSourceKey(moduleId: string, model: string): string {
  return `${moduleId}.${model}`
}

export type CriticalFeatureDefinition = { id: string; label: string; route: string }

/** Ciclo operacional que as PRs 2 a 4 protegeram, mais o lembrete (dependente do WhatsApp, decisão 5.2). */
export const CRITICAL_FEATURES: readonly CriticalFeatureDefinition[] = [
  { id: 'clientes', label: 'Cadastrar clientes', route: 'POST /customers' },
  { id: 'tela_inicial_indicadores', label: 'Indicadores da tela inicial', route: 'GET /dashboard/metrics' },
  { id: 'tela_inicial_estado_operacional', label: 'Estado operacional da tela inicial', route: 'GET /governance/operational-state' },
  { id: 'agendamentos', label: 'Agendar atendimentos', route: 'POST /appointments' },
  { id: 'orcamentos', label: 'Criar orçamentos', route: 'POST /service-quotes' },
  { id: 'ordens_servico', label: 'Abrir ordens de serviço', route: 'POST /service-orders' },
  { id: 'gerar_cobranca_os', label: 'Gerar a cobrança da OS', route: 'POST /service-orders/:id/generate-charge' },
  { id: 'consultar_cobrancas', label: 'Consultar cobranças', route: 'GET /finance/charges' },
  { id: 'registrar_recebimento', label: 'Registrar recebimento', route: 'POST /finance/charges/:chargeId/pay' },
  { id: 'cancelar_cobranca', label: 'Cancelar cobrança', route: 'POST /finance/charges/:id/cancel' },
  { id: 'lembrete_cobranca', label: 'Enviar lembrete de cobrança', route: 'POST /finance/charges/:chargeId/remind' },
]

export type CriticalFeature = CriticalFeatureDefinition & {
  area: CommercialArea | null
  /** Módulos exigidos: o da área (se não for Core) e os requisitos extras da rota. */
  requires: CommercialModuleId[]
}

export function criticalFeatures(): CriticalFeature[] {
  return CRITICAL_FEATURES.map((feature) => {
    const path = feature.route.slice(feature.route.indexOf(' ') + 1)
    const area = classifyRoutePath(path)
    const requires = new Set<CommercialModuleId>()
    if (area && area !== 'core') requires.add(area)
    for (const extra of commercialExtraRequirements(feature.route)) requires.add(extra)
    return { ...feature, area, requires: [...requires] }
  })
}

/** Funcionalidades negadas pela composição proposta (rota sem área conta como negada). */
export function deniedCriticalFeatures(features: readonly CriticalFeature[], projectedGranted: ReadonlySet<CommercialModuleId>): string[] {
  return features
    .filter((feature) => feature.area === null || feature.requires.some((id) => !projectedGranted.has(id)))
    .map((feature) => feature.id)
}

/** Lote O: ações operacionais de Governança avançada executadas por usuários (nunca automáticas). */
export const GOVERNANCE_USER_ACTION_TYPES = ['RUN_GOVERNANCE_CHECK', 'RECALCULATE_RISK'] as const

/** Tabela contada para um módulo: delegate do Prisma, com filtro opcional. */
export type UsageSource = { model: string; label: string; where?: Record<string, unknown> }

export const MODULE_USAGE_SOURCES: Readonly<Partial<Record<CommercialModuleId, readonly UsageSource[]>>> = {
  comercial_crm: [
    { model: 'serviceQuote', label: 'orçamentos' },
    { model: 'referral', label: 'indicações' },
  ],
  gestao_servicos: [
    { model: 'serviceOrder', label: 'ordens de serviço' },
    { model: 'appointment', label: 'agendamentos' },
    // Ciclo da cobrança da OS (FI-1): só cobranças ligadas a uma OS.
    { model: 'charge', label: 'cobranças de OS', where: { serviceOrderId: { not: null } } },
  ],
  financeiro: [
    { model: 'expense', label: 'despesas' },
    { model: 'invoice', label: 'notas e faturas' },
    { model: 'launch', label: 'lançamentos' },
  ],
  estoque_produtos: [
    { model: 'inventoryProduct', label: 'produtos' },
    { model: 'stockMovement', label: 'movimentações de estoque' },
  ],
  compras_fornecedores: [
    { model: 'purchaseOrder', label: 'pedidos de compra' },
    { model: 'supplier', label: 'fornecedores' },
  ],
  vendas_pdv: [
    { model: 'salesOrder', label: 'pedidos de venda' },
    { model: 'posPayment', label: 'pagamentos no PDV' },
  ],
  gestao_fiscal: [{ model: 'fiscalDraft', label: 'rascunhos fiscais' }],
  // Todo cadastro cria a pessoa do administrador: sem o filtro, toda organização nova
  // pareceria usar Gestão de equipe. Conta só pessoas sem usuário ou com usuário não ADMIN.
  gestao_equipe: [
    { model: 'person', label: 'pessoas além dos administradores', where: { OR: [{ userId: null }, { user: { role: { not: 'ADMIN' } } }] } },
  ],
  // Só mensagens recebidas ou efetivamente enviadas: filas, falhas e cancelamentos
  // (por exemplo, lembretes automáticos sem provedor configurado) não são uso.
  whatsapp: [
    {
      model: 'whatsAppMessage',
      label: 'mensagens de WhatsApp recebidas ou entregues',
      where: { OR: [{ direction: 'INBOUND' }, { status: { in: ['SENT', 'DELIVERED', 'READ'] } }] },
    },
  ],
  // Lote O: só ações de usuário. Execuções automáticas (GovernanceRun do motor e do GovernanceRunJob, ações
  // corretivas criadas pelo motor) nunca contam: se o agendador for ligado, elas existiriam para toda
  // organização. Toda execução operacional exige um usuário (`requestedByUserId`, origem `dashboard`);
  // conta só a executada por um usuário.
  governanca_avancada: [
    {
      model: 'operationalActionExecution',
      label: 'verificações de governança e recálculos de risco executados por usuários',
      where: { actionType: { in: [...GOVERNANCE_USER_ACTION_TYPES] }, status: 'EXECUTED', executedByUserId: { not: null } },
    },
  ],
}

/**
 * Lote O: módulos medidos **em parte**. Contagem acima de zero prova uso; zero não prova ausência de uso,
 * porque parte do módulo (leituras) não deixa registro. Sem nenhum registro, a perda projetada é
 * classificada como **sem medida** (`lossesUnmeasured`), nunca como dormente ou sem uso.
 */
export const MODULE_USAGE_PARTIAL: Readonly<Partial<Record<CommercialModuleId, string>>> = {
  governanca_avancada: 'Leituras (painéis de governança, risco e ações corretivas) não deixam registro; só ações de usuário são contadas.',
}

/**
 * Módulos sem medida confiável de uso, com o motivo (aparecem no relatório como não medidos). Perda projetada
 * num deles é **sem medida** (`lossesUnmeasured`): ausência de medida não é ausência de uso.
 */
export const MODULE_USAGE_NOT_MEASURED: Readonly<Partial<Record<CommercialModuleId, string>>> = {
  inteligencia_empresarial: 'Telas só de leitura: não criam registros.',
  ecommerce: 'Módulo indisponível.',
}
