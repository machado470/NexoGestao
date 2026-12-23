import { useState } from "react";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { formatRecordedMoney } from "@/lib/organization-locale";
import { FinanceComparison } from "./FinanceComparison";
import type { TreasuryCashFlow } from "@shared/treasury";

type Receivable = {id:string|number;status?:unknown;currency?:unknown;balanceCents?:unknown;dueDate?:unknown};
const muted="text-sm text-[var(--text-muted)]";
const civil=(value:string)=>value.split("-").reverse().join("/");
const field="min-h-11 w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2 text-sm";
const historyChoices=[30,90,180] as const;
const forecastChoices=[30,60,90] as const;

/** Only a complete, current, authorized portfolio can yield a gross collection scenario. */
export function projectedReceivables(charges:readonly Receivable[]|undefined,currency:string,timezone:string,horizon:string):number|null{
  if(!charges)return null;
  const seen=new Set<string>();
  let total=0;
  try{
    const formatter=new Intl.DateTimeFormat("en-CA",{timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit"});
    for(const charge of charges){
      const key=String(charge.id);
      if(seen.has(key))return null;
      seen.add(key);
      if(charge.status!=="PENDING"&&charge.status!=="OVERDUE")continue;
      if(typeof charge.currency!=="string"||!/^[A-Z]{3}$/.test(charge.currency))return null;
      if(charge.currency!==currency)continue;
      if(typeof charge.balanceCents!=="number"||!Number.isSafeInteger(charge.balanceCents)||charge.balanceCents<0)return null;
      if(typeof charge.dueDate!=="string"&&!(charge.dueDate instanceof Date))return null;
      const parts=formatter.formatToParts(new Date(charge.dueDate));
      const day=["year","month","day"].map(type=>parts.find(p=>p.type===type)?.value).join("-");
      if(!/^\d{4}-\d{2}-\d{2}$/.test(day))return null;
      if(day<=horizon){
        total+=charge.balanceCents;
        if(!Number.isSafeInteger(total))return null;
      }
    }
    return total;
  }catch{return null;}
}

export function CashFlowRecords({data,receivables}:{data:TreasuryCashFlow;receivables?:readonly Receivable[]}){
  const money=(value:number|null)=>value===null?"Não disponível":formatRecordedMoney(value,data.currency);
  const expected=data.accountId?null:projectedReceivables(receivables,data.currency,data.timezone,data.horizon);
  const base=data.projection?.projectedBalanceCents;
  const optimistic=base!==null&&base!==undefined&&expected!==null&&Number.isSafeInteger(base+expected)?base+expected:null;
  return <div className="min-w-0 space-y-3">
    <p className={muted}>Realizado por data de registro: {civil(data.start)} a {civil(data.today)} · {data.currency} · {data.timezone}. Não é extrato bancário.</p>
    {!data.accountCount?<p role="status" className={muted}>Nenhuma conta registrada neste período. Sem contas, não há saldo para mostrar — isso não significa saldo zero no banco.</p>:<div className="grid gap-2 rounded-xl border border-[var(--border-subtle)] p-3 sm:grid-cols-2">
      <div><p className={muted}>Saldo atual registrado</p><p className="break-words text-xl font-semibold tabular-nums">{money(data.balanceCents)}</p></div>
      <div><p className={muted}>Saldos iniciais declarados (não são entradas)</p><p className="break-words font-semibold tabular-nums">{money(data.openingCents)}</p></div>
    </div>}
    <FinanceComparison currency={data.currency} items={[{label:"Entradas registradas no período",cents:data.incomingCents,tone:"success"},{label:"Saídas registradas no período",cents:data.outgoingCents,tone:"danger"}]}/>
    <p className={muted}>{data.accountId?"Inclui transferências da conta selecionada.":"Transferências internas excluídas do consolidado."} Estornos e compensações aparecem na data em que foram registrados.</p>
    <details className="rounded-xl border border-[var(--border-subtle)] p-3">
      <summary className="cursor-pointer text-sm font-medium">Movimentações por dia</summary>
      {!data.realized.length?<p className={muted}>Sem movimentações registradas no período.</p>:<div className="mt-2 space-y-1">{data.realized.map(day=><div key={day.day} className="grid gap-1 border-b border-[var(--border-subtle)] py-2 text-sm sm:grid-cols-3"><span>{civil(day.day)}</span><span>Entrada: {money(day.incomingCents)}</span><span>Saída: {money(day.outgoingCents)}</span></div>)}</div>}
    </details>
    {data.projection?<section className="min-w-0 space-y-3 rounded-xl border border-[var(--border-subtle)] p-3" aria-label="Projeção financeira">
      <h3 className="font-semibold">Projeção até {civil(data.horizon)}</h3>
      <FinanceComparison currency={data.currency} items={[{label:"Obrigações vencidas em aberto",cents:data.projection.overdueCents,tone:"danger"},{label:"Obrigações a vencer no horizonte",cents:data.projection.dueCents,tone:"accent"},{label:"Recebíveis brutos no horizonte",cents:expected,tone:"success"}]}/>
      {expected===null&&<p className={muted}>Recebíveis não estimados: é necessária uma carteira completa, atualizada e autorizada, com valores, moeda e vencimentos válidos.</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg border border-[var(--border-subtle)] p-3"><p className={muted}>Cenário sem novas entradas</p><p className="break-words text-lg font-semibold tabular-nums">{money(base??null)}</p><p className={muted}>Saldo registrado menos obrigações em aberto até o horizonte.</p></div>
        <div className="rounded-lg border border-[var(--border-subtle)] p-3"><p className={muted}>Cenário com recebimento integral</p><p className="break-words text-lg font-semibold tabular-nums">{money(optimistic)}</p><p className={muted}>Hipótese bruta: todas as cobranças elegíveis recebidas e obrigações pagas. Sem garantia, taxas ou previsão bancária.</p></div>
      </div>
      <details className="rounded-lg border border-[var(--border-subtle)] p-2"><summary className="cursor-pointer text-sm font-medium">Vencimentos futuros</summary>{data.projection.future.length?<div className="mt-2 space-y-1">{data.projection.future.map(day=><div key={day.day} className="flex flex-wrap justify-between gap-2 border-b border-[var(--border-subtle)] py-1 text-sm"><span>{civil(day.day)}</span><span>{money(day.amountCents)}</span></div>)}</div>:<p className={muted}>Nenhuma obrigação a vencer neste período.</p>}</details>
      <p className={muted}>Projeção consolidada por moeda. Não modifica saldo ou indicadores; não inclui despesas sem obrigação vinculada, receitas incertas ou movimentações ainda não registradas.</p>
    </section>:<p className={muted}>Projeções somente no consolidado por moeda: as obrigações ainda não possuem conta de pagamento definida.</p>}
  </div>;
}

function CashFlowContent({receivables}:{receivables?:readonly Receivable[]}){
  const [currency,setCurrency]=useState<string|undefined>();
  const [accountId,setAccountId]=useState<string|undefined>();
  const [historyDays,setHistoryDays]=useState<30|90|180>(30);
  const [forecastDays,setForecastDays]=useState<30|60|90>(30);
  const query=trpc.treasury.cashFlow.useQuery({currency,accountId,historyDays,forecastDays},{retry:false,refetchOnWindowFocus:false});
  const data=!query.isError&&!query.isFetching?query.data:undefined;
  const options=query.data;
  return <div className="space-y-3">
    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
      <label className="min-w-0 text-sm">Moeda<select className={field} value={currency??options?.currency??""} onChange={e=>{setCurrency(e.target.value||undefined);setAccountId(undefined)}}><option value="">Moeda da empresa</option>{options?.currencies.map(c=><option key={c} value={c}>{c}</option>)}</select></label>
      <label className="min-w-0 text-sm">Conta<select className={field} value={accountId??""} onChange={e=>setAccountId(e.target.value||undefined)} disabled={query.isFetching}><option value="">Todas da moeda</option>{options?.accountOptions.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      <label className="min-w-0 text-sm">Período realizado<select className={field} value={historyDays} onChange={e=>setHistoryDays(Number(e.target.value) as 30|90|180)}>{historyChoices.map(n=><option key={n} value={n}>{n} dias</option>)}</select></label>
      <label className="min-w-0 text-sm">Horizonte projetado<select className={field} value={forecastDays} onChange={e=>setForecastDays(Number(e.target.value) as 30|60|90)}>{forecastChoices.map(n=><option key={n} value={n}>{n} dias</option>)}</select></label>
    </div>
    {options?.accountOptionsLimited&&<p className={muted}>Filtro individual limitado às primeiras 100 contas da moeda; o consolidado considera todas.</p>}
    <Button variant="outline" onClick={()=>void query.refetch()} disabled={query.isFetching}>Atualizar fluxo</Button>
    {query.isFetching&&<p role="status" className={muted}>Consultando registros financeiros…</p>}
    {query.isError&&<p role="alert" className={muted}>Fluxo indisponível. Atualize a consulta ou revise os filtros.</p>}
    {data&&<CashFlowRecords data={data} receivables={receivables}/>}
  </div>;
}

export function TreasuryCashFlowSection({receivables}:{receivables?:readonly Receivable[]}){
  const [open,setOpen]=useState(false);
  return <section aria-labelledby="cash-flow-heading" className="min-w-0 space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 sm:p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><div className="min-w-0"><h2 id="cash-flow-heading" className="text-lg font-semibold">Fluxo de caixa</h2><p className={muted}>Realizado, vencimentos e cenários de saldo</p></div><Button variant="outline" aria-expanded={open} aria-controls="cash-flow-content" onClick={()=>setOpen(v=>!v)}>{open?"Recolher":"Consultar fluxo"}</Button></div>
    <div id="cash-flow-content">{open&&<CashFlowContent receivables={receivables}/>}</div>
  </section>;
}
