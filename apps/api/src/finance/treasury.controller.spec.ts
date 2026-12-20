import { ForbiddenException } from '@nestjs/common'
import { TreasuryController, treasuryPage } from './treasury.controller'
import { TreasuryService } from './treasury.service'
import { CommercialPolicyService } from '../common/commercial/commercial-policy.service'
import { controllerRoutes } from '../auth/permissions-inventory'
import { classifyRoutePath } from '../common/commercial/commercial-entitlements'

describe('Treasury HTTP boundary (V9 lote 4)', () => {
  const overview = jest.fn()
  const service = { overview, sourceReview: jest.fn(), cashFlow: jest.fn(), createAccount: jest.fn(), createPayables: jest.fn(), transfer: jest.fn(), payPayable: jest.fn(), reverseMovement: jest.fn() }
  const commercial = { lockMeterInTransaction: jest.fn(), assertMeterInTransaction: jest.fn() }
  const controller = new TreasuryController(service as unknown as TreasuryService, commercial as unknown as CommercialPolicyService)

  beforeEach(()=>jest.clearAllMocks())

  it('exposes only protected finance routes', () => {
    const routes = controllerRoutes(TreasuryController as any)
    expect(routes).toHaveLength(8)
    for (const r of routes) {
      expect(r.authenticated).toBe(true)
      expect(r.roles).toEqual(r.path.endsWith('/reversals') ? ['ADMIN'] : ['ADMIN','MANAGER'])
      expect(r.guards).toEqual(expect.arrayContaining(['JwtAuthGuard','RolesGuard','OperationalStateGuard']))
      expect(classifyRoutePath(r.path)).toBe('financeiro')
    }
  })

  it('reads only the authenticated tenant, with no caller-supplied tenant override', async () => {
    overview.mockResolvedValue({accounts:{items:[]},payables:{items:[]},movements:{items:[]}})
    await expect(controller.overview('tenant-a',{sub:'actor-a'},'2',undefined,'3')).resolves.toMatchObject({writesEnabled:false})
    expect(overview).toHaveBeenCalledWith({orgId:'tenant-a',actorUserId:'actor-a'},{accountPage:2,payablePage:1,movementPage:3})
    await expect(controller.overview('',{sub:'actor-a'})).rejects.toThrow()
    await expect(controller.overview('tenant-a',{})).rejects.toThrow()
  })

  it('scopes source review to authenticated actor and validated pages',()=>{
    controller.sources('tenant-a',{sub:'actor-a'},'2','3')
    expect(service.sourceReview).toHaveBeenCalledWith({orgId:'tenant-a',actorUserId:'actor-a'},{receiptPage:2,expensePage:3})
    expect(()=>controller.sources('tenant-a',{sub:'actor-a'},'0')).toThrow()
    expect(()=>controller.sources('tenant-a',{})).toThrow()
  })

  it('scopes cash flow to session and rejects invalid periods',()=>{
    controller.cashFlow('tenant-a',{sub:'actor-a'},'BRL',undefined,'90','60')
    expect(service.cashFlow).toHaveBeenCalledWith({orgId:'tenant-a',actorUserId:'actor-a'},{currency:'BRL',accountId:undefined,historyDays:90,forecastDays:60})
    expect(()=>controller.cashFlow('tenant-a',{sub:'actor-a'},undefined,undefined,'1e2')).toThrow()
    expect(()=>controller.cashFlow('tenant-a',{})).toThrow()
  })

  it('rejects invalid pages and does not turn them into a default query',()=>{
    for (const page of ['0','-1','1.1','1e2','100001','NaN','01','']) expect(()=>treasuryPage(page)).toThrow()
    expect(treasuryPage()).toBe(1)
    expect(treasuryPage('100000')).toBe(100000)
  })

  it('rejects every direct write even with valid actor permissions until activation is reviewed',()=>{
    for (const call of [
      ()=>controller.createAccount({} as any,'tenant-a',{sub:'actor-a'}),()=>controller.createPayables({} as any,'tenant-a',{sub:'actor-a'}),
      ()=>controller.transfer({} as any,'tenant-a',{sub:'actor-a'}),()=>controller.payPayable({} as any,'tenant-a',{sub:'actor-a'}),()=>controller.reverseMovement({} as any,'tenant-a',{sub:'actor-a'}),
    ]) expect(call).toThrow(ForbiddenException)
    expect(service.createAccount).not.toHaveBeenCalled()
    expect(service.createPayables).not.toHaveBeenCalled()
    expect(service.transfer).not.toHaveBeenCalled()
    expect(service.payPayable).not.toHaveBeenCalled()
    expect(service.reverseMovement).not.toHaveBeenCalled()
    expect(commercial.lockMeterInTransaction).not.toHaveBeenCalled()
    expect(commercial.assertMeterInTransaction).not.toHaveBeenCalled()
  })
})
