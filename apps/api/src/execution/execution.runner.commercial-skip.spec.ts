import { ExecutionRunner } from './execution.runner'

/**
 * Lote L — lembrete/link de pagamento pulado pela porta comercial do WhatsApp (I-2, só em `enforce`).
 * Antes, o runner registrava sucesso (e receita recuperada) mesmo sem mensagem enfileirada; agora o
 * pulo vira um bloqueio esperado `commercial_module_not_included`, nunca sucesso nem falha.
 */
function build(finance: Record<string, jest.Mock>) {
  const prisma: any = {
    charge: { findFirst: jest.fn(async () => ({ id: 'charge-1', customer: { phone: '+5511999990000' } })) },
  }
  const runner = new ExecutionRunner(prisma, finance as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any)
  return { runner: runner as any, prisma }
}

const candidate = (actionId: string) => ({
  orgId: 'org-a', actionId, entityId: 'charge-1', entityType: 'CHARGE', decisionId: 'd-1', metadata: { amountCents: 5000 },
})
const context = { correlationId: 'c-1', intent: 'i', priority: 'medium' } as any

describe('ExecutionRunner: envio pulado por falta do módulo não é sucesso', () => {
  it('lembrete de cobrança vencida pulado (`skipped/commercial_module`) lança o motivo comercial', async () => {
    const sendPaymentReminderWhatsApp = jest.fn(async () => ({ status: 'skipped', reason: 'commercial_module' }))
    const { runner } = build({ sendPaymentReminderWhatsApp })
    await expect(runner.executeCandidate(candidate('action-send-overdue-charge-reminder'), context))
      .rejects.toThrow('commercial_module_not_included')
    expect(sendPaymentReminderWhatsApp).toHaveBeenCalledWith('charge-1')
  })

  it('link de pagamento pulado (`commercialSkipped`) lança o motivo comercial', async () => {
    const sendChargeWhatsApp = jest.fn(async () => ({ commercialSkipped: true, reason: 'commercial_module' }))
    const { runner } = build({ sendChargeWhatsApp })
    await expect(runner.executeCandidate(candidate('action-send-whatsapp-payment-link'), context))
      .rejects.toThrow('commercial_module_not_included')
  })

  it('envio enfileirado (OFF/SHADOW, caminho de hoje) continua sendo sucesso, com a receita do lembrete', async () => {
    const { runner } = build({
      sendPaymentReminderWhatsApp: jest.fn(async () => ({ id: 'msg-1', status: 'QUEUED' })),
      sendChargeWhatsApp: jest.fn(async () => ({ id: 'msg-2', status: 'QUEUED' })),
    })
    await expect(runner.executeCandidate(candidate('action-send-overdue-charge-reminder'), context))
      .resolves.toEqual({ outcome: 'success', revenueRecoveredCents: 5000 })
    await expect(runner.executeCandidate(candidate('action-send-whatsapp-payment-link'), context))
      .resolves.toEqual({ outcome: 'success' })
  })

  it('cobrança suspensa não envia, não conta como sucesso e é um bloqueio esperado', async () => {
    const skipped = jest.fn(async () => ({ status: 'skipped', reason: 'charge_suspended' }))
    const { runner } = build({ sendPaymentReminderWhatsApp: skipped, sendChargeWhatsApp: skipped })
    for (const [action, reason] of [
      ['action-send-overdue-charge-reminder', 'charge_not_eligible_for_overdue_reminder'],
      ['action-send-whatsapp-payment-link', 'charge_not_eligible_for_payment_link'],
    ]) {
      await expect(runner.executeCandidate(candidate(action), context)).rejects.toThrow(reason)
      expect(runner.mapExpectedReasonFromError(new Error(reason))).not.toBeNull()
    }
  })

  it('o motivo comercial é mapeado para bloqueio esperado (não falha inesperada)', () => {
    const { runner } = build({})
    expect(runner.mapExpectedReasonFromError(new Error('commercial_module_not_included'))).toBe('commercial_module_not_included')
    expect(runner.mapExpectedReasonFromError(new Error('boom'))).toBeNull()
  })
})
