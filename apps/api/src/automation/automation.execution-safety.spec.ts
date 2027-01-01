import { ServiceUnavailableException } from '@nestjs/common'
import { AutomationService } from './automation.service'

describe('Automation execution safety while the engine is unavailable', () => {
  it.each(['CREATE_CHARGE', 'SEND_WHATSAPP_MESSAGE', 'CREATE_NOTIFICATION', 'UPDATE_RISK'])('fails %s explicitly without creating another job', async type => {
    const queue = { addJob: jest.fn() }
    const service = new AutomationService({} as any, {} as any, {} as any, {} as any, queue as any, {} as any, {} as any)
    await expect(service.executeActionJob({ orgId: 'org', action: { type }, payload: {} })).rejects.toBeInstanceOf(ServiceUnavailableException)
    expect(queue.addJob).not.toHaveBeenCalled()
    // Criar regra não pode responder sucesso sem gravar nada.
    await expect(service.createRule('org', 'admin', { name: 'Regra', trigger: 'SERVICE_ORDER_DONE', actionSet: [{ type }] } as any)).rejects.toBeInstanceOf(ServiceUnavailableException)
    // Nem responder "zero regras" como se tivesse avaliado alguma.
    await expect(service.executeTrigger({ orgId: 'org', trigger: 'test', payload: {} })).rejects.toBeInstanceOf(ServiceUnavailableException)
  })
})
