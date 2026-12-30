import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronLeft, PackagePlus, X } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { plural } from "@/components/purchases/purchase-rules";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import type { PosAttempt, PosProduct } from "@shared/pos";
import { CustomerField } from "./CustomerField";
import { PosReceiptButton } from "./PosReceipt";
import { type StoredSale, freshSale, newKey, readDraft, writeDraft } from "./pos-draft";
import { type SaleDraft, type SaleLine, addProduct, isConflict, lineProblem, paymentMethodLabel, paymentMethods, refusalText, settleSale, unitsInput, unitsOf, wasRefused } from "./pos-rules";
import { Problem, answered, card, fieldLabel, go, quiet } from "./pos-ui";

type Money = (cents: number) => string;
const toLine = (product: PosProduct) => ({ productId: product.id, sku: product.sku, name: product.name, priceCents: product.saleCents, available: product.available });

/**
 * Vender: produtos e venda lado a lado; no celular, dois passos. A venda fica guardada no navegador, e uma tentativa sem
 * resposta só tem um caminho: conferir, com a mesma chave.
 */
export function SellPanel({ active, storageKey, supervisor, canStock, currency, money, initialSearch, onSold }: {
  active: boolean;
  /** null: sem identificação da pessoa, a venda não é guardada. */
  storageKey: string | null;
  supervisor: boolean;
  canStock: boolean;
  currency: string | undefined;
  money: Money;
  initialSearch: string;
  onSold: () => void;
}) {
  const [stored, setStored] = useState<StoredSale>(() => (storageKey && readDraft(storageKey)) || freshSale());
  const [busy, setBusy] = useState<"" | "sending" | "checking">("");
  const [done, setDone] = useState<{ sale: PosAttempt; replayed: boolean } | null>(null);
  /** Uma tentativa anterior, com esta chave, registrou outra venda. */
  const [other, setOther] = useState<PosAttempt | null>(null);
  const [emptied, setEmptied] = useState<SaleDraft | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState(initialSearch);
  const [step, setStep] = useState<"products" | "sale">(stored.attempt ? "sale" : "products");
  /** Trava imediata: dois toques seguidos chegam antes de a tela mostrar "Registrando". */
  const working = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const saleRef = useRef<HTMLElement>(null);
  const term = useDebouncedValue(search, 250).trim();
  const utils = trpc.useUtils();
  const products = trpc.pos.products.useQuery({ q: term }, { ...transientReadOptions, enabled: active, placeholderData: previous => previous });
  // "always": sem rede, a tentativa falha na hora e vai para a conferência, em vez de ficar na fila e sair sozinha depois.
  const sell = trpc.pos.sell.useMutation({ networkMode: "always" });
  const { sale, attempt } = stored;
  const doubt = Boolean(attempt) && busy !== "sending";
  const locked = Boolean(attempt || busy || other);
  // O saldo mais recente vale para o que já está na venda.
  const fresh = new Map((products.data ?? []).map(product => [product.id, product]));
  const lines: SaleLine[] = sale.lines.map(line => ({ ...line, available: fresh.get(line.productId)?.available ?? line.available }));
  const total = settleSale({ ...sale, lines }, supervisor, money);

  const save = (next: StoredSale) => {
    if (storageKey) writeDraft(storageKey, next);
    setStored(next);
  };
  const change = (next: Partial<SaleDraft>) => {
    if (locked) return;
    save({ ...stored, sale: { ...sale, ...next } });
    setError(""); setNotice(""); setDone(null); setEmptied(null);
  };
  const add = (product: PosProduct) => change(addProduct(sale, toLine(product)));
  const setQuantity = (productId: string, quantity: string) => change({ lines: sale.lines.map(line => (line.productId === productId ? { ...line, quantity } : line)) });

  const finished = (record: PosAttempt, replayed: boolean) => {
    save(freshSale());
    setDone({ sale: record, replayed });
    setOther(null); setError(""); setNotice(""); setStep("sale");
    onSold();
    requestAnimationFrame(() => saleRef.current?.focus({ preventScroll: true }));
  };
  const lookUp = (entryKey: string) => answered(utils.pos.attempt.fetch({ entryKey }, { staleTime: 0, retry: false, networkMode: "always" }), 15_000).then(result => result.sale);

  const finish = async () => {
    if (working.current || locked || total.problem) return;
    if (!currency) return setError("Aguarde a confirmação da moeda da empresa.");
    const payload = {
      entryKey: stored.key, expectedCurrency: currency,
      ...(total.discountCents ? { discountCents: total.discountCents } : {}),
      ...(sale.customer ? { customerId: sale.customer.id } : {}),
      lines: lines.map(line => ({ productId: line.productId, quantity: unitsInput(line.quantity)! })),
      payments: total.payments,
    };
    // Gravado antes do envio: se a página fechar agora, a conferência continua possível.
    const trying = { ...stored, attempt: { payload, totalCents: total.totalCents } };
    save(trying);
    working.current = true;
    setBusy("sending"); setError(""); setNotice("");
    try {
      const result = await answered(sell.mutateAsync(payload));
      finished({
        orderId: result.order.id, receiptNumber: `PDV-${result.order.id.slice(0, 8).toUpperCase()}`, totalCents: result.order.totalCents, currency: result.order.currency,
        createdAt: new Date().toISOString(), changeCents: result.payments.reduce((sum, payment) => sum + payment.changeCents, 0),
      }, result.replayed);
    } catch (failure) {
      if (!wasRefused(failure)) save({ ...trying, uncertain: true });
      else {
        // A chave pode ter sido usada por uma tentativa anterior ou por outra aba com a mesma venda.
        const earlier = isConflict(failure) ? await lookUp(stored.key).catch(() => null) : null;
        save({ ...trying, attempt: null });
        if (earlier) setOther(earlier);
        else setError(refusalText(failure, "A venda não foi registrada."));
        void utils.pos.products.invalidate();
      }
    } finally {
      working.current = false;
      setBusy("");
    }
  };
  const recheck = async () => {
    if (working.current) return;
    working.current = true;
    setBusy("checking"); setError("");
    try {
      const found = await lookUp(stored.key);
      if (found) return finished(found, true);
      // A chave continua a mesma: se a primeira tentativa ainda chegar, a próxima não grava outra venda.
      save({ ...stored, attempt: null, uncertain: true });
      setNotice("Esta venda não tinha entrado. Pode finalizar de novo.");
    } catch {
      setError("Ainda não deu para conferir. Verifique a internet e tente de novo.");
    } finally {
      working.current = false;
      setBusy("");
    }
  };
  // Recarregou no meio do registro: a conferência começa sozinha.
  const checkedOnOpen = useRef(false);
  useEffect(() => {
    if (!active || checkedOnOpen.current) return;
    checkedOnOpen.current = true;
    if (stored.attempt) void recheck();
  });

  const onSearch = async (event: FormEvent) => {
    event.preventDefault();
    const text = search.trim();
    if (!text || locked) return;
    setError("");
    try {
      const found = await utils.pos.products.fetch({ q: text });
      const exact = found.filter(product => product.barcode === text || product.sku.toUpperCase() === text.toUpperCase());
      const pick = exact.length === 1 ? exact[0] : found.length === 1 ? found[0] : null;
      if (!pick) return setNotice(found.length ? "Escolha o produto na lista." : "");
      if (pick.available <= unitsOf(sale, pick.id)) return setError(pick.available ? `Todo o saldo de ${pick.name} já está na venda.` : `${pick.name} está sem estoque.`);
      add(pick);
      setSearch("");
      setNotice(`${pick.name} adicionado.`);
    } catch (failure) {
      setError(refusalText(failure, "Não foi possível buscar produtos."));
    }
  };

  const listed = products.data ?? [];
  const catalogEmpty = !term && products.isSuccess && !products.isPlaceholderData && !listed.length;
  const wide = "@4xl:block";
  return (
    <div className="@container min-w-0" data-detail-beside={active || undefined}>
      {/* O espaço no fim deixa os últimos produtos acima do resumo fixo. */}
      <div className={cn("grid min-w-0 items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_22.5rem] @4xl:pb-0 @5xl:grid-cols-[minmax(0,1fr)_25rem]", step === "products" && lines.length && "pb-24")}>
        <section aria-label="Produtos" className={cn(card, step === "sale" && "hidden", wide)}>
          <form role="search" onSubmit={event => void onSearch(event)} className="p-3 pb-2">
            <Input ref={searchRef} type="search" aria-label="Buscar produto ou ler código de barras" placeholder="Nome, SKU ou código de barras" value={search} maxLength={120} autoComplete="off" onChange={event => setSearch(event.target.value)} />
            <p role="status" className={cn("px-1 pt-2", quiet)}>
              {notice && !doubt ? notice : products.isError ? null : products.isLoading ? "Carregando produtos…" : term ? (listed.length ? plural(listed.length, "produto encontrado", "produtos encontrados") : null) : catalogEmpty ? null : "Os mais vendidos primeiro. Leia o código de barras ou busque os demais."}
            </p>
          </form>
          {products.isError ? <div className="flex flex-wrap items-center gap-3 px-4 pb-4"><Problem>Não foi possível buscar produtos.</Problem><Button type="button" variant="outline" className="min-h-11" onClick={() => void products.refetch()}>Tentar de novo</Button></div> : null}
          {catalogEmpty ? (
            <div data-pos-empty="catalog" className="grid justify-items-start gap-2 px-4 pb-5 text-sm">
              <h2 className="text-[17px] font-bold">Nenhum produto à venda ainda</h2>
              <p className={quiet}>{canStock ? "Cadastre os produtos e registre a entrada no Estoque." : "Os produtos são cadastrados no Estoque por um administrador."}</p>
              {canStock ? <Button asChild className={go}><Link href="/inventory?action=create" data-empty-cta="pos-catalog"><PackagePlus aria-hidden="true" className="size-4" />Cadastrar produto</Link></Button> : null}
            </div>
          ) : null}
          {term && products.isSuccess && !listed.length ? <p className="px-4 pb-6 pt-2 text-center text-sm">Nenhum produto com esse nome ou código.</p> : null}
          <ul aria-label="Produtos à venda" aria-busy={products.isPlaceholderData} className={cn("grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(9.25rem,100%),1fr))] gap-2 px-3 pb-3.5 @2xl:grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))]", products.isPlaceholderData && "opacity-60")}>
            {listed.map(product => {
              const taken = unitsOf(sale, product.id), left = product.available - taken;
              return (
                <li key={product.id} className="min-w-0">
                  <button
                    type="button" disabled={locked || left < 1} aria-label={`Adicionar ${product.name}, ${money(product.saleCents)}`} onClick={() => add(product)}
                    className={cn("relative flex h-full w-full min-w-0 flex-col justify-between gap-1 rounded-xl border p-3 text-left transition-colors hover:border-[var(--accent-primary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)] disabled:cursor-not-allowed", taken ? "border-[var(--accent-primary)]" : "border-[var(--border-subtle)]", product.available < 1 && "opacity-60")}
                  >
                    <span className={cn("line-clamp-3 min-h-[2.6em] break-words text-sm font-semibold leading-[1.3]", taken && "pr-7")}>{product.name}</span>
                    <span><strong className="block text-base tabular-nums">{money(product.saleCents)}</strong><span className="block text-[13px]" style={{ color: left < 1 ? "var(--danger)" : left < 5 ? "var(--warning)" : "var(--text-secondary)" }}>{product.available < 1 ? "Sem estoque" : left < 1 ? "Tudo na venda" : `${left.toLocaleString("pt-BR")} ${left === 1 ? "disponível" : "disponíveis"}`}</span></span>
                    {taken ? <span aria-hidden="true" className="absolute right-2 top-2 min-w-6 rounded-full bg-[var(--accent-primary)] px-1.5 text-center text-[13px] font-bold leading-6 text-[var(--nx-on-brand,#fff)] tabular-nums">{taken}</span> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section ref={saleRef} tabIndex={-1} aria-label="Venda atual" className={cn(card, "outline-none @4xl:sticky @4xl:top-4", step === "products" && "hidden", wide)}>
          <button type="button" onClick={() => setStep("products")} className="flex min-h-12 w-full items-center gap-2 border-b border-[var(--border-subtle)] px-3.5 text-sm font-semibold focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ring)] @4xl:hidden">
            <ChevronLeft aria-hidden="true" className="size-4" />{sale.lines.length ? "Escolher mais produtos" : "Ver produtos"}
          </button>
          {done ? (
            <div role="status" data-sale-done={done.replayed ? "replayed" : "new"} className="grid gap-3 px-4 py-5">
              <div><h2 className="text-[17px] font-bold text-[var(--success)]">{done.replayed ? "A venda já estava registrada" : "Venda registrada"}</h2><p className={cn("mt-1.5", quiet)}>{done.replayed ? "Ela tinha entrado antes de a internet cair. Nada foi repetido." : "O estoque já foi atualizado. Não há emissão de nota fiscal."}</p></div>
              <div className="flex items-baseline justify-between gap-3"><span className={cn("tabular-nums", quiet)}>{done.sale.receiptNumber}</span><strong className="text-[26px] tabular-nums">{money(done.sale.totalCents)}</strong></div>
              {done.sale.changeCents ? <strong className="text-lg tabular-nums">Troco: {money(done.sale.changeCents)}</strong> : null}
              <Button type="button" className={cn(go, "min-h-13 w-full text-base")} onClick={() => { setDone(null); setStep("products"); searchRef.current?.focus(); }}>Nova venda</Button>
              <PosReceiptButton orderId={done.sale.orderId} label="Imprimir comprovante" className="min-h-11 w-full" />
            </div>
          ) : !lines.length && !attempt && !other ? (
            <div className="px-4 py-10 text-center">
              <h2 className="text-[17px] font-bold">Nova venda</h2>
              <p className={cn("mt-1.5", quiet)}>Toque em um produto ou leia o código de barras.</p>
              {emptied ? <Button type="button" variant="outline" className="mt-3 min-h-11" onClick={() => change(emptied)}>Desfazer o esvaziar</Button> : null}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3 pb-1 pl-4 pr-2 pt-2">
                <h2 className="py-2 text-[17px] font-bold">Venda atual</h2>
                {locked ? null : <Button type="button" variant="ghost" className="min-h-11" onClick={() => { const before = sale; change({ lines: [], customer: null, discount: "", method: null, tendered: "", split: null }); setEmptied(before); }}>Esvaziar</Button>}
              </div>
              <ul aria-label="Itens da venda">
                {lines.map(line => {
                  const units = unitsInput(line.quantity) ?? 0, problem = locked ? null : lineProblem(line);
                  return (
                    <li key={line.productId} className="border-b border-[var(--border-subtle)] px-4 py-2.5">
                      <div className="flex justify-between gap-3 text-sm"><span className="min-w-0 break-words font-semibold leading-snug">{line.name}</span><strong className="shrink-0 tabular-nums">{money(line.priceCents * units)}</strong></div>
                      <div className="mt-1.5 flex items-center gap-2.5">
                        <span className="inline-flex overflow-hidden rounded-xl border border-[var(--border-subtle)]">
                          <button type="button" className="grid h-11 w-11 place-items-center text-lg font-semibold disabled:opacity-40" aria-label={`Menos um de ${line.name}`} disabled={locked || units <= 1} onClick={() => setQuantity(line.productId, String(units - 1))}>−</button>
                          <input className="h-11 w-[60px] border-x border-[var(--border-subtle)] bg-transparent text-center text-base font-semibold tabular-nums focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ring)] disabled:opacity-60" inputMode="numeric" aria-label={`Quantidade de ${line.name}`} aria-invalid={Boolean(problem)} value={line.quantity} maxLength={7} disabled={locked} onChange={event => setQuantity(line.productId, event.target.value)} />
                          <button type="button" className="grid h-11 w-11 place-items-center text-lg font-semibold disabled:opacity-40" aria-label={`Mais um de ${line.name}`} disabled={locked || units >= line.available} onClick={() => setQuantity(line.productId, String(units + 1))}>+</button>
                        </span>
                        <span className={cn("min-w-0 flex-1 tabular-nums", quiet)}>{money(line.priceCents)} cada</span>
                        {locked ? null : <Button type="button" variant="ghost" size="icon-lg" aria-label={`Tirar ${line.name}`} onClick={() => change({ lines: sale.lines.filter(item => item.productId !== line.productId) })}><X aria-hidden="true" className="size-[18px]" /></Button>}
                      </div>
                      <Problem className="mt-1 text-[13px]">{problem}</Problem>
                    </li>
                  );
                })}
              </ul>
              {busy === "sending" ? <p role="status" className="px-4 py-5 text-center text-sm font-semibold">Registrando a venda de {money(attempt?.totalCents ?? 0)}…</p>
                : doubt ? (
                  <div role="alert" data-sale-doubt className="m-4 grid gap-3 rounded-xl border border-[var(--warning)] p-4">
                    <div><h2 className="text-[17px] font-bold text-[var(--warning)]">Não deu para confirmar a venda</h2><p className="mt-1.5 text-sm">A resposta se perdeu no meio do registro. A venda de <strong className="tabular-nums">{money(attempt!.totalCents)}</strong> pode já ter entrado. Não registre outra: confira primeiro.</p></div>
                    <Problem>{error}</Problem>
                    <Button type="button" className={cn(go, "min-h-13 w-full text-base")} disabled={busy === "checking"} onClick={() => void recheck()}>{busy === "checking" ? "Conferindo…" : "Conferir esta venda"}</Button>
                  </div>
                ) : other ? (
                  <div role="alert" data-sale-other className="m-4 grid gap-3 rounded-xl border border-[var(--warning)] p-4">
                    <div><h2 className="text-[17px] font-bold text-[var(--warning)]">A tentativa anterior tinha entrado</h2><p className="mt-1.5 text-sm">Ela registrou a venda {other.receiptNumber}, de <strong className="tabular-nums">{money(other.totalCents)}</strong>. A venda da tela, de <strong className="tabular-nums">{money(total.totalCents)}</strong>, ainda não foi registrada.</p></div>
                    <Button type="button" variant="outline" className="min-h-11 w-full" onClick={() => finished(other, true)}>É a mesma venda</Button>
                    <Button type="button" className={cn(go, "w-full")} onClick={() => { save({ ...stored, key: newKey("sale"), uncertain: false }); setOther(null); setNotice(""); }}>É outra venda, continuar</Button>
                  </div>
                ) : (
                  <div className="grid gap-3 px-4 py-3.5">
                    <div className={cn("grid min-w-0 gap-2", supervisor && "@xs:grid-cols-[minmax(0,1fr)_7.5rem]")}>
                      <CustomerField value={sale.customer} onChange={customer => change({ customer })} />
                      {supervisor ? <label className={fieldLabel}>Desconto<Input inputMode="decimal" placeholder="0,00 ou 5%" value={sale.discount} maxLength={20} onChange={event => change({ discount: event.target.value })} /></label> : null}
                    </div>
                    <div className="flex items-end justify-between gap-3"><span className={cn("tabular-nums", quiet)}>{plural(total.units, "unidade", "unidades")}{total.discountCents ? `, ${money(total.discountCents)} de desconto` : ""}</span><strong data-sale-total className="text-right text-[30px] font-bold leading-none tabular-nums [overflow-wrap:anywhere]">{money(total.totalCents)}</strong></div>
                    {sale.split ? (
                      <div role="group" aria-label="Valor em cada forma de pagamento" className="grid grid-cols-2 gap-2">
                        {paymentMethods.map(method => <label key={method} className={fieldLabel}>{paymentMethodLabel[method]}<Input inputMode="decimal" placeholder="0,00" value={sale.split![method] ?? ""} maxLength={20} onChange={event => change({ split: { ...sale.split, [method]: event.target.value } })} /></label>)}
                      </div>
                    ) : (
                      <div role="group" aria-label="Forma de pagamento" className="flex flex-wrap gap-2">
                        {paymentMethods.map(method => (
                          <button key={method} type="button" aria-pressed={sale.method === method} onClick={() => change({ method, tendered: "" })}
                            className={cn("min-h-11 flex-[1_1_28%] rounded-xl border px-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ring)]", sale.method === method ? "border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))]" : "border-[var(--border-subtle)] hover:border-[var(--accent-primary)]")}>{paymentMethodLabel[method]}</button>
                        ))}
                      </div>
                    )}
                    {total.cash ? <div className="flex items-end gap-3"><label className={cn(fieldLabel, "flex-1")}>Dinheiro recebido<Input inputMode="decimal" placeholder="Para o troco" value={sale.tendered} maxLength={20} onChange={event => change({ tendered: event.target.value })} /></label><strong role="status" className="flex min-h-11 flex-1 items-center text-[17px] tabular-nums">{total.changeCents ? `Troco: ${money(total.changeCents)}` : ""}</strong></div> : null}
                    <Problem>{error}</Problem>
                    <Button type="button" className={cn(go, "min-h-13 w-full text-base")} disabled={Boolean(total.problem)} onClick={() => void finish()}>Finalizar venda</Button>
                    <p role="status" className={cn("-mt-1 text-center empty:hidden", quiet)}>{total.problem ?? notice}</p>
                    <Button type="button" variant="ghost" className="min-h-11" onClick={() => change({ split: sale.split ? null : {}, method: null, tendered: "" })}>{sale.split ? "Pagar de uma forma só" : "Dividir o pagamento"}</Button>
                  </div>
                )}
            </>
          )}
        </section>
      </div>
      {active && step === "products" && lines.length ? (
        <div data-pos-summary className="pos-mobile-summary @4xl:hidden">
          <span className="min-w-0"><span className={cn("block truncate tabular-nums", quiet)}>{plural(total.units, "unidade", "unidades")}</span><strong className="block truncate text-lg tabular-nums">{money(total.totalCents)}</strong></span>
          <Button type="button" className={go} onClick={() => { setStep("sale"); window.scrollTo({ top: 0 }); requestAnimationFrame(() => saleRef.current?.focus({ preventScroll: true })); }}>Ver venda</Button>
        </div>
      ) : null}
    </div>
  );
}
