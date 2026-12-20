import { readFileSync, readdirSync, statSync } from 'fs'
import { join, relative } from 'path'
import { CommercialModule } from '../../commercial/commercial.module'
import {
  COMMERCIAL_ENFORCEMENT_STAGE,
  COMMERCIAL_ENFORCEMENT_STAGE_CODE,
  COMMERCIAL_STAGE_ENVIRONMENTS,
  COMMERCIAL_STAGE_RESOLUTION,
  effectiveCommercialStage,
} from './commercial-entitlements'

/**
 * Lote O — proteção efetiva contra levar o estágio `shadow` (ou `enforce`) à produção. Homologação e
 * produção recebem o mesmo código; o estágio pedido só vale num ambiente da lista, por nome e id.
 */
const PRODUCTION = { RAILWAY_ENVIRONMENT_NAME: 'production', RAILWAY_ENVIRONMENT_ID: '10455d4b-ca08-42dc-b3d6-34c519e1ea30' }
const HOMOLOGACAO = { RAILWAY_ENVIRONMENT_NAME: 'homologacao', RAILWAY_ENVIRONMENT_ID: '0fc45621-e49d-412b-a292-100c4f5f4985' }

describe('Lote O: estágio comercial por ambiente', () => {
  it('hoje: pedido off, efetivo off, sem bloqueio', () => {
    expect(COMMERCIAL_ENFORCEMENT_STAGE_CODE).toBe('off')
    expect(COMMERCIAL_ENFORCEMENT_STAGE).toBe('off')
    expect(COMMERCIAL_STAGE_RESOLUTION).toMatchObject({ requested: 'off', stage: 'off', blocked: null })
  })

  it('shadow pedido: vale só na homologação (nome e id); produção e qualquer outro ambiente ficam em off', () => {
    expect(effectiveCommercialStage('shadow', HOMOLOGACAO)).toEqual({ requested: 'shadow', stage: 'shadow', environment: 'homologacao', blocked: null })
    expect(effectiveCommercialStage('shadow', PRODUCTION)).toEqual({ requested: 'shadow', stage: 'off', environment: 'production', blocked: 'environment_not_allowed' })
    // Nome certo com id de outro ambiente (ou o inverso) não basta.
    expect(effectiveCommercialStage('shadow', { ...HOMOLOGACAO, RAILWAY_ENVIRONMENT_ID: PRODUCTION.RAILWAY_ENVIRONMENT_ID }).stage).toBe('off')
    expect(effectiveCommercialStage('shadow', { ...PRODUCTION, RAILWAY_ENVIRONMENT_ID: HOMOLOGACAO.RAILWAY_ENVIRONMENT_ID }).stage).toBe('off')
    expect(effectiveCommercialStage('shadow', { RAILWAY_ENVIRONMENT_NAME: ' homologacao ', RAILWAY_ENVIRONMENT_ID: HOMOLOGACAO.RAILWAY_ENVIRONMENT_ID }).stage).toBe('shadow')
    expect(effectiveCommercialStage('shadow', { RAILWAY_ENVIRONMENT_NAME: 'Homologacao', RAILWAY_ENVIRONMENT_ID: HOMOLOGACAO.RAILWAY_ENVIRONMENT_ID }).stage).toBe('off')
    // Local, CI, teste: sem ambiente da Railway → off.
    expect(effectiveCommercialStage('shadow', {})).toMatchObject({ stage: 'off', blocked: 'environment_unknown' })
    expect(effectiveCommercialStage('shadow', { RAILWAY_ENVIRONMENT_NAME: 'homologacao' })).toMatchObject({ stage: 'off', blocked: 'environment_unknown' })
  })

  it('enforce não vale em ambiente nenhum (lista vazia até autorização própria)', () => {
    for (const env of [PRODUCTION, HOMOLOGACAO, {}]) expect(effectiveCommercialStage('enforce', env).stage).toBe('off')
    expect(COMMERCIAL_STAGE_ENVIRONMENTS.enforce).toEqual([])
  })

  it('a produção nunca está na lista, em estágio nenhum (por nome ou id)', () => {
    for (const entries of Object.values(COMMERCIAL_STAGE_ENVIRONMENTS)) {
      for (const entry of entries) {
        expect(entry.name).not.toMatch(/prod/i)
        expect(entry.id).not.toBe(PRODUCTION.RAILWAY_ENVIRONMENT_ID)
      }
    }
    expect(COMMERCIAL_STAGE_ENVIRONMENTS.shadow).toEqual([{ name: 'homologacao', id: HOMOLOGACAO.RAILWAY_ENVIRONMENT_ID }])
  })

  it('o estágio só vem do código filtrado pelo ambiente: nenhuma variável de estágio é lida', () => {
    const root = join(__dirname, '..', '..')
    const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) return files(path)
      return /\.ts$/.test(name) && !/\.(spec|test|d)\.ts$/.test(name) ? [path] : []
    })
    const offenders = files(root).filter((file) => /process\.env\.\w*(STAGE|ENFORCEMENT)\w*/.test(readFileSync(file, 'utf8'))).map((file) => relative(root, file))
    expect(offenders).toEqual([])
    const source = readFileSync(join(__dirname, 'commercial-entitlements.ts'), 'utf8')
    expect(source).toMatch(/export const COMMERCIAL_ENFORCEMENT_STAGE: CommercialEnforcementStage = COMMERCIAL_STAGE_RESOLUTION\.stage/)
  })

  it('linha de boot: log normal quando vale; erro quando o ambiente bloqueia o pedido', () => {
    expect(CommercialModule.describeStage()).toEqual({ level: 'log', line: expect.stringContaining('"requested":"off","effective":"off"') })
    const blocked = CommercialModule.describeStage(effectiveCommercialStage('shadow', PRODUCTION))
    expect(blocked.level).toBe('error')
    expect(JSON.parse(blocked.line)).toEqual({ event: 'commercial.stage', requested: 'shadow', effective: 'off', environment: 'production', blocked: 'environment_not_allowed' })
  })
})
