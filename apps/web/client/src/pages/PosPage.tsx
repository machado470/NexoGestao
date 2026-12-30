import { useState, type ReactNode } from "react";
import { ReceiptText, ShoppingCart, Wallet } from "lucide-react";
import { useSearch } from "wouter";
import { BesideDetail, besideGrid, useBesideDetail } from "@/components/commerce/BesideDetail";
import { SegmentedTabs } from "@/components/nexo-ui";
import { ClosedRegister, MyRegister, OpenRegister } from "@/components/pos/MyRegister";
import { SaleDetail } from "@/components/pos/SaleDetail";
import { SalesPanel, type SalesFilter, todaySales } from "@/components/pos/SalesPanel";
import { SellPanel } from "@/components/pos/SellPanel";
import { RegisterDetail, TeamPanel } from "@/components/pos/TeamPanel";
import { draftKey } from "@/components/pos/pos-draft";
import { when } from "@/components/pos/pos-rules";
import { useAuth } from "@/contexts/AuthContext";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { useRouteView } from "@/hooks/useRouteView";
import { can } from "@/lib/rbac";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import type { CashSession } from "@shared/pos";
import { ReadState, Workspace, money as recorded } from "./CommercePages";

type View = "sell" | "sales" | "register" | "team";
type Target = { id: string; kind: "sale" | "register" };
const ids = { tabId: (key: string) => `pos-${key}-tab`, panelId: (key: string) => `pos-${key}-panel` };
const short = (long: string, small: string) => <><span className="max-sm:hidden">{long}</span><span className="sm:hidden">{small}</span></>;
const UUID = /^[0-9a-f-]{36}$/i;

/** Comercial · Lote 7 — PDV. Endereço: `?view=sales|register|team`, `?sale=ID` e `?q=` (produto vindo do Estoque). */
export function PosPage() {
  const { role, user } = useAuth();
  const { currency, timezone } = useOrganizationLocale();
  const supervisor = Boolean(role && can(role, "pos:supervise"));
  const params = new URLSearchParams(useSearch());
  const asked = params.get("sale") ?? "", product = params.get("q")?.trim().slice(0, 120) ?? "";
  const [view, setView] = useRouteView<View>(supervisor ? ["sell", "sales", "register", "team"] : ["sell", "sales", "register"], UUID.test(asked) ? "sales" : "sell");
  const [filter, setFilter] = useState<SalesFilter>(todaySales);
  const [closed, setClosed] = useState<CashSession | null>(null);
  const record = useBesideDetail<Target>(UUID.test(asked) ? { id: asked, kind: "sale" } : null, ids.tabId(view));
  const { detail, open, dismiss } = record;
  const current = trpc.pos.currentSession.useQuery(undefined, transientReadOptions);
  const session = current.data?.session ?? null;
  const utils = trpc.useUtils();
  const money = (cents: number) => recorded(cents, session?.currency ?? currency ?? "BRL");
  const go = (next: View) => { dismiss(); setView(next); };
  // Vendas, devoluções e caixa mudam juntos; o saldo da vitrine também.
  const refresh = () => { for (const read of [utils.pos.products, utils.pos.currentSession, utils.pos.sales, utils.pos.sessions, utils.finance.charges.receivedByOrigin]) void read.invalidate(); };
  const opened = () => { setClosed(null); refresh(); };
  const tabs = [
    { key: "sell" as const, label: "Vender" }, { key: "sales" as const, label: "Vendas" }, { key: "register" as const, label: short("Meu caixa", "Caixa") },
    ...(supervisor ? [{ key: "team" as const, label: short("Caixas da equipe", "Equipe") }] : []),
  ];
  const panel = (key: View, children: ReactNode) => <div role="tabpanel" id={ids.panelId(key)} aria-labelledby={ids.tabId(key)} hidden={view !== key} className="min-w-0">{children}</div>;
  const beside = (kind: Target["kind"], list: ReactNode) => {
    const mine = detail?.kind === kind ? detail : null;
    return (
      <div className={cn("grid min-w-0 items-start gap-4", mine?.beside && besideGrid)}>
        <div className="min-w-0">{list}</div>
        <BesideDetail record={{ ...record, detail: mine }} title={kind === "sale" ? "Detalhes da venda" : "Detalhes do caixa"} description={kind === "sale" ? "Itens, pagamento, devoluções e reembolsos" : "Movimento, conta da gaveta e fechamento"} icon={kind === "sale" ? <ReceiptText /> : <Wallet />}>
          {!mine ? null : kind === "sale" ? <SaleDetail key={mine.id} id={mine.id} supervisor={supervisor} timezone={timezone} onChanged={refresh} />
            : <RegisterDetail key={mine.id} id={mine.id} userId={user?.id} timezone={timezone} onChanged={refresh} onOwnClosed={setClosed} onSales={from => { setFilter({ ...todaySales, session: from }); go("sales"); }} />}
        </BesideDetail>
      </div>
    );
  };
  const register = (content: (session: CashSession) => ReactNode) => (
    <ReadState query={current}>{session ? content(session) : closed ? <ClosedRegister session={closed} money={money} onAgain={() => setClosed(null)} /> : <OpenRegister currency={currency} onOpened={opened} />}</ReadState>
  );
  const status = current.isError ? "Caixa indisponível" : !current.data ? "Consultando o caixa" : session ? `${session.operatorName ? `${session.operatorName}, caixa` : "Caixa"} aberto ${when(session.openedAt, timezone)}` : "Caixa fechado";
  return (
    <Workspace
      title="PDV" hideCommerceNav station={<ShoppingCart className="size-5" />}
      description={<span role="status" className="inline-flex items-center gap-2"><span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: session ? "var(--success)" : "var(--text-muted)" }} />{status}</span>}
      action={<SegmentedTabs tabs={tabs} value={view} onChange={go} label="Partes do PDV" ids={ids} className="w-full sm:w-auto" />}
    >
      {/* Vender continua montado: consultar outra parte não perde a venda nem a conferência em andamento. */}
      {panel("sell", register(() => (
        <SellPanel key={product} active={view === "sell"} storageKey={user?.id ? draftKey(user.organizationId ?? "", user.id) : null} supervisor={supervisor} canStock={Boolean(role && can(role, "inventory:manage"))}
          currency={currency} money={money} initialSearch={product} onSold={refresh} />
      )))}
      {panel("sales", view === "sales" ? beside("sale", <SalesPanel active supervisor={supervisor} timezone={timezone} filter={filter} onFilter={setFilter} selected={detail?.kind === "sale" ? detail.id : undefined} onReset={dismiss} onOpen={(id, from) => open({ id, kind: "sale" }, from)} />) : null)}
      {panel("register", register(own => <MyRegister session={own} supervisor={supervisor} timezone={timezone} money={money} onChanged={refresh} onClosed={result => { setClosed(result); refresh(); }} />))}
      {supervisor ? panel("team", view === "team" ? beside("register", <TeamPanel active timezone={timezone} selected={detail?.kind === "register" ? detail.id : undefined} onReset={dismiss} onOpen={(id, from) => open({ id, kind: "register" }, from)} onPending={() => { setFilter({ ...todaySales, period: "all", situation: "pending" }); go("sales"); }} />) : null) : null}
    </Workspace>
  );
}
