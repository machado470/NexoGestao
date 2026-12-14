import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { formatOrganizationDate, formatRecordedMoney } from "@/lib/organization-locale";
import type { TreasuryOverview } from "@shared/treasury";
import { useAuth } from "@/contexts/AuthContext";
import { TreasuryOperations, treasuryOperationsAllowed } from "./TreasuryOperations";
import { TreasurySourceReview } from "./TreasurySourceReview";

type Section = "accounts" | "payables" | "movements";
const sections: {key:Section; label:string}[] = [{key:"accounts",label:"Contas"},{key:"payables",label:"A pagar"},{key:"movements",label:"Extrato"}];
const muted = "text-sm text-[var(--text-muted)]";
const itemClass = "min-w-0 rounded-xl border border-[var(--border-subtle)] p-3 sm:p-4";
const money = (cents:number,currency:string) => formatRecordedMoney(cents,currency);
const civil = (date:string) => date.split("-").reverse().join("/");

export function TreasuryRecords({data,section,timezone}:{data:TreasuryOverview;section:Section;timezone?:string}) {
  if (!data[section].items.length) return <p role="status" className={muted}>{
    data[section].total > 0 ? "Nenhum registro nesta página." :
    section==="accounts" ? "Nenhuma conta financeira cadastrada." :
    section==="payables" ? "Nenhuma obrigação cadastrada." : "Nenhuma movimentação registrada."
  }</p>;
  return <div className="grid min-w-0 gap-2 lg:grid-cols-2">
    {section==="accounts" && data.accounts.items.map(a=><article className={itemClass} key={a.id}>
      <div className="flex flex-wrap items-baseline justify-between gap-1"><h3 className="min-w-0 break-words font-semibold">{a.name}</h3><span className={muted}>{a.currency}</span></div>
      <p className={muted}>Saldo registrado na tesouraria</p>
      <p className="break-words text-xl font-semibold tabular-nums">{money(a.balanceCents,a.currency)}</p>
      <p className={muted}>Saldo inicial declarado: {money(a.openingBalanceCents,a.currency)}</p>
    </article>)}
    {section==="payables" && data.payables.items.map(p=><article className={itemClass} key={p.id}>
      <div className="flex flex-wrap items-baseline justify-between gap-1"><h3 className="min-w-0 break-words font-semibold">{p.title}</h3><span className={muted}>{p.balanceCents===0?"Quitada":p.balanceCents<p.amountCents?"Parcial":"Em aberto"}</span></div>
      <p className={muted}>Parcela {p.installmentNumber}/{p.installmentCount} · Vence {civil(p.dueDate)}</p>
      <p className="break-words text-xl font-semibold tabular-nums">{money(p.balanceCents,p.currency)}</p>
      <p className={muted}>Valor original: {money(p.amountCents,p.currency)} · Pago: {money(p.amountCents-p.balanceCents,p.currency)}</p>
    </article>)}
    {section==="movements" && data.movements.items.map(m=><article className={itemClass} key={m.id}>
      <p className="font-semibold">{m.kind==="TRANSFER"?"Transferência interna":"Baixa de obrigação"}</p>
      <p className={muted}>{formatOrganizationDate(m.createdAt,timezone)}</p>
      <p className="break-words text-lg font-semibold tabular-nums">{money(m.amountCents,m.currency)}</p>
      <p className="break-words text-sm">Origem: {m.fromAccount.name}</p>
      <p className="break-words text-sm">{m.toAccount ? "Destino: "+m.toAccount.name : "Obrigação: "+m.payable?.title+" · "+m.payable?.installmentNumber+"/"+m.payable?.installmentCount}</p>
      <p className={muted+" break-words"}>Referência: {m.reference}</p>
      {m.reversal && <div className="mt-3 space-y-1 rounded-lg border border-[var(--border-subtle)] p-3 text-sm"><p className="font-semibold">Estornado integralmente</p><p className={muted}>{formatOrganizationDate(m.reversal.createdAt,timezone)}</p><p className="break-words">Motivo: {m.reversal.reason}</p><p className="break-words">Comprovante: {m.reversal.reference}</p><p className={muted}>Efeito financeiro neutralizado; original preservado no histórico.</p></div>}
    </article>)}
  </div>;
}

function TreasuryContent({timezone}:{timezone?:string}) {
  const { role } = useAuth();
  const [section,setSection]=useState<Section>("accounts");
  const [pages,setPages]=useState({accountPage:1,payablePage:1,movementPage:1});
  const key = section==="accounts"?"accountPage":section==="payables"?"payablePage":"movementPage";
  const query = trpc.treasury.overview.useQuery(pages,{retry:false,refetchOnWindowFocus:false});
  const data = !query.isError&&!query.isFetching?query.data:undefined;
  const current = data?.[section];
  return <div className="min-w-0 space-y-3">
    <p role="note" className={muted}>{data && treasuryOperationsAllowed(data) ? "Registros internos de tesouraria." : "Consulta somente leitura. Novas contas, obrigações, baixas, transferências e estornos ainda não estão habilitados."} Os registros não representam saldo bancário conciliado nem alteram os indicadores oficiais de recebimentos e despesas.</p>
    <div role="group" aria-label="Seções da tesouraria" className="grid grid-cols-3 gap-1">
      {sections.map(s=><Button key={s.key} type="button" variant={s.key===section?"default":"outline"} aria-pressed={s.key===section} className="min-h-11 min-w-0 px-1 text-xs sm:text-sm" onClick={()=>setSection(s.key)}>{s.label}</Button>)}
    </div>
    {query.isFetching && <p role="status" className={muted}>Consultando registros oficiais…</p>}
    {query.isError && <div role="alert" className="space-y-2"><p>Não foi possível consultar a tesouraria.</p><Button variant="outline" onClick={()=>void query.refetch()}>Tentar novamente</Button></div>}
    {data && current && <>
      <TreasuryOperations data={data} role={role} onSaved={()=>void query.refetch()}/>
      <TreasuryRecords data={data} section={section} timezone={timezone}/>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Button variant="outline" disabled={pages[key]<=1} onClick={()=>setPages(p=>({...p,[key]:p[key]-1}))}>Anterior</Button>
        <span role="status">Página {current.page} de {Math.max(1,current.pages)} · {current.total} registros</span>
        <Button variant="outline" disabled={pages[key]>=current.pages} onClick={()=>setPages(p=>({...p,[key]:p[key]+1}))}>Próxima</Button>
        <Button variant="outline" onClick={()=>void query.refetch()}>Atualizar</Button>
      </div>
    </>}
  </div>;
}

/** Lazy on explicit expansion, so the existing finance landing does not depend on treasury reads. */
export function TreasurySection({timezone}:{timezone?:string}) {
  const [open,setOpen]=useState(false);
  const [sourcesOpen,setSourcesOpen]=useState(false);
  return <section aria-labelledby="treasury-heading" className="min-w-0 space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 sm:p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><div className="min-w-0"><h2 id="treasury-heading" className="text-lg font-semibold">Tesouraria</h2><p className={muted}>Contas, obrigações e extrato interno</p></div><Button variant="outline" aria-expanded={open} aria-controls="treasury-content" onClick={()=>setOpen(v=>!v)}>{open?"Recolher":"Consultar"}</Button></div>
    <div id="treasury-content">{open && <TreasuryContent timezone={timezone}/>}</div>
    {!open && <p className={muted}>Consulta em preparação · Somente leitura</p>}
    <Button variant="outline" aria-expanded={sourcesOpen} aria-controls="treasury-source-content" onClick={()=>setSourcesOpen(v=>!v)}>{sourcesOpen?"Recolher origens":"Conferir origens financeiras"}</Button>
    <div id="treasury-source-content">{sourcesOpen&&<TreasurySourceReview timezone={timezone}/>}</div>
  </section>;
}
