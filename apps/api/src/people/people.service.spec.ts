import { BadRequestException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { AuditService } from '../audit/audit.service'
import { TimelineService } from '../timeline/timeline.service'
import { PeopleService } from './people.service'

const updatedAt = new Date('2026-05-30T12:00:00.000Z')
const mockPrisma: any = {
  person: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    updateMany: jest.fn(),
  },
  auditEvent: { create: jest.fn() },
}
const service = new PeopleService(
  mockPrisma as unknown as PrismaService,
  {} as AuditService,
  {} as TimelineService,
)

describe('PeopleService planned workload capacity', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockPrisma.person.findFirst.mockResolvedValue({ id: 'person-1', orgId: 'org-trusted', updatedAt, active: true, dailyServiceOrderCapacity: 7, dailyAppointmentCapacity: 4, workloadNotes: 'Externo' })
    mockPrisma.person.updateMany.mockResolvedValue({ count: 1 })
  })

  it('salva capacidade no update tenant-scoped', async () => {
    await service.updatePerson('person-1', 'org-trusted', {
      expectedUpdatedAt: updatedAt.toISOString(),
      dailyServiceOrderCapacity: 7,
      dailyAppointmentCapacity: 4,
      workloadNotes: 'Externo',
    })
    expect(mockPrisma.person.updateMany).toHaveBeenCalledWith({
      where: { id: 'person-1', orgId: 'org-trusted', updatedAt },
      data: expect.objectContaining({ dailyServiceOrderCapacity: 7, dailyAppointmentCapacity: 4, workloadNotes: 'Externo' }),
    })
  })

  it.each([-1, 0, 101])('rejeita capacidade fora do limite operacional: %s', async (dailyServiceOrderCapacity) => {
    await expect(service.updatePerson('person-1', 'org-trusted', { expectedUpdatedAt: updatedAt.toISOString(), dailyServiceOrderCapacity }))
      .rejects.toBeInstanceOf(BadRequestException)
    expect(mockPrisma.person.updateMany).not.toHaveBeenCalled()
  })

  it('mantém orgId autenticado na listagem', async () => {
    mockPrisma.person.findMany.mockResolvedValue([{ id: 'person-1', dailyServiceOrderCapacity: 7, dailyAppointmentCapacity: 4 }])
    await expect(service.listActiveByOrg('org-trusted')).resolves.toEqual([{ id: 'person-1', dailyServiceOrderCapacity: 7, dailyAppointmentCapacity: 4 }])
    expect(mockPrisma.person.findMany).toHaveBeenCalledWith({ where: { active: true, orgId: 'org-trusted' } })
  })
})

describe('PeopleService profile rules (CFG-01)', () => {
  const create = jest.fn()
  const people = new PeopleService(
    { person: { create } } as unknown as PrismaService,
    { log: jest.fn() } as unknown as AuditService,
    { log: jest.fn() } as unknown as TimelineService,
  )
  const add = (data: { name: string; role: string; email?: string }) => people.createPerson({ orgId: 'org', createdBy: 'admin', ...data })
  beforeEach(() => { create.mockReset().mockResolvedValue({ id: 'person-1' }) })

  it('grava a pessoa nova sem espaços sobrando', async () => {
    await add({ name: '  Ana  ', role: ' Técnica ', email: ' ana@cfg.test ' })
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ name: 'Ana', role: 'Técnica', email: 'ana@cfg.test' }) })
  })

  it.each([
    { name: '   ', role: 'Técnica' }, { name: 'Ana', role: '  ' }, { name: 'Ana', role: 'admin' }, { name: 'Ana', role: ' CONTRACTOR ' },
    { name: 'Ana', role: 'Técnica', email: 'sem-arroba' },
  ])('recusa na criação o mesmo que recusa na alteração (%j)', async data => {
    await expect(add(data)).rejects.toBeInstanceOf(BadRequestException)
    expect(create).not.toHaveBeenCalled()
  })

  it('valor antigo fora da regra não impede mudar outro campo', async () => {
    mockPrisma.$transaction = jest.fn(work => work(mockPrisma))
    mockPrisma.person.findFirst.mockResolvedValue({ id: 'person-1', updatedAt, active: true, name: 'Ana', role: 'STAFF', email: 'antigo', user: null })
    mockPrisma.person.updateMany.mockResolvedValue({ count: 1 })
    const save = (data: object) => service.updatePerson('person-1', 'org', { expectedUpdatedAt: updatedAt.toISOString(), ...data })
    await save({ name: 'Ana Maria', role: 'STAFF', email: 'antigo' })
    expect(mockPrisma.person.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ name: 'Ana Maria' }) }))
    await expect(save({ role: 'MANAGER' })).rejects.toBeInstanceOf(BadRequestException)
    await expect(save({ email: 'novo-invalido' })).rejects.toBeInstanceOf(BadRequestException)
  })
})
