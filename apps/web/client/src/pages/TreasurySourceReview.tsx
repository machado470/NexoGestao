import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { formatOrganizationDate, formatRecordedMoney } from "@/lib/organization-locale";
import type { TreasurySources } from "@shared/treasury";

type SourceTab = "receipts" | "expenses";
const muted = "text-sm text-[var(--text-muted)]";
const card = "min-w-0 space-y-1 rounded-xl border border-[var(--border-subtle)] p-3";
const money = (cents:number,currency:string|null) => formatRecordedMoney(cents,currency);

export function TreasurySourceRecords({data,tab,timezone}:{data:TreasurySources;tab:SourceTab;timezone?:string}) {
  if (!data[tab].items.length) return <p role="status" className={muted}>Nenhum documento nesta página.</p>;
  return <div className="grid min-w-0 gap-2 lg:grid-cols-2">
    {tab==="receipts" && data.receipts.items.map(r=><article key={r.id} className={card}>
      <h3 className="font-semibold">{r.origin==="CHARGES"?"Cobrança":"PDV"} · {r.kind==="RECEIPT"?"Recebimento":r.kind==="REFUND"?"Reembolso":"Reversão de reembolso"}</h3>
      <p className={muted}>{formatOrganizationDate(r.occurredAt,timezone)} · {r.method}</p>
      <p className="font-semibold tabular-nums">{money(r.amountCents,r.currency)}</p>
      {r.settlement ? <div className="space-y-1 border-t border-[var(--border-subtle)] pt-2 text-sm">
        <p>{r.settlement.status==="ACTIVE"?"Liquidação ativa":"Liquidação anulada"} · {formatOrganizationDate(r.settlement.settledAt,timezone)}</p>
        <p>Bruto: {money(r.settlement.grossCents,r.currency)} · Taxa: {money(r.settlement.feeCents,r.currency)}</p>
        <p className="font-medium">Líquido: {money(r.settlement.netCents,r.currency)}</p>
      </div> : <p className={muted}>{r.kind!=="RECEIPT"?"Evento de ajuste: exige conferência da movimentação real.":r.method==="CASH"?"Dinheiro em caixa: não presumir depósito bancário.":"Sem liquidação registrada."}</p>}
      {r.credit ? <div className="space-y-1 border-t border-[var(--border-subtle)] pt-2 text-sm">
        <p className="break-words font-medium">Crédito vinculado: {r.credit.account.name} · {money(r.credit.netCents,r.currency)}</p>
        <p className="break-words">Comprovante: {r.credit.reference}</p>
        {r.credit.compensation ? <><p className="font-medium">Crédito compensado</p><p className="break-words">{r.credit.compensation.reason} · {r.credit.compensation.reference}</p></> : r.credit.settlement.status==="VOIDED" ? <p role="note">A liquidação vinculada foi anulada. Conferir devolução antes de compensar o crédito.</p> : <p className={muted}>Crédito registrado internamente.</p>}
      </div> : <p className={muted}>Sem crédito vinculado à tesouraria.</p>}
      {r.relatedAdjustments && <p role="note" className="text-sm">Há reembolsos ou reversões no documento de origem. Não presumir débito bancário.</p>}
      <p className="break-all text-xs text-[var(--text-muted)]">Documento: {r.chargeId||r.salesOrderId||r.id}</p>
    </article>)}
    {tab==="expenses" && data.expenses.items.map(e=><article key={e.id} className={card}>
      <h3 className="break-words font-semibold">{e.title}</h3>
      <p className={muted}>{formatOrganizationDate(e.occurredAt,timezone)} · {e.recurrence==="NONE"?"Avulsa":"Recorrente"}</p>
      <p className="font-semibold tabular-nums">{money(e.amountCents,e.currency)}</p>
      {!e.isActive && <p className={muted}>Registro inativo.</p>}
      {e.link ? <><p className="break-words text-sm">Obrigação vinculada: {e.link.payable.title} · {money(e.link.amountCents,e.link.currency)}</p><p className="break-words text-sm">Comprovante: {e.link.reference}</p>{e.linkNeedsReview&&<p role="note" className="text-sm">A despesa mudou desde o vínculo. Conferir antes de operar.</p>}</> : <p className={muted}>Sem obrigação vinculada.</p>}
      <p className={muted}>Despesa registrada não comprova pagamento.</p>
    </article>)}
  </div>;
}

export function TreasurySourceReview({timezone}:{timezone?:string}) {
  const [tab,setTab]=useState<SourceTab>("receipts");
  const [pages,setPages]=useState({receiptPage:1,expensePage:1});
  const key=tab==="receipts"?"receiptPage":"expensePage";
  const query=trpc.treasury.sources.useQuery(pages,{retry:false,refetchOnWindowFocus:false});
  const data=!query.isError&&!query.isFetching?query.data:undefined;
  const current=data?.[tab];
  return <section className="min-w-0 space-y-3 border-t border-[var(--border-subtle)] pt-3" aria-label="Conferência das origens financeiras">
    <h3 className="font-semibold">Origens financeiras</h3>
    <p className={muted}>Consulta dos documentos oficiais, sem somar novamente receitas ou despesas. Valores não representam saldo bancário; não há lançamento automático.</p>
    <div role="group" aria-label="Tipo de documento" className="grid grid-cols-2 gap-2">
      <Button variant={tab==="receipts"?"default":"outline"} aria-pressed={tab==="receipts"} onClick={()=>setTab("receipts")}>Recebimentos e PDV</Button>
      <Button variant={tab==="expenses"?"default":"outline"} aria-pressed={tab==="expenses"} onClick={()=>setTab("expenses")}>Despesas</Button>
    </div>
    {query.isFetching&&<p role="status" className={muted}>Consultando documentos…</p>}
    {query.isError&&<div role="alert"><p>Não foi possível consultar as origens.</p><Button variant="outline" onClick={()=>void query.refetch()}>Tentar novamente</Button></div>}
    {data&&current&&<>
      <TreasurySourceRecords data={data} tab={tab} timezone={timezone}/>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Button variant="outline" disabled={pages[key]<=1} onClick={()=>setPages(p=>({...p,[key]:p[key]-1}))}>Anterior</Button>
        <span role="status">Página {current.page} de {Math.max(1,current.pages)} · {current.total} documentos</span>
        <Button variant="outline" disabled={pages[key]>=current.pages} onClick={()=>setPages(p=>({...p,[key]:p[key]+1}))}>Próxima</Button>
        <Button variant="outline" onClick={()=>void query.refetch()}>Atualizar</Button>
      </div>
    </>}
  </section>;
}
