#!/usr/bin/env node
/**
 * Nexo Modular (MOD-02b) — conferência SOMENTE LEITURA dos preços dos planos.
 *
 * Compara Plan.priceCents (banco) com os preços Stripe configurados em
 * STRIPE_PRICE_STARTER/PRO/BUSINESS. Não escreve no banco nem na Stripe.
 * Recusa chave live: use apenas chave de teste (sk_test_ / rk_test_).
 *
 * Uso (homologação):
 *   DATABASE_URL=... STRIPE_SECRET_KEY=sk_test_... \
 *   STRIPE_PRICE_STARTER=price_... STRIPE_PRICE_PRO=price_... STRIPE_PRICE_BUSINESS=price_... \
 *   node scripts/commercial/verify-plan-prices.mjs
 *
 * Saída: tabela por plano e código 1 se houver divergência ou leitura impossível.
 */
import process from 'node:process'
import { PrismaClient } from '@prisma/client'

const key = (process.env.STRIPE_SECRET_KEY ?? '').trim()
if (key && !/^(sk|rk)_test_/.test(key)) {
  console.error('[precos] Chave Stripe não é de teste. Conferência recusada.')
  process.exit(2)
}
if (!process.env.DATABASE_URL) {
  console.error('[precos] DATABASE_URL ausente.')
  process.exit(2)
}

const prisma = new PrismaClient()
const priceIds = {
  STARTER: process.env.STRIPE_PRICE_STARTER?.trim(),
  PRO: process.env.STRIPE_PRICE_PRO?.trim(),
  BUSINESS: process.env.STRIPE_PRICE_BUSINESS?.trim(),
}

async function stripePrice(id) {
  const response = await fetch(`https://api.stripe.com/v1/prices/${encodeURIComponent(id)}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${key}` },
  })
  if (!response.ok) return { error: `HTTP ${response.status}` }
  const price = await response.json()
  return { amount: price.unit_amount, currency: price.currency, active: price.active, livemode: price.livemode }
}

async function main() {
  const plans = await prisma.plan.findMany({ orderBy: { priceCents: 'asc' } })
  const snapshots = await prisma.$queryRawUnsafe(
    `SELECT to_regclass('public."SubscriptionCommercialSnapshot"') IS NOT NULL AS "exists"`,
  )
  let divergent = false
  const rows = []
  for (const plan of plans) {
    const row = { plano: plan.name, banco: plan.priceCents, stripe: '-', situacao: 'sem preço Stripe (gratuito ou não configurado)' }
    const id = priceIds[plan.name]
    if (id && key) {
      const price = await stripePrice(id)
      if (price.error) {
        row.stripe = price.error
        row.situacao = 'leitura impossível'
        divergent = true
      } else {
        row.stripe = `${price.amount} ${price.currency}${price.active ? '' : ' (inativo)'}${price.livemode ? ' LIVE' : ''}`
        const ok = price.amount === plan.priceCents && price.currency === 'brl' && price.active && !price.livemode
        row.situacao = ok ? 'confere' : 'DIVERGENTE — checkout bloqueado pela proteção de preço'
        divergent ||= !ok
      }
    } else if (id && !key) {
      row.situacao = 'STRIPE_SECRET_KEY ausente'
    }
    rows.push(row)
  }
  console.table(rows)
  console.log(`[precos] Histórico/snapshots MOD-02b presentes: ${snapshots?.[0]?.exists ? 'sim' : 'não (migração ainda não aplicada)'}`)
  process.exitCode = divergent ? 1 : 0
}

main()
  .catch(error => {
    console.error('[precos] Falha:', error instanceof Error ? error.message : error)
    process.exitCode = 2
  })
  .finally(() => prisma.$disconnect())
