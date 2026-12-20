import { BadRequestException } from '@nestjs/common'
import { FinancialReportsService, EXPORT_MAX_ROWS, decimal } from './financial-reports'
import { dayBoundsIn, localDateRange, localDateTime } from '../common/finance/receipt-ledger'

const service = (count = 0) => {
  const prisma = {
    organization: { findUnique: jest.fn().mockResolvedValue({ timezone: 'America/Sao_Paulo' }) },
    financialReceiptEntry: { count: jest.fn().mockResolvedValue(count), findMany: jest.fn().mockResolvedValue([]) },
    receiptSettlement: { count: jest.fn().mockResolvedValue(count), findMany: jest.fn().mockResolvedValue([]) },
    auditEvent: { create: jest.fn() },
  }
  return { reports: new FinancialReportsService(prisma as any), prisma }
}

describe('§31 financial reports', () => {
  it('formats cents as exact decimals (no binary-float artifacts), signed', () => {
    expect([decimal(0), decimal(5), decimal(30), decimal(12345), decimal(-50), decimal(-12345), decimal(Number.MAX_SAFE_INTEGER)]).toEqual([0, 0.05, 0.3, 123.45, -0.5, -123.45, 90071992547409.91])
    expect(decimal(10) + decimal(20)).toBeCloseTo(0.3)
  })

  it('requires a bounded period and refuses files above the row limit before reading the rows', async () => {
    const { reports, prisma } = service(EXPORT_MAX_ROWS + 1)
    await expect(reports.entriesCsv('org', 'u', {})).rejects.toBeInstanceOf(BadRequestException)
    await expect(reports.entriesCsv('org', 'u', { month: '2026-12' })).rejects.toThrow(/limite por arquivo/)
    await expect(reports.settlementsCsv('org', 'u', { from: '2026-12-01', to: '2026-12-31' })).rejects.toThrow(/limite por arquivo/)
    expect(prisma.financialReceiptEntry.findMany).not.toHaveBeenCalled()
    expect(prisma.auditEvent.create).not.toHaveBeenCalled()
  })

  it('an empty period still yields a valid file (BOM, header, CRLF) and is audited', async () => {
    const { reports, prisma } = service(0)
    const r = await reports.settlementsCsv('org', 'u', { month: '2026-11' })
    expect(r).toMatchObject({ filename: 'liquidacoes-2026-11.csv', rows: 0 })
    expect(r.csv.startsWith('﻿"Data da liquidação')).toBe(true)
    expect(r.csv.endsWith('\r\n')).toBe(true)
    expect(prisma.auditEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'FINANCIAL_LEDGER_EXPORTED', metadata: expect.objectContaining({ kind: 'settlements', rows: 0 }) }) }))
  })
})

describe('§31 local calendar helpers', () => {
  it('local day bounds follow the timezone (23 h and 25 h days on DST changes)', () => {
    const sp = dayBoundsIn(new Date('2026-12-02T02:30:00Z'), 'America/Sao_Paulo') // 23:30 of 01/12 in São Paulo
    expect([sp.start.toISOString(), sp.end.toISOString()]).toEqual(['2026-12-01T03:00:00.000Z', '2026-12-02T03:00:00.000Z'])
    const spring = dayBoundsIn(new Date('2026-03-08T12:00:00Z'), 'America/New_York')
    expect(spring.end.getTime() - spring.start.getTime()).toBe(23 * 3_600_000)
    const fall = dayBoundsIn(new Date('2026-11-01T12:00:00Z'), 'America/New_York')
    expect(fall.end.getTime() - fall.start.getTime()).toBe(25 * 3_600_000)
  })
  it('inclusive date ranges reject malformed, impossible or reversed dates', () => {
    expect(localDateRange('2026-12-01', '2026-12-31', 'America/Sao_Paulo')).toEqual({ start: new Date('2026-12-01T03:00:00Z'), end: new Date('2027-01-01T03:00:00Z'), days: 31 })
    for (const [a, b] of [['2026-02-30', '2026-03-01'], ['2026-12-02', '2026-12-01'], ['02/12/2026', '2026-12-03'], ['', '2026-12-01'], ['1999-12-31', '2000-01-01']]) expect(localDateRange(a, b, 'UTC')).toBeNull()
  })
  it('prints the wall clock of the organization', () => {
    expect(localDateTime(new Date('2026-12-01T02:30:05Z'), 'America/Sao_Paulo')).toBe('2026-11-30 23:30:05')
    expect(localDateTime(new Date('2026-12-01T02:30:05Z'), 'Asia/Tokyo')).toBe('2026-12-01 11:30:05')
  })
})
