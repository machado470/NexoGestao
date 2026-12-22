import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useSearch } from "wouter";
import { ShoppingCart, Wallet, CircleCheck, Trash2, PackagePlus } from "lucide-react";
import { SegmentedTabs, useSegmentedTabsIds } from "@/components/nexo-ui";
import { PosTerminal } from "@/components/pos/PosTerminal";
import { useFormDiscardGuard } from "@/hooks/useFormDiscardGuard";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";
import { cn } from "@/lib/utils";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/contexts/AuthContext";
import { can } from "@/lib/rbac";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormModal } from "@/components/app-modal-system";
import { AppEmptyState, AppPageShell, AppSelect } from "@/components/app-system";
import { AppPageHeader } from "@/components/internal-page-system";
import type { CashSession, PosCustomer, PosPaymentMethod, PosProduct } from "@shared/pos";
import { PosReceiptButton } from "./PosReceipt";
import { CashReportSection } from "./CashReportSection";
import { PendingRefundsSection, PosRefundButton, ReverseMovementButton } from "./PosRefunds";
import { addToCart, cartTotals, centsInput, discountForPercent, moneyInput, settlePayments, type CartLine, type PaymentDraft } from "./posCart";

const panel = "min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4 md:p-5";
const muted = "text-sm text-[var(--text-muted)]";
const methodLabel: Record<PosPaymentMethod, string> = { CASH: "Dinheiro", PIX: "Pix", CARD: "Cartão", TRANSFER: "Transferência", OTHER: "Outro" };
const key = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;
const errorText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

type PosView = "sale" | "cash" | "supervision";

/** ECOM-20 — PDV: sessão de caixa por operador, venda presencial com vários pagamentos e fechamento cego. */
export function PosPage() {
  const premiumSkin = isPremiumSkinEnabled();
  const { role } = useAuth();
  const { currency } = useOrganizationLocale();
  const supervisor = Boolean(role && can(role, "pos:supervise"));
  const current = trpc.pos.currentSession.useQuery(undefined, { retry: false });
  const money = (cents: number | null | undefined) =>
    cents === null || cents === undefined ? "—" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: currency || "BRL" }).format(cents / 100);
  const session = current.data?.session ?? null;
  const [chosenView, setView] = useState<PosView>("sale");
  const ids = useSegmentedTabsIds("pos");
  const views = [
    ...(session ? [{ key: "sale" as const, label: "Venda" }, { key: "cash" as const, label: "Caixa" }] : []),
    ...(supervisor ? [{ key: "supervision" as const, label: "Supervisão" }] : []),
  ];
  // Sem caixa aberto só existe a supervisão; a escolha volta quando o caixa abre.
  const view = views.some(item => item.key === chosenView) ? chosenView : "supervision";
  const panelProps = (key: PosView) => ({ role: "tabpanel", id: ids.panelId(key), "aria-labelledby": ids.tabId(key), hidden: view !== key, className: "min-w-0 space-y-4" });
  return (
    <AppPageShell data-sales={premiumSkin ? "premium" : undefined} className={cn("operational-mobile-page mobile-module-page min-w-0 gap-4", premiumSkin && "nexo-dash")}>
      {premiumSkin ? <section aria-label="PDV" className="nexo-dash-hero rounded-2xl border border-[var(--border-subtle)] p-4 sm:p-5">
        <div className="flex min-w-0 flex-wrap items-center gap-3"><span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))]"><ShoppingCart className="size-5" /></span><div className="min-w-0 flex-1"><h1 className="text-[22px] font-bold tracking-tight sm:text-2xl">PDV</h1><p className="mt-1 text-[13px] text-[var(--text-secondary)]">Venda presencial e caixa por operador.</p></div><span role="status" className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs font-medium"><Wallet aria-hidden="true" className="size-4 shrink-0" />{current.isError ? "Caixa indisponível" : current.isFetching || !current.data ? "Consultando caixa…" : session ? "Caixa aberto" : "Caixa fechado"}</span></div>
      </section> : <AppPageHeader title="PDV" description="Venda presencial com baixa imediata do estoque e caixa por operador." />}
      {current.isLoading ? <p role="status">Carregando caixa…</p> : null}
      {current.isError ? <div role="alert" className="flex flex-wrap items-center gap-2 text-[var(--danger)]"><p>Não foi possível carregar o caixa.</p>{premiumSkin && <Button variant="outline" onClick={() => void current.refetch()}>Tentar novamente</Button>}</div> : null}
      {current.data && !session ? <OpenCashForm currency={currency} onOpened={() => void current.refetch()} money={money} premiumSkin={premiumSkin} /> : null}
      {premiumSkin && (session || supervisor) ? <SegmentedTabs tabs={views} value={view} onChange={setView} label="Áreas do PDV" ids={ids} /> : null}
      {/* As áreas ficam montadas: conferir o caixa não perde a venda em andamento. */}
      {premiumSkin && session ? (
        <>
          <div {...panelProps("sale")}><SaleSection supervisor={supervisor} currency={currency} money={money} onSold={() => void current.refetch()} premiumSkin /></div>
          <div {...panelProps("cash")}><CashSection session={session} money={money} onChanged={() => void current.refetch()} premiumSkin /></div>
        </>
      ) : null}
      {!premiumSkin && session ? (
        <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <SaleSection supervisor={supervisor} currency={currency} money={money} onSold={() => void current.refetch()} premiumSkin={premiumSkin} />
          <CashSection session={session} money={money} onChanged={() => void current.refetch()} premiumSkin={premiumSkin} />
        </div>
      ) : null}
      <div {...(premiumSkin ? panelProps("supervision") : { className: "contents" })}>
        {supervisor ? <SessionsSection money={money} /> : null}
        {supervisor ? <PendingRefundsSection money={money} /> : null}
        {supervisor ? <CashReportSection /> : null}
      </div>
    </AppPageShell>
  );
}

function OpenCashForm({ currency, onOpened, money, premiumSkin }: { currency?: string; onOpened: () => void; money: (c: number) => string; premiumSkin: boolean }) {
  const [amount, setAmount] = useState("0,00");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [entryKey] = useState(() => key("open"));
  const open = trpc.pos.openSession.useMutation();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    const cents = moneyInput(amount);
    if (cents === null) return setError("Informe o fundo de troco (use 12,34).");
    if (!currency) return setError("Aguarde a confirmação da moeda da empresa.");
    try {
      await open.mutateAsync({ entryKey, expectedCurrency: currency, openingCashCents: cents, ...(notes.trim() ? { notes: notes.trim() } : {}) });
      onOpened();
    } catch (err) {
      setError(errorText(err, "Não foi possível abrir o caixa."));
    }
  };
  return (
    <form onSubmit={e => void submit(e)} className={`${panel} grid max-w-xl gap-3`} aria-label="Abrir caixa">
      <h2 className="text-lg font-semibold">Abrir caixa</h2>
      <p className={muted}>Informe o dinheiro que fica na gaveta para troco. Cada operador tem o seu caixa.</p>
      <label className="grid gap-1 text-sm font-medium">
        Fundo de troco
        <Input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
      </label>
      <label className="grid gap-1 text-sm font-medium">
        Observação (opcional)
        <Input value={notes} maxLength={500} onChange={e => setNotes(e.target.value)} />
      </label>
      {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
      <Button type="submit" disabled={open.isPending} className={cn("justify-self-start", premiumSkin && "nexo-brand-action min-h-11 w-full sm:w-auto")}>
        {open.isPending ? "Abrindo…" : `Abrir caixa com ${money(moneyInput(amount) ?? 0)}`}
      </Button>
    </form>
  );
}

function SaleSection({ supervisor, currency, money, onSold, premiumSkin }: { supervisor: boolean; currency?: string; money: (c: number | null) => string; onSold: () => void; premiumSkin: boolean }) {
  const { role } = useAuth();
  const canStock = Boolean(role && can(role, "inventory:manage"));
  // O Estoque abre o PDV já filtrado (?q=SKU).
  const routeTerm = new URLSearchParams(useSearch()).get("q")?.trim().slice(0, 120) ?? "";
  const [q, setQ] = useState(routeTerm);
  const [search, setSearch] = useState(routeTerm);
  const [added, setAdded] = useState("");
  // O resumo fixo do celular some quando o botão de finalizar já está na tela.
  const finishRef = useRef<HTMLDivElement>(null);
  const [finishVisible, setFinishVisible] = useState(false);
  useEffect(() => {
    const node = finishRef.current;
    if (!premiumSkin || !node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setFinishVisible(entry.isIntersecting));
    observer.observe(node);
    return () => observer.disconnect();
  }, [premiumSkin]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [discount, setDiscount] = useState("0,00");
  const [drafts, setPayments] = useState<PaymentDraft[]>([{ method: "CASH", amount: "", tendered: "" }]);
  // Forma única escolhida no terminal: o valor acompanha o total, mesmo se o carrinho mudar depois.
  const [autoMethod, setAutoMethod] = useState<PosPaymentMethod | null>(null);
  const [splitting, setSplitting] = useState(false);
  const [entryKey, setEntryKey] = useState(() => key("sale"));
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<{ totalCents: number; changeCents: number; orderId: string } | null>(null);
  const [customer, setCustomer] = useState<PosCustomer | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // Premium: a vitrine aparece ao abrir (os primeiros produtos ativos) e filtra enquanto se digita.
  const products = trpc.pos.products.useQuery({ q: search }, { enabled: premiumSkin || search.trim().length > 0, retry: false });
  useEffect(() => {
    if (!premiumSkin) return;
    const timer = setTimeout(() => setSearch(q.trim()), 250);
    return () => clearTimeout(timer);
  }, [q, premiumSkin]);
  const sell = trpc.pos.sell.useMutation();
  const discountCents = supervisor ? moneyInput(discount) ?? 0 : 0;
  const totals = cartTotals(cart, discountCents);
  const payments: PaymentDraft[] = autoMethod ? [{ method: autoMethod, amount: centsInput(totals.totalCents), tendered: drafts[0]?.tendered ?? "" }] : drafts;
  const settled = settlePayments(payments, totals.totalCents);
  const inCart = (productId: string) => cart.find(l => l.productId === productId)?.quantity ?? 0;
  const add = (p: PosProduct) => {
    setCart(c => addToCart(c, { productId: p.id, sku: p.sku, name: p.name, priceCents: p.saleCents, available: p.available }));
    setReceipt(null);
    setAdded(`${p.name} adicionado.`);
  };
  const utils = trpc.useUtils();
  const onSearch = async (e: FormEvent) => {
    e.preventDefault();
    const text = q.trim();
    if (!text) return;
    setError("");
    try {
      // A scanned barcode or an exact SKU adds the product directly; otherwise the results are listed.
      const found = await utils.pos.products.fetch({ q: text });
      const exact = found.filter(p => p.barcode === text || p.sku.toUpperCase() === text.toUpperCase());
      // Premium: um único resultado com saldo também entra direto (Enter adiciona).
      const single = premiumSkin && exact.length === 0 && found.length === 1 && found[0].available > inCart(found[0].id) ? found : [];
      const pick = exact.length === 1 ? exact[0] : single[0];
      if (pick) {
        if (premiumSkin && pick.available <= inCart(pick.id)) { setError(`Sem mais saldo de ${pick.name} para esta venda.`); return; }
        add(pick);
        setQ("");
        setSearch("");
        return;
      }
      setSearch(text);
      if (premiumSkin) setAdded(found.length === 1 ? `${found[0].name} está sem saldo para esta venda.` : found.length ? "Escolha o produto na lista." : "");
    } catch (err) {
      setError(errorText(err, "Não foi possível buscar produtos."));
    }
  };
  const fillRemaining = (index: number) =>
    setPayments(list => {
      const others = list.reduce((n, p, i) => (i === index ? n : n + (moneyInput(p.amount) ?? 0)), 0);
      return list.map((p, i) => (i === index ? { ...p, amount: centsInput(Math.max(0, totals.totalCents - others)) } : p));
    });
  const finish = async () => {
    setError("");
    if (!cart.length) return setError("Adicione ao menos um produto.");
    if (supervisor && moneyInput(discount) === null) return setError("Desconto inválido (use 12,34).");
    if (settled.error || !settled.payload) return setError(settled.error ?? "Revise os pagamentos.");
    if (!currency) return setError("Aguarde a confirmação da moeda da empresa.");
    try {
      const r = await sell.mutateAsync({
        entryKey,
        expectedCurrency: currency,
        ...(discountCents > 0 ? { discountCents } : {}),
        ...(customer ? { customerId: customer.id } : {}),
        lines: cart.map(l => ({ productId: l.productId, quantity: l.quantity })),
        payments: settled.payload,
      });
      setReceipt({ totalCents: r.order.totalCents, changeCents: r.payments.reduce((n, p) => n + p.changeCents, 0), orderId: r.order.id });
      setCart([]);
      setCustomer(null);
      setDiscount("0,00");
      setPayments([{ method: "CASH", amount: "", tendered: "" }]);
      setAutoMethod(null);
      setSplitting(false);
      setEntryKey(key("sale"));
      onSold();
      searchRef.current?.focus();
    } catch (err) {
      setError(errorText(err, "A venda não foi concluída. Nada foi registrado."));
    }
  };
  const guard = useFormDiscardGuard({
    open: true,
    dirty: cart.length > 0,
    blocked: sell.isPending,
    guardNavigation: true,
    // A chave da venda continua a mesma: se uma tentativa anterior chegou à API, ela não é repetida.
    onDiscard: () => { setCart([]); setCustomer(null); setDiscount("0,00"); setAutoMethod(null); setSplitting(false); setPayments([{ method: "CASH", amount: "", tendered: "" }]); },
  });
  const paymentFields = (
      <fieldset className="space-y-2">
        <legend className="font-medium">Pagamento</legend>
        {payments.map((p, i) => (
          <div key={i} className="grid min-w-0 gap-2 rounded-xl border border-[var(--border-subtle)] p-2 sm:grid-cols-[10rem_1fr_1fr_auto] sm:items-end">
            <label className="grid gap-1 text-sm font-medium">
              Forma
              <AppSelect
                ariaLabel={`Forma de pagamento ${i + 1}`}
                value={p.method}
                onValueChange={v => setPayments(list => list.map((x, j) => (j === i ? { ...x, method: v as PosPaymentMethod, tendered: "" } : x)))}
                options={(Object.keys(methodLabel) as PosPaymentMethod[]).map(m => ({ value: m, label: methodLabel[m] }))}
              />
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Valor
              <span className="flex gap-1">
                <Input inputMode="decimal" value={p.amount} aria-label={`Valor do pagamento ${i + 1}`} onChange={e => setPayments(list => list.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
                <Button type="button" variant="outline" onClick={() => fillRemaining(i)}>Restante</Button>
              </span>
            </label>
            {p.method === "CASH" ? (
              <label className="grid gap-1 text-sm font-medium">
                Recebido (opcional)
                <Input inputMode="decimal" value={p.tendered} aria-label="Dinheiro recebido" onChange={e => setPayments(list => list.map((x, j) => (j === i ? { ...x, tendered: e.target.value } : x)))} />
              </label>
            ) : <span />}
            <Button type="button" variant="outline" aria-label={`Remover pagamento ${i + 1}`} disabled={payments.length === 1} onClick={() => setPayments(list => list.filter((_, j) => j !== i))}>Remover</Button>
          </div>
        ))}
        <Button type="button" variant="outline" disabled={payments.length >= 10} onClick={() => setPayments(list => [...list, { method: "PIX", amount: "", tendered: "" }])}>Adicionar forma de pagamento</Button>
        <p className="tabular-nums" role="status">
          {settled.remainingCents > 0 ? `Falta ${money(settled.remainingCents)}` : settled.remainingCents < 0 ? `Excede ${money(-settled.remainingCents)}` : "Pagamento completo"}
          {settled.changeCents ? ` · troco ${money(settled.changeCents)}` : ""}
        </p>
      </fieldset>
  );
  const cartList = (
        <ul className="space-y-2" aria-label="Itens da venda">
          {cart.map(l => (
            <li key={l.productId} className="grid min-w-0 grid-cols-[1fr_auto] items-center gap-2 rounded-xl border border-[var(--border-subtle)] p-3">
              <span className="min-w-0 break-words">
                <span className="font-mono text-xs">{l.sku}</span> · {l.name}
                <span className={`${muted} block tabular-nums`}>{l.quantity} × {money(l.priceCents)} = {money(l.priceCents * l.quantity)}</span>
                {l.quantity > l.available ? <span className="block text-xs font-medium text-[var(--danger)]">Acima do disponível ({l.available})</span> : l.quantity === l.available ? <span className="block text-xs text-[var(--text-secondary)]">Todo o saldo disponível já está na venda.</span> : null}
              </span>
              <span className="flex items-center gap-1">
                <Button variant="outline" aria-label={`Diminuir ${l.sku}`} onClick={() => setCart(c => c.flatMap(x => (x.productId !== l.productId ? [x] : x.quantity > 1 ? [{ ...x, quantity: x.quantity - 1 }] : [])))}>−</Button>
                <span className="min-w-8 text-center tabular-nums" aria-label={`Quantidade de ${l.sku}`}>{l.quantity}</span>
                <Button variant="outline" aria-label={`Aumentar ${l.sku}`} disabled={l.quantity >= l.available} onClick={() => setCart(c => c.map(x => (x.productId === l.productId ? { ...x, quantity: x.quantity + 1 } : x)))}>+</Button>
                <Button variant="ghost" aria-label={`Remover ${l.name} da venda`} onClick={() => setCart(c => c.filter(x => x.productId !== l.productId))}><Trash2 aria-hidden="true" className="size-4" /></Button>
              </span>
            </li>
          ))}
        </ul>
  );
  const searchForm = (
      <form onSubmit={e => void onSearch(e)} className="flex min-w-0 flex-wrap items-end gap-2" role="search">
        <label className="grid min-w-0 flex-1 gap-1 text-sm font-medium">
          {premiumSkin ? "Buscar ou ler o código de barras" : "Produto (código de barras, SKU ou nome)"}
          <Input ref={searchRef} type={premiumSkin ? "search" : undefined} placeholder={premiumSkin ? "Nome, SKU ou código de barras" : undefined} value={q} maxLength={120} onChange={e => setQ(e.target.value)} autoFocus />
        </label>
        <Button type="submit" variant="outline" className={premiumSkin ? "min-h-11" : undefined}>{premiumSkin ? "Adicionar" : "Buscar produto"}</Button>
      </form>
  );
  const receiptNotice = (
    <>
      {receipt ? (
        <p role="status" className="rounded-xl border border-[var(--accent-primary)] bg-[var(--accent-soft)] px-3 py-2">
          Venda concluída: {money(receipt.totalCents)}{receipt.changeCents ? ` · troco ${money(receipt.changeCents)}` : ""}.{" "}
          <PosReceiptButton orderId={receipt.orderId} label="Imprimir comprovante" />
        </p>
      ) : null}
    </>
  );
  if (premiumSkin) {
    const units = cart.reduce((sum, line) => sum + line.quantity, 0);
    const list = products.data ?? [];
    const saleStatus = !cart.length ? "Aguardando produtos" : !autoMethod && !splitting ? "Escolha a forma de pagamento" : settled.remainingCents > 0 ? `Falta ${money(settled.remainingCents)}` : settled.remainingCents < 0 ? `Excede ${money(-settled.remainingCents)}` : settled.error ?? (settled.changeCents ? `Troco ${money(settled.changeCents)}` : "Pronto para finalizar");
    const canFinish = !sell.isPending && cart.length > 0 && !settled.error;
    const catalogEmpty = !search && products.isSuccess && !products.isFetching && list.length === 0;
    const goToPayment = () => {
      const target = document.getElementById("pos-current-sale");
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
      target?.focus({ preventScroll: true });
    };
    return (
      <>
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(20rem,1fr)]">
        {guard.confirmation}
        <section aria-labelledby="pos-sale" className={`${panel} space-y-4`}>
          <h2 id="pos-sale" className="text-lg font-semibold">Produtos</h2>
          {receiptNotice}
          {searchForm}
          <p role="status" aria-live="polite" className="sr-only">{added}</p>
          {products.isFetching && !products.data ? <p role="status" className={muted}>Carregando produtos…</p> : null}
          {products.isError ? <p role="alert" className="text-sm text-[var(--danger)]">Não foi possível buscar produtos. Tente novamente.</p> : null}
          {catalogEmpty ? (
            <div data-pos-empty="catalog" className="grid justify-items-start gap-2 rounded-xl border border-dashed border-[var(--border-subtle)] p-4 text-sm">
              <p className="font-semibold">Nenhum produto à venda ainda</p>
              <p className="text-[var(--text-secondary)]">{canStock ? "Cadastre os produtos e registre a entrada no Estoque. Eles aparecem aqui na hora." : "Os produtos são cadastrados no Estoque por um administrador."}</p>
              {canStock ? <Button asChild className="nexo-brand-action min-h-11"><Link href="/inventory?action=create" data-empty-cta="pos-catalog"><PackagePlus aria-hidden="true" className="size-4" />Cadastrar produto</Link></Button> : null}
            </div>
          ) : null}
          {products.data && !catalogEmpty ? (
            list.length === 0 ? <p className={muted}>Nenhum produto ativo encontrado para “{search}”.</p> : (
              <>
                {!search ? <p className="text-xs text-[var(--text-secondary)]">Toque para adicionar. Busque pelo nome ou leia o código de barras para achar os demais.</p> : null}
                <ul className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3" aria-label="Produtos encontrados">
                  {list.map(p => {
                    const taken = inCart(p.id);
                    const left = p.available - taken;
                    return (
                      <li key={p.id} className="grid min-w-0 gap-1">
                        <button type="button" disabled={left < 1} aria-label={`Adicionar ${p.name}, ${money(p.saleCents)}`} onClick={() => add(p)} className={cn("relative flex h-full min-h-24 w-full min-w-0 flex-col justify-between gap-2 rounded-xl border bg-[var(--surface-primary)] p-3 text-left transition-colors hover:border-[var(--accent-primary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)] disabled:opacity-60", taken ? "border-[var(--accent-primary)]" : "border-[var(--border-subtle)]")}>
                          {taken ? <span aria-hidden="true" className="absolute right-2 top-2 grid min-w-6 place-items-center rounded-full bg-[var(--accent-primary)] px-1.5 text-xs font-bold text-white tabular-nums">{taken}</span> : null}
                          <span className={cn("min-w-0", taken && "pr-7")}><span className="line-clamp-2 break-words text-sm font-semibold leading-snug">{p.name}</span><span className="block truncate text-xs text-[var(--text-secondary)]">{p.sku}</span></span>
                          <span><span className="block font-bold tabular-nums">{money(p.saleCents)}</span><span className={cn("block text-xs font-medium", p.available < 1 ? "text-[var(--danger)]" : left < 1 ? "text-[var(--warning)]" : "text-[var(--success)]")}>{p.available < 1 ? "Sem saldo" : left < 1 ? "Todo o saldo na venda" : `${left} ${left === 1 ? "disponível" : "disponíveis"}`}</span></span>
                        </button>
                        {p.available < 1 && canStock ? <Link href={`/inventory?q=${encodeURIComponent(p.sku)}`} className="inline-flex min-h-11 items-center text-xs font-semibold text-[var(--nx-brand-text,var(--accent-primary))] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">Dar entrada no estoque</Link> : null}
                      </li>
                    );
                  })}
                </ul>
              </>
            )
          ) : null}
        </section>
        <section id="pos-current-sale" tabIndex={-1} aria-label="Venda atual" className={`${panel} space-y-4 scroll-mt-20 focus:outline-none lg:sticky lg:top-20`}>
          <div className="flex min-w-0 items-center justify-between gap-2"><h2 className="text-lg font-semibold">Venda atual</h2>{cart.length ? <Button type="button" variant="ghost" className="min-h-11" disabled={sell.isPending} onClick={guard.requestClose}>Esvaziar</Button> : null}</div>
          {cart.length ? cartList : <p className="rounded-xl border border-dashed border-[var(--border-subtle)] p-4 text-sm text-[var(--text-secondary)]">Toque em um produto ou leia o código de barras para começar.</p>}
          <CustomerPicker value={customer} onChange={setCustomer} />
          {supervisor && cart.length ? (
            <div className="grid gap-2">
              <label className="grid gap-1 text-sm font-medium">
                Desconto da venda
                <Input inputMode="decimal" value={discount} onChange={e => setDiscount(e.target.value)} />
              </label>
              <div role="group" aria-label="Atalhos de desconto" className="flex flex-wrap gap-2">
                {[5, 10].map(pct => <Button key={pct} type="button" variant="outline" className="min-h-11" onClick={() => setDiscount(centsInput(discountForPercent(totals.subtotalCents, pct)))}>{pct}%</Button>)}
                {totals.discountCents ? <Button type="button" variant="ghost" className="min-h-11" onClick={() => setDiscount("0,00")}>Sem desconto</Button> : null}
              </div>
              {totals.discountCents ? <span className={muted}>Itens {money(totals.subtotalCents)} − desconto {money(totals.discountCents)}</span> : null}
            </div>
          ) : null}
          <PosTerminal
            total={money(totals.totalCents)}
            units={units}
            totalCents={totals.totalCents}
            tone={!cart.length ? "idle" : settled.error ? "pending" : "ready"}
            status={saleStatus}
            method={autoMethod}
            onMethod={next => { setAutoMethod(next); setSplitting(false); setPayments([{ method: next, amount: "", tendered: "" }]); }}
            cashReceived={payments[0]?.tendered ?? ""}
            onCashReceived={value => setPayments(list => list.map((p, i) => (i === 0 ? { ...p, tendered: value } : p)))}
            money={money}
            formatInput={centsInput}
          />
          {splitting ? paymentFields : cart.length ? <Button type="button" variant="outline" className="min-h-11 w-full" onClick={() => { setPayments(payments); setAutoMethod(null); setSplitting(true); }}>Dividir entre formas de pagamento</Button> : null}
          {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
          <Button className="nexo-brand-action min-h-12 w-full rounded-xl text-base" disabled={sell.isPending || !cart.length || Boolean(settled.error)} onClick={() => void finish()}>
            <CircleCheck aria-hidden="true" className="size-5" />{sell.isPending ? "Finalizando…" : "Finalizar venda"}
          </Button>
          <div ref={finishRef} aria-hidden="true" />
          <p className={muted}>O valor é recebido por você na maquininha, no Pix ou em dinheiro: aqui fica o registro. O estoque baixa na hora e não há emissão de nota fiscal.</p>
        </section>
      </div>
        {/* Resumo fixo sempre que "Finalizar" estiver fora da tela (celular, tablet e 1024 px); some com a aba Caixa.
            Com o pagamento completo, o próprio resumo finaliza, com as mesmas travas do botão principal. */}
        {cart.length && !finishVisible ? (
          <div data-pos-summary className="pos-mobile-summary">
            <span className="min-w-0">
              <span className="block truncate text-xs text-[var(--text-secondary)] tabular-nums">{units} {units === 1 ? "item" : "itens"} · {saleStatus}</span>
              <strong className="block truncate text-lg tabular-nums">{money(totals.totalCents)}</strong>
            </span>
            {canFinish ? (
              <Button type="button" className="nexo-brand-action min-h-11 rounded-xl" onClick={() => void finish()}><CircleCheck aria-hidden="true" className="size-4" />Finalizar venda</Button>
            ) : (
              <Button type="button" className="nexo-brand-action min-h-11 rounded-xl" disabled={sell.isPending} onClick={goToPayment}>{sell.isPending ? "Finalizando…" : "Ir para pagamento"}</Button>
            )}
          </div>
        ) : null}
      </>
    );
  }
  return (
    <section aria-labelledby="pos-sale" className={`${panel} space-y-4`}>
      {guard.confirmation}
      <h2 id="pos-sale" className="text-lg font-semibold">Venda</h2>
      {receiptNotice}
      {searchForm}
      {search && products.data ? (
        products.data.length === 0 ? (
          <p className={muted}>Nenhum produto ativo encontrado.</p>
        ) : (
          <ul className="grid min-w-0 gap-2 sm:grid-cols-2" aria-label="Produtos encontrados">
            {products.data.map(p => (
              <li key={p.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] p-2">
                <span className="min-w-0 break-words">
                  <span className="font-mono text-xs">{p.sku}</span> · {p.name}
                  <span className={`${muted} block`}>{money(p.saleCents)} · {p.available} disponível(is)</span>
                </span>
                <Button variant="outline" disabled={p.available < 1} aria-label={`Adicionar ${p.sku}`} onClick={() => add(p)}>Adicionar</Button>
              </li>
            ))}
          </ul>
        )
      ) : null}
      {cart.length === 0 ? (
        <AppEmptyState title="Carrinho vazio" description="Busque ou leia o código de barras para adicionar produtos." />
      ) : (
        cartList
      )}
      <CustomerPicker value={customer} onChange={setCustomer} />
      {supervisor ? (
        <label className="grid max-w-xs gap-1 text-sm font-medium">
          Desconto da venda
          <Input inputMode="decimal" value={discount} onChange={e => setDiscount(e.target.value)} />
        </label>
      ) : null}
      <p className="text-lg font-semibold tabular-nums">
        Total {money(totals.totalCents)}
        {totals.discountCents ? <span className={`${muted} ml-2`}>(itens {money(totals.subtotalCents)} − desconto {money(totals.discountCents)})</span> : null}
      </p>
      {paymentFields}
      {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
      <Button disabled={sell.isPending || !cart.length || Boolean(settled.error)} onClick={() => void finish()}>
        {sell.isPending ? "Finalizando…" : "Finalizar venda"}
      </Button>
      <p className={muted}>A venda baixa o estoque na hora e fica nos pedidos de venda (canal PDV). Sem emissão de nota fiscal.</p>
    </section>
  );
}

/** §26 — cliente opcional: busca por nome ou telefone (mín. 2 caracteres), somente clientes ativos, dados mínimos. */
function CustomerPicker({ value, onChange }: { value: PosCustomer | null; onChange: (c: PosCustomer | null) => void }) {
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const found = trpc.pos.customers.useQuery({ q: search }, { enabled: search.length >= 2, retry: false });
  if (value) {
    return (
      <p className="flex min-w-0 flex-wrap items-center gap-2 text-sm" aria-label="Cliente da venda">
        <span className="min-w-0 break-words">Cliente: <strong>{value.name}</strong>{value.phoneHint ? ` (${value.phoneHint})` : ""}</span>
        <Button variant="outline" onClick={() => onChange(null)}>Remover cliente</Button>
      </p>
    );
  }
  return (
    <details className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3">
      <summary className="-my-2 cursor-pointer py-2 text-sm font-medium">Cliente (opcional)</summary>
      <form className="mt-2 flex min-w-0 flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); setSearch(q.trim()); }}>
        <label className="grid min-w-0 flex-1 gap-1 text-sm font-medium">
          Nome ou telefone
          <Input value={q} maxLength={120} onChange={e => setQ(e.target.value)} />
        </label>
        <Button type="submit" variant="outline" disabled={q.trim().length < 2}>Buscar cliente</Button>
      </form>
      {search.length >= 2 && found.data ? (
        found.data.length === 0 ? (
          <p className={`${muted} mt-2`}>Nenhum cliente ativo encontrado. A venda pode seguir sem cliente.</p>
        ) : (
          <ul className="mt-2 grid min-w-0 gap-2" aria-label="Clientes encontrados">
            {found.data.map(c => (
              <li key={c.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] p-2 text-sm">
                <span className="min-w-0 break-words">{c.name}{c.phoneHint ? <span className={muted}> · {c.phoneHint}</span> : null}</span>
                <Button variant="outline" aria-label={`Selecionar ${c.name}`} onClick={() => { onChange(c); setQ(""); setSearch(""); }}>Selecionar</Button>
              </li>
            ))}
          </ul>
        )
      ) : null}
      {found.isError ? <p role="alert" className="mt-2 text-sm text-[var(--danger)]">Não foi possível buscar clientes.</p> : null}
    </details>
  );
}

function CashSection({ session, money, onChanged, premiumSkin }: { session: CashSession; money: (c: number | null | undefined) => string; onChanged: () => void; premiumSkin: boolean }) {
  const { timezone } = useOrganizationLocale();
  const [kind, setKind] = useState<"SUPPLY" | "WITHDRAWAL">("WITHDRAWAL");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [movementKey, setMovementKey] = useState(() => key("mv"));
  const [counted, setCounted] = useState("");
  const [notes, setNotes] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [report, setReport] = useState<CashSession | null>(null);
  const [error, setError] = useState("");
  const movement = trpc.pos.recordMovement.useMutation();
  const close = trpc.pos.closeSession.useMutation();
  const record = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    const cents = moneyInput(amount);
    if (!cents) return setError("Informe um valor maior que zero (use 12,34).");
    if (reason.trim().length < 3) return setError("Informe o motivo.");
    try {
      await movement.mutateAsync({ entryKey: movementKey, kind, amountCents: cents, reason: reason.trim() });
      setAmount("");
      setReason("");
      setMovementKey(key("mv"));
      onChanged();
    } catch (err) {
      setError(errorText(err, "O lançamento não foi registrado."));
    }
  };
  const doClose = async () => {
    setError("");
    const cents = moneyInput(counted);
    if (cents === null) return setError("Informe o dinheiro contado na gaveta (use 12,34).");
    try {
      const r = await close.mutateAsync({ sessionId: session.id, countedCashCents: cents, ...(notes.trim() ? { notes: notes.trim() } : {}) });
      setConfirming(false);
      setReport(r);
    } catch (err) {
      setError(errorText(err, "O caixa não foi fechado."));
    }
  };
  return (
    <section aria-labelledby="pos-cash" className={`${panel} space-y-4`}>
      <h2 id="pos-cash" className={cn("text-lg font-semibold", premiumSkin && "flex items-center gap-2")}>{premiumSkin && <Wallet aria-hidden="true" className="size-5 text-[var(--nx-brand-text,var(--accent-primary))]" />}Caixa</h2>
      <p className={muted}>
        Aberto em {formatOrganizationDate(session.openedAt, timezone, "data indisponível", { dateStyle: "short", timeStyle: "short" })} · {session.salesCount} venda(s) · {money(session.totalSoldCents)}
      </p>
      {session.cash ? <CashSummary session={session} money={money} /> : null}
      <form onSubmit={e => void record(e)} className="grid min-w-0 gap-2" aria-label="Suprimento ou sangria">
        <h3 className="font-medium">Suprimento ou sangria</h3>
        <AppSelect
          ariaLabel="Tipo de lançamento"
          value={kind}
          onValueChange={v => setKind(v as typeof kind)}
          options={[{ value: "WITHDRAWAL", label: "Sangria (retirada)" }, { value: "SUPPLY", label: "Suprimento (entrada)" }]}
        />
        <label className="grid gap-1 text-sm font-medium">Valor<Input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
        <label className="grid gap-1 text-sm font-medium">Motivo<Input value={reason} maxLength={200} onChange={e => setReason(e.target.value)} /></label>
        <Button type="submit" variant="outline" disabled={movement.isPending} className="justify-self-start">Registrar</Button>
      </form>
      <div className="grid min-w-0 gap-2">
        <h3 className="font-medium">Fechar caixa</h3>
        <p className={muted}>Conte o dinheiro da gaveta antes de ver o esperado. A diferença fica registrada.</p>
        <label className="grid gap-1 text-sm font-medium">Dinheiro contado<Input inputMode="decimal" value={counted} onChange={e => setCounted(e.target.value)} /></label>
        <label className="grid gap-1 text-sm font-medium">Observação (opcional)<Input value={notes} maxLength={500} onChange={e => setNotes(e.target.value)} /></label>
        <Button variant="outline" className="justify-self-start" onClick={() => setConfirming(true)} disabled={!counted.trim()}>Fechar caixa</Button>
      </div>
      {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
      <FormModal
        open={confirming}
        onOpenChange={setConfirming}
        title="Confirmar fechamento"
        closeBlocked={close.isPending}
        footer={
          <>
            <Button variant="outline" disabled={close.isPending} onClick={() => setConfirming(false)}>Voltar</Button>
            <Button disabled={close.isPending} onClick={() => void doClose()}>{close.isPending ? "Fechando…" : "Confirmar fechamento"}</Button>
          </>
        }
      >
        <p className="text-sm">Dinheiro contado: <strong>{money(moneyInput(counted))}</strong>. Depois de fechado, o caixa não pode ser reaberto nem alterado.</p>
      </FormModal>
      <FormModal
        open={report !== null}
        onOpenChange={o => { if (!o) { setReport(null); onChanged(); } }}
        title="Caixa fechado"
        footer={<Button onClick={() => { setReport(null); onChanged(); }}>Concluir</Button>}
      >
        {report ? <CashSummary session={report} money={money} /> : null}
      </FormModal>
    </section>
  );
}

function CashSummary({ session, money }: { session: CashSession; money: (c: number | null | undefined) => string }) {
  const cash = session.cash!;
  const diff = cash.differenceCents;
  return (
    <div className="min-w-0 space-y-2 text-sm tabular-nums" aria-label="Resumo do caixa">
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1">
        <dt>Fundo de troco</dt><dd>{money(cash.openingCents)}</dd>
        <dt>Vendas em dinheiro (líquidas de troco)</dt><dd>{money(cash.cashSalesCents)}</dd>
        <dt>Suprimentos</dt><dd>{money(cash.suppliesCents)}</dd>
        <dt>Sangrias</dt><dd>− {money(cash.withdrawalsCents)}</dd>
        {cash.reversedSuppliesCents ? <><dt>Suprimentos estornados</dt><dd>− {money(cash.reversedSuppliesCents)}</dd></> : null}
        {cash.reversedWithdrawalsCents ? <><dt>Sangrias estornadas</dt><dd>{money(cash.reversedWithdrawalsCents)}</dd></> : null}
        {cash.cashRefundsCents ? <><dt>Reembolsos em dinheiro</dt><dd>− {money(cash.cashRefundsCents)}</dd></> : null}
        <dt className="font-medium">Esperado na gaveta</dt><dd className="font-medium">{money(cash.expectedCents)}</dd>
        {cash.countedCents !== null ? <><dt>Contado</dt><dd>{money(cash.countedCents)}</dd></> : null}
        {diff !== null ? (
          <><dt className="font-medium">Diferença</dt><dd className={`font-medium ${diff === 0 ? "" : "text-[var(--danger)]"}`}>{diff > 0 ? "sobra " : diff < 0 ? "falta " : ""}{money(Math.abs(diff))}</dd></>
        ) : null}
      </dl>
      {session.byMethod?.length ? (
        <ul aria-label="Recebido por forma" className="space-y-1">
          {session.byMethod.map(m => (
            <li key={m.method} className="flex justify-between gap-2"><span>{methodLabel[m.method]} ({m.count})</span><span>{money(m.amountCents)}</span></li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function SessionsSection({ money }: { money: (c: number | null | undefined) => string }) {
  const { timezone } = useOrganizationLocale();
  const sessions = trpc.pos.sessions.useQuery({}, { retry: false });
  const [selected, setSelected] = useState<string | null>(null);
  const report = trpc.pos.sessionReport.useQuery({ sessionId: selected ?? "00000000-0000-4000-8000-000000000000" }, { enabled: selected !== null, retry: false });
  const when = (iso: string | null) => (iso ? formatOrganizationDate(iso, timezone, "—", { dateStyle: "short", timeStyle: "short" }) : "—");
  return (
    <section aria-labelledby="pos-sessions" className={`${panel} space-y-3`}>
      <h2 id="pos-sessions" className="text-lg font-semibold">Sessões de caixa</h2>
      {sessions.isError ? <p role="alert" className="text-[var(--danger)]">Não foi possível carregar as sessões.</p> : null}
      {sessions.data?.items.length === 0 ? <p className={muted}>Nenhuma sessão registrada.</p> : null}
      <ul className="grid min-w-0 gap-2 lg:grid-cols-2">
        {sessions.data?.items.map(s => (
          <li key={s.id} className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3 text-sm">
            <div className="flex min-w-0 flex-wrap justify-between gap-2">
              <span className="min-w-0 break-words font-medium">{s.operatorName ?? "Operador"}</span>
              <span className="rounded-lg border border-[var(--border-subtle)] px-2 text-xs">{s.status === "OPEN" ? "Aberto" : "Fechado"}</span>
            </div>
            <p className={muted}>{when(s.openedAt)} → {when(s.closedAt)} · {s.salesCount} venda(s) · {money(s.totalSoldCents)}</p>
            {s.differenceCents !== null ? (
              <p className={s.differenceCents === 0 ? "" : "font-medium text-[var(--danger)]"}>
                Diferença {s.differenceCents > 0 ? "sobra " : s.differenceCents < 0 ? "falta " : ""}{money(Math.abs(s.differenceCents))}
              </p>
            ) : null}
            <Button variant="outline" className="mt-2" onClick={() => setSelected(s.id)}>Ver relatório</Button>
          </li>
        ))}
      </ul>
      <FormModal open={selected !== null} onOpenChange={o => { if (!o) setSelected(null); }} title="Relatório do caixa" footer={<Button variant="outline" onClick={() => setSelected(null)}>Fechar</Button>}>
        {report.isLoading ? <p role="status">Carregando…</p> : null}
        {report.data?.cash ? <CashSummary session={report.data} money={money} /> : null}
        {report.data?.sales?.length ? (
          <ul aria-label="Vendas da sessão" className="mt-3 space-y-2 text-sm">
            {report.data.sales.map(v => (
              <li key={v.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 break-words">{when(v.createdAt)} · {money(v.totalCents)}{v.customerName ? ` · ${v.customerName}` : ""}</span>
                <span className="flex flex-wrap gap-2">
                  <PosReceiptButton orderId={v.id} />
                  <PosRefundButton orderId={v.id} money={money} />
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {report.data?.movements?.length ? (
          <ul aria-label="Lançamentos" className="mt-3 space-y-1 text-sm">
            {report.data.movements.map(m => (
              <li key={m.id} className="grid min-w-0 gap-1 break-words">
                <span>
                  {m.kind === "SUPPLY" ? "Suprimento" : m.kind === "WITHDRAWAL" ? "Sangria" : "Estorno"} {money(m.amountCents)} · {m.reason} · {when(m.createdAt)}
                  {m.reversed ? <span className={muted}> · estornado</span> : null}
                </span>
                {report.data?.status === "OPEN" && m.kind !== "REVERSAL" && !m.reversed ? (
                  <ReverseMovementButton movementId={m.id} label={`${m.kind === "SUPPLY" ? "suprimento" : "sangria"} de ${money(m.amountCents)}`} onDone={() => void report.refetch()} />
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </FormModal>
    </section>
  );
}
