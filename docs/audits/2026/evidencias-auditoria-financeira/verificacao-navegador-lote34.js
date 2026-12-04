// §34 — verificação no navegador (cópia descartável do banco de desenvolvimento, dados fictícios): ADMIN vê o resultado
// do mês depois de taxas (temas claro/escuro, 320/390/1440 px); STAFF não vê valores no painel.
const { chromium } = require('playwright');
const login = async (p, email) => {
  await p.goto('http://localhost:3010/login');
  await p.fill('input[type=email]', email); await p.fill('input[type=password]', 'Senha-Teste-123!');
  await p.keyboard.press('Enter'); await p.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 30000 });
};
(async () => {
  const out = process.argv[2]; require('fs').mkdirSync(out, { recursive: true });
  const b = await chromium.launch(); const errors = []; const report = []; let text = null;
  for (const theme of ['light', 'dark']) for (const width of [320, 390, 1440]) {
    const c = await b.newContext({ viewport: { width, height: 900 }, colorScheme: theme });
    const p = await c.newPage();
    p.on('pageerror', e => errors.push(`${theme}-${width}: ${e.message}`));
    await p.goto('http://localhost:3010/login'); await p.evaluate(t => localStorage.setItem('theme', t), theme);
    await login(p, 'admin@demo-ficticia.test');
    await p.goto('http://localhost:3010/financial-ledger');
    const r = p.getByRole('region', { name: 'Resultado do mês' });
    await r.getByTestId('monthly-result-after-fees').waitFor({ timeout: 20000 });
    await r.getByText('Taxas líquidas do mês').waitFor({ timeout: 20000 });
    if (!text) text = await r.innerText();
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    report.push({ theme, width, horizontalOverflowPx: overflow });
    if (width !== 320) await r.screenshot({ path: `${out}/resultado-mes-depois-de-taxas-${theme}-${width}-lote34.png` });
    await c.close();
  }
  // STAFF: painel sem valores financeiros (API redige), sem acesso ao resultado do mês.
  const c = await b.newContext({ viewport: { width: 390, height: 900 } }); const p = await c.newPage();
  p.on('pageerror', e => errors.push(`staff: ${e.message}`));
  await login(p, 'staff@demo-ficticia.test');
  await p.goto('http://localhost:3010/executive-dashboard'); await p.waitForTimeout(6000);
  const staffText = await p.locator('main').innerText().catch(() => '');
  await p.screenshot({ path: `${out}/painel-staff-sem-valores-lote34.png`, fullPage: false });
  // A redação em si é conferida na API com o token do STAFF (o navegador só vê o BFF).
  const staff = { moneyOnScreen: (staffText.match(/R\$\s?[\d.]+,\d{2}/g) || []).slice(0, 5) };
  await p.goto('http://localhost:3010/financial-ledger'); await p.waitForTimeout(3000);
  staff.ledgerUrl = new URL(p.url()).pathname; staff.ledgerHasResult = await p.getByRole('region', { name: 'Resultado do mês' }).count();
  await c.close();
  console.log(JSON.stringify({ report, resultSection: text, staff, errors }, null, 2));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
