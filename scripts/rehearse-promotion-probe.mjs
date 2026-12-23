// Executado dentro do contêiner da API pelo ensaio de promoção. Só dados sintéticos e localhost.
const base = 'http://localhost:3000/v1'
const unwrap = (body) => {
  let value = body
  while (value && typeof value === 'object' && !Array.isArray(value) && 'data' in value && ('success' in value || 'ok' in value)) value = value.data
  return value
}
async function call(method, path, { token, body, expect = [200, 201] } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  if (!expect.includes(response.status)) throw new Error(`${method} ${path.split('?')[0]}: ${response.status} ${text.slice(0, 300)}`)
  return unwrap(text ? JSON.parse(text) : null)
}
const tokenOf = (session) => {
  const token = session?.token ?? session?.accessToken ?? session?.access_token
  if (!token) throw new Error(`sessão sem token: ${Object.keys(session ?? {})}`)
  return token
}
const password = 'senha-sintetica-123'
const login = async (email) => tokenOf(await call('POST', '/auth/login', { body: { email, password } }))

async function write(label) {
  const run = `${label}-${Date.now()}`
  const company = async (name) => {
    const email = `${name}-${run}@example.invalid`
    await call('POST', '/auth/register', { body: { orgName: `${name} ${run}`, adminName: 'Pessoa Sintética', email, password } })
    return { email, token: await login(email) }
  }
  const a = await company('a')
  const b = await company('b')
  const customer = await call('POST', '/customers', { token: a.token, body: { name: `Cliente ${run}`, phone: '11900000000' } })
  const charge = await call('POST', '/finance/charges', { token: a.token, body: { customerId: customer.id, amountCents: 15000, dueDate: new Date(Date.now() + 864e5).toISOString() } })
  const chargeId = charge.id ?? charge.charge?.id
  // Até a versão de produção, valor diferente do total era recusado (400). Com pagamentos parciais (F2 · Lote 7.1,
  // aprovados em 22/12/2026), uma parte do saldo é aceita e o restante quita; nas duas, nada passa do saldo.
  const part = await fetch(`${base}/finance/charges/${chargeId}/pay`, { method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${a.token}` },
    body: JSON.stringify({ method: 'PIX', amountCents: 150 }) })
  if (![200, 201, 400].includes(part.status)) throw new Error(`pagamento parcial: ${part.status} ${(await part.text()).slice(0, 200)}`)
  const rest = part.status === 400 ? 15000 : 14850
  await call('POST', `/finance/charges/${chargeId}/pay`, { token: a.token, body: { method: 'PIX', amountCents: 15001 - (15000 - rest) }, expect: [400] })
  await call('POST', `/finance/charges/${chargeId}/pay`, { token: a.token, body: { method: 'PIX', amountCents: rest } })
  await call('GET', `/customers/${customer.id}`, { token: b.token, expect: [403, 404] })
  await call('GET', `/finance/charges/${chargeId}`, { token: b.token, expect: [403, 404] })
  await call('GET', '/customers', { expect: [401] })
  return { email: a.email, other: b.email, customerId: customer.id, chargeId }
}
async function verify(state) {
  const token = await login(state.email)
  const customer = await call('GET', `/customers/${state.customerId}`, { token })
  if ((customer.id ?? customer.customer?.id) !== state.customerId) throw new Error('cliente divergente')
  const found = await call('GET', `/finance/charges/${state.chargeId}`, { token })
  const charge = found.charge ?? found
  if (charge.status !== 'PAID' || charge.amountCents !== 15000) throw new Error('cobrança divergente')
  await call('GET', `/customers/${state.customerId}`, { token: await login(state.other), expect: [403, 404] })
  return { ok: true }
}
const [mode, value] = process.argv.slice(2)
console.log(JSON.stringify(mode === 'escrever' ? await write(value) : await verify(JSON.parse(value))))
