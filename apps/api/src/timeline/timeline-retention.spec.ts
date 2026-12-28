import { classifyTimelineEvent } from './timeline-retention'
import { CANONICAL_TIMELINE_EVENTS, LEGACY_TIMELINE_EVENT_ALIASES } from './timeline-events'

describe('Classificação da Timeline para retenção', () => {
  it('separa o ruído do executor do que ele de fato fez', () => {
    expect(classifyTimelineEvent('EXECUTION_EVENT', 'EXECUTION_BLOCKED')).toBe('TECNICO')
    expect(classifyTimelineEvent('EXECUTION_BLOCKED')).toBe('TECNICO')
    expect(classifyTimelineEvent('EXECUTION_EVENT', 'EXECUTION_STARTED')).toBe('ESTADO')
    expect(classifyTimelineEvent('EXECUTION_EVENT', 'AUTH_BLOCKED_EXECUTION')).toBe('EVIDENCIA')
  })

  it('protege dinheiro pelo tipo do evento, mesmo sem vínculo com a cobrança', () => {
    for (const action of ['PAYMENT_RECEIVED', 'PAYMENT_DISPUTE_OPENED', 'EXPENSE_CREATED', 'CHARGES_EXPORTED', 'COLLECTION_PRIORITY_CHANGED', 'SERVICE_ORDER_CHARGE_CREATED', 'PAY_CHARGE_RESULT']) {
      expect(classifyTimelineEvent(action)).toBe('EVIDENCIA')
    }
    expect(classifyTimelineEvent('CUSTOMER_UPDATED', null, true)).toBe('EVIDENCIA')
  })

  it('protege o estado que o sistema ainda consulta', () => {
    for (const action of ['OPERATIONAL_STATE_CHANGED', 'RISK_UPDATED', 'MESSAGE_RECEIVED', 'PAYMENT_LINK_SENT', 'APPOINTMENT_REMINDER_SENT', 'EXECUTION_CONFIG_CHANGED', 'SERVICE_ORDER_COMPLETED']) {
      expect(['ESTADO', 'EVIDENCIA']).toContain(classifyTimelineEvent(action))
    }
  })

  it('evento desconhecido não tem classe; todos os conhecidos têm', () => {
    expect(classifyTimelineEvent('EVENTO_NOVO')).toBeNull()
    expect(classifyTimelineEvent('EXECUTION_EVENT', 'TIPO_NOVO')).toBeNull()
    expect(classifyTimelineEvent('EXECUTION_EVENT', null)).toBeNull()
    for (const action of [...CANONICAL_TIMELINE_EVENTS, ...Object.keys(LEGACY_TIMELINE_EVENT_ALIASES)]) {
      expect([action, classifyTimelineEvent(action)]).not.toEqual([action, null])
    }
  })
})
