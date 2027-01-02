// Executado dentro do contêiner da Web pelo ensaio de promoção: entra com cada papel e chama, pelo
// mesmo caminho do navegador, as consultas que as páginas fazem ao abrir. Só dados sintéticos.
const [mode, ...args] = process.argv.slice(2)
const base = `http://localhost:${process.env.PORT || 3010}/api/trpc/`
const password = 'senha-sintetica-123'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
// Consultas sem parâmetro que existem na versão de partida. `dashboard.*` e `finance.*` sustentam V5 e V9.
const QUERIES = `appointments.list appointments.page billing.availability billing.catalog billing.limits billing.plans billing.status commerce.catalogPhotoEnabled commerce.exportProducts commerce.fiscalDrafts commerce.movements commerce.pickingQueue commerce.productBrands commerce.productCategories commerce.salesMonitor commerce.stockAdjustments customers.operationalSummary dashboard.alerts dashboard.executivePipeline dashboard.kpis dashboard.nextBestAction dashboard.notificationCenter.list dashboard.notificationCenter.unreadCount dashboard.operationalSignals dashboard.operationalState dashboard.status executions.mode expenses.summary finance.charges.list finance.charges.receivedByOrigin finance.charges.stats finance.operationalQueue governance.autoScore governance.latestRun governance.operationalState governance.runs governance.status governance.summary integrations.readiness invites.members launches.list launches.summary ledger.alerts ledger.kpiSource ledger.monitor ledger.reportRuns ledger.reportSchedule onboarding.status operations.diagnostics operations.dlq operations.incidents operations.queues operations.summary operations.tenantSummary people.assignees people.list people.operationalSummary people.statsLinked pos.currentSession referrals.getBalance referrals.list referrals.summary session.me settings.administrativeSummary settings.displayPreferences settings.get whatsapp.conversations whatsapp.health whatsapp.listConversations whatsapp.listExecutionHistory whatsapp.listPendingApprovals whatsapp.webhookDlqStats`.split(' ')

// O servidor web só atende quem diz em qual sessão está; versões anteriores ignoram o cabeçalho.
const views = new Map()

async function call(path, { cookie, input, mutation } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(base + path, {
      method: mutation ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(views.has(cookie) ? { 'x-session-view': views.get(cookie) } : {}) },
      ...(mutation ? { body: JSON.stringify({ json: input }) } : {}),
    })
    const text = await response.text()
    // O limite de requisições também vale aqui; espera a janela em vez de confundir com defeito.
    if (response.status === 429 && attempt < 8) { await sleep(10_000); continue }
    return { status: response.status, text, cookies: response.headers.getSetCookie() }
  }
}
async function login(email) {
  const result = await call('auth.login', { mutation: true, input: { email, password } })
  if (result.status !== 200) throw new Error(`entrada: ${result.status} ${result.text.slice(0, 200)}`)
  const cookie = result.cookies.map((value) => value.split(';')[0]).join('; ')
  const view = JSON.parse((await call('session.me', { cookie })).text).result?.data?.json?.sessionView
  if (view) views.set(cookie, view)
  return cookie
}
const unwrap = (text) => JSON.parse(text).result.data.json
async function must(path, cookie, input) {
  const result = await call(path, { cookie, input, mutation: true })
  if (result.status !== 200) throw new Error(`${path}: ${result.status} ${result.text.slice(0, 300)}`)
  return unwrap(result.text)
}

if (mode === 'consultas') {
  const output = {}
  for (const [role, email] of Object.entries(JSON.parse(args[0]))) {
    const cookie = await login(email)
    for (const query of QUERIES) output[`${role} ${query}`] = (await call(query, { cookie })).status
  }
  console.log(JSON.stringify(output))
} else if (mode === 'gravar') {
  const cookie = await login(args[0])
  const customer = await must('customers.create', cookie, { name: `Cliente Web ${Date.now()}`, phone: `119${String(Date.now()).slice(-8)}` })
  const customerId = customer.id ?? customer.customer?.id ?? customer.data?.id
  const charge = await must('finance.charges.create', cookie, { customerId, amountCents: 15000, dueDate: new Date(Date.now() + 864e5).toISOString() })
  const chargeId = charge.id ?? charge.charge?.id ?? charge.data?.id
  await must('finance.charges.pay', cookie, { chargeId, amountCents: 15000, method: 'PIX' })
  // F2 · Lote 13: consultas de detalhe, com parâmetro, que a lista de páginas não cobre (revisão do Codex: o
  // workspace do cliente valida a resposta com esquema estrito). Todas precisam abrir em qualquer combinação.
  const read = async (path, input) => {
    const result = await call(`${path}?input=${encodeURIComponent(JSON.stringify({ json: input }))}`, { cookie })
    if (result.status !== 200) throw new Error(`${path}: ${result.status} ${result.text.slice(0, 300)}`)
  }
  await read('customers.getById', { id: customerId })
  await read('customers.workspace', { id: customerId })
  await read('customers.list', {})
  await read('customers.page', { page: 1, limit: 20 })
  await read('finance.charges.getById', { id: chargeId })
  await read('finance.charges.list', { page: 1, limit: 20 })
  console.log('ok')
}
