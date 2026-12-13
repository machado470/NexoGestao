import { NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { AgendaAvailabilityService } from './agenda-availability.service'

describe('AgendaAvailabilityService tenant and completeness boundary', () => {
  const tx = {
    organization: { findUnique: jest.fn() },
    person: { findFirst: jest.fn() },
    appointment: { findMany: jest.fn() },
    personAvailabilityException: { findMany: jest.fn() },
  }
  const prisma = { $transaction: jest.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)) }
  const service = new AgendaAvailabilityService(prisma as unknown as PrismaService)
  const schedule = {version:1,days:Array.from({length:7},(_,i)=>({weekday:i+1,intervals:[{startMinute:480,endMinute:720}]}))}
  beforeEach(() => {
    jest.clearAllMocks()
    tx.organization.findUnique.mockResolvedValue({timezone:'America/Sao_Paulo'})
    tx.person.findFirst.mockResolvedValue({id:'p1',active:true,weeklyWorkSchedule:schedule})
    tx.appointment.findMany.mockResolvedValue([])
    tx.personAvailabilityException.findMany.mockResolvedValue([])
  })
  it('queries complete overlapping intervals in a single repeatable-read snapshot', async () => {
    const result = await service.getDay('org-a','p1','2026-12-14')
    expect(result).toMatchObject({personId:'p1',status:'READY',metrics:{plannedMinutes:240,freeMinutes:240}})
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function),{isolationLevel:'RepeatableRead'})
    expect(tx.person.findFirst).toHaveBeenCalledWith(expect.objectContaining({where:{id:'p1',orgId:'org-a'}}))
    const overlap = {startsAt:{lt:new Date('2026-12-15T03:00:00Z')},endsAt:{gt:new Date('2026-12-14T03:00:00Z')}}
    expect(tx.appointment.findMany).toHaveBeenCalledWith({where:{orgId:'org-a',assignedToPersonId:'p1',status:{not:'CANCELED'},...overlap},select:{startsAt:true,endsAt:true},take:10001})
    expect(tx.personAvailabilityException.findMany).toHaveBeenCalledWith({where:{orgId:'org-a',personId:'p1',...overlap},select:{startsAt:true,endsAt:true},take:10001})
  })
  it('rejects foreign persons before any interval query', async () => {
    tx.person.findFirst.mockResolvedValue(null)
    await expect(service.getDay('org-a','foreign','2026-12-14')).rejects.toBeInstanceOf(NotFoundException)
    expect(tx.appointment.findMany).not.toHaveBeenCalled()
    expect(tx.personAvailabilityException.findMany).not.toHaveBeenCalled()
  })
  it('fails rather than reporting free time from a truncated read', async () => {
    tx.appointment.findMany.mockResolvedValue(Array(10001).fill({}))
    await expect(service.getDay('org-a','p1','2026-12-14')).rejects.toBeInstanceOf(ServiceUnavailableException)
  })
  it('does not query appointments for unconfigured schedules', async () => {
    tx.person.findFirst.mockResolvedValue({id:'p1',active:true,weeklyWorkSchedule:null})
    expect(await service.getDay('org-a','p1','2026-12-14')).toMatchObject({status:'UNCONFIGURED',metrics:null,free:[]})
    expect(tx.appointment.findMany).not.toHaveBeenCalled()
  })
})
