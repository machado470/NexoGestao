import { OperationalSignalsService } from './operational-signals.service'

describe('OperationalSignalsService', () => {
  const orgId = 'org-1'
  const diagnostics = {
    runForOrg: jest.fn().mockResolvedValue({
      findings: [
        { id: 'CHARGE_PAID_WITHOUT_PAYMENT:c1', severity: 'CRITICAL', area: 'FINANCE', code: 'CHARGE_PAID_WITHOUT_PAYMENT', title: 'Cobrança paga sem pagamento', description: 'x', entityType: 'Charge', entityId: 'c1', detectedAt: '2026-05-20T00:00:00.000Z', suggestedAction: 'Revisar' },
      ],
    }),
  }
  const prisma: any = {
    charge: { findMany: jest.fn().mockResolvedValue([{ id: 'c2', customerId: 'cust-1', amountCents: 600000, dueDate: new Date('2026-04-01T00:00:00.000Z'), updatedAt: new Date('2026-05-20T00:00:00.000Z') }]) },
    whatsAppMessage: { findMany: jest.fn().mockResolvedValue([{ id: 'm1', customerId: 'cust-1', updatedAt: new Date('2026-05-20T00:00:00.000Z'), errorCode: 'TIMEOUT' }]) },
  }

  it('transforma diagnostic critical e calcula prioridade', async () => {
    const service = new OperationalSignalsService(prisma, diagnostics as any)
    const result = await service.listForOrg(orgId, 20)
    expect(result.signals[0].severity).toBe('CRITICAL')
    expect(result.signals[0].priorityScore).toBeGreaterThanOrEqual(100)
  })

  it('ordena por prioridade e limita resultados', async () => {
    const service = new OperationalSignalsService(prisma, diagnostics as any)
    const result = await service.listForOrg(orgId, 1)
    expect(result.signals).toHaveLength(1)
  })

  it('retorna next best action específica', async () => {
    const service = new OperationalSignalsService(prisma, diagnostics as any)
    const result = await service.getNextBestAction(orgId)
    expect(result?.actionType).toBeTruthy()
    expect(result?.entityId).toBeTruthy()
    expect(result?.routeHint).not.toContain('/internal/')
    expect(result?.source).toBeTruthy()
    expect(result?.detectedAt).toBeTruthy()
  })

  it('retorna null quando nenhuma ação real existe', async () => {
    const emptyPrisma = {
      charge: { findMany: jest.fn().mockResolvedValue([]) },
      whatsAppMessage: { findMany: jest.fn().mockResolvedValue([]) },
    }
    const emptyDiagnostics = { runForOrg: jest.fn().mockResolvedValue({ findings: [] }) }
    await expect(
      new OperationalSignalsService(emptyPrisma as any, emptyDiagnostics as any)
        .getNextBestAction('org-empty'),
    ).resolves.toBeNull()
  })

  it('isola todas as consultas e sinais pelo tenant autenticado', async () => {
    const service = new OperationalSignalsService(prisma, diagnostics as any)
    const result = await service.listForOrg('org-a', 20)
    expect(diagnostics.runForOrg).toHaveBeenLastCalledWith('org-a', 100)
    expect(prisma.charge.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ orgId: 'org-a' }) }),
    )
    expect(prisma.whatsAppMessage.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ orgId: 'org-a' }) }),
    )
    expect(result.signals.every((signal: any) => signal.orgId === 'org-a')).toBe(true)
  })

  it('não retorna dados sensíveis', async () => {
    const service = new OperationalSignalsService(prisma, diagnostics as any)
    const result = await service.listForOrg(orgId, 20)
    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain('phone')
    expect(serialized).not.toContain('content')
    expect(serialized).not.toContain('token')
  })

  // §33 — STAFF/VIEWER: no financial signal (charges, ledger, settlements, POS refunds) nor its amounts.
  it('omite sinais financeiros quando o escopo não inclui finanças', async () => {
    const mixed = {
      runForOrg: jest.fn().mockResolvedValue({
        findings: [
          { id: 'f1', severity: 'CRITICAL', area: 'FINANCE', code: 'LEDGER_RECONCILIATION_DIVERGED', title: 'x', description: 'x', entityType: 'FinancialLedgerSetting', entityId: 'org-1', detectedAt: '2026-05-20T00:00:00.000Z', suggestedAction: 'x', metadata: { amountCents: 1 } },
          { id: 'f2', severity: 'WARNING', area: 'FINANCE', code: 'POS_REFUNDS_PENDING', title: 'x', description: 'x', entityType: 'PosRefund', entityId: 'r1', detectedAt: '2026-05-20T00:00:00.000Z', suggestedAction: 'x', metadata: {} },
          { id: 'o1', severity: 'WARNING', area: 'SERVICE_ORDER', code: 'SERVICE_ORDER_STUCK', title: 'OS parada', description: 'x', entityType: 'ServiceOrder', entityId: 'so1', detectedAt: '2026-05-20T00:00:00.000Z', suggestedAction: 'x', metadata: {} },
        ],
      }),
    }
    const service = new OperationalSignalsService(prisma, mixed as any)
    const full = await service.listForOrg(orgId, 50)
    expect(full.signals.some((x) => x.area === 'FINANCE')).toBe(true)
    const limited = await service.listForOrg(orgId, 50, { finance: false })
    expect(limited.signals.map((x) => x.area).sort()).toEqual(['SERVICE_ORDER', 'WHATSAPP'])
    expect(limited.totalSignals).toBe(2)
    expect(JSON.stringify(limited)).not.toContain('amountCents')
    const best = await service.getNextBestAction(orgId, { finance: false })
    expect(['/whatsapp', '/service-orders?id=so1']).toContain(best?.routeHint)
    expect(OperationalSignalsService.isFinancial(full.signals.find((x) => x.chargeId)!)).toBe(true)
  })
})
