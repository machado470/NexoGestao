import { CustomersService } from './customers.service'
import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'
import { UpdateCustomerDto } from './dto/update-customer.dto'

const before = { id: 'customer-1', name: 'Cliente', phone: '5511999999999', email: 'old@example.com', notes: 'Nota anterior', cpfCnpj: '12345678901', address: 'Rua de teste', active: true, updatedAt: new Date('2026-11-08T12:00:00Z') }

describe('clearing optional customer fields', () => {
  it.each([
    [{ email: null }, { email: null }],
    [{ notes: null }, { notes: null }],
    [{ email: null, notes: null }, { email: null, notes: null }],
    [{ name: 'Nome atualizado' }, { name: 'Nome atualizado' }],
    [{ cpfCnpj: '529.982.247-25', address: '  Rua nova  ' }, { cpfCnpj: '52998224725', address: 'Rua nova' }],
    [{ cpfCnpj: null, address: null }, { cpfCnpj: null, address: null }],
    [{ cpfCnpj: '', address: '   ' }, { cpfCnpj: null, address: null }],
  ])('persists only the explicit patch %j', async (patch, expected) => {
    // F2 · Lote 10: a checagem de CPF/CNPJ duplicado também consulta clientes (sem duplicado aqui).
    const reads = [before, { ...before, ...expected }]
    const prisma: any = { customer: {
      findFirst: jest.fn().mockImplementation(async (args: any) => (args?.where?.cpfCnpj || args?.where?.NOT ? null : reads.shift())),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    } }
    const timeline = { log: jest.fn() }, audit = { log: jest.fn() }
    const service = new CustomersService(prisma, timeline as any, audit as any, {} as any, {} as any, {} as any, {} as any)
    const result = await service.update({ orgId: 'org-1', updatedBy: 'admin', personId: null, id: before.id, data: { ...patch, expectedUpdatedAt: before.updatedAt.toISOString() } })
    expect(prisma.customer.updateMany).toHaveBeenCalledWith({
      where: { id: before.id, orgId: 'org-1', updatedAt: before.updatedAt }, data: expected,
    })
    expect(result).toMatchObject({ ...before, ...expected })
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ metadata: expect.objectContaining({ patch: Object.fromEntries(Object.entries(expected).filter(([key]) => key !== 'cpfCnpj' && key !== 'address')), changedFields: Object.keys(expected) }) }))
  })

  it('accepts explicit null for optional fields at the API boundary', async () => {
    const dto = plainToInstance(UpdateCustomerDto, { email: null, notes: null, cpfCnpj: null, address: null }, { enableImplicitConversion: true })
    expect(await validate(dto, { whitelist: true, forbidNonWhitelisted: true })).toEqual([])
    expect(dto.email).toBeNull()
    expect(dto.notes).toBeNull()
    expect(dto.cpfCnpj).toBeNull()
    expect(dto.address).toBeNull()
  })

  it('rejects an invalid document before writing', async () => {
    const prisma: any = { customer: { findFirst: jest.fn().mockResolvedValue(before), updateMany: jest.fn() } }
    const service = new CustomersService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any)
    await expect(service.update({ orgId: 'org-1', updatedBy: 'admin', personId: null, id: before.id, data: { cpfCnpj: '123', expectedUpdatedAt: before.updatedAt.toISOString() } })).rejects.toThrow('CPF/CNPJ inválido')
    expect(prisma.customer.updateMany).not.toHaveBeenCalled()
  })
  it('rejects a document or address longer than the API contract', async () => {
    expect((await validate(plainToInstance(UpdateCustomerDto, { cpfCnpj: '1'.repeat(33), address: 'a'.repeat(241) }))).length).toBe(2)
  })

  it('still rejects a nonempty malformed email', async () => {
    expect((await validate(plainToInstance(UpdateCustomerDto, { email: 'invalid' }))).length).toBeGreaterThan(0)
  })
})
