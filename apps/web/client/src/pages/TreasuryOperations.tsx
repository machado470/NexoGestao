import React, { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { formatRecordedMoney } from "@/lib/organization-locale";
import { treasuryAccountInput, treasuryPayablesInput, treasuryTransferInput, treasuryPaymentInput, treasuryReversalInput, TREASURY_WRITE_RELEASE_ENABLED, type TreasuryOverview } from "@shared/treasury";

type Operation = "account" | "payable" | "transfer" | "payment" | "reverse";
const labels: Record<Operation,string> = {account:"Nova conta",payable:"Nova obrigação",transfer:"Transferir",payment:"Registrar baixa",reverse:"Estornar"};
const field = "grid min-w-0 gap-1 text-sm";
const control = "min-h-11 w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2";
const muted = "text-sm text-[var(--text-muted)]";

/** Decimal input in currency units. Never round binary floating-point amounts. */
export function treasuryAmountCents(value:string): number {
  const match = /^(\d{1,10})(?:[.,](\d{1,2}))?$/.exec(value.trim());
  if (!match) throw new Error("Informe um valor com até duas casas decimais, sem separador de milhares.");
  const cents = Number(match[1])*100 + Number((match[2]||"").padEnd(2,"0"));
  if (!Number.isSafeInteger(cents)||cents>2147483647) throw new Error("Valor fora do limite permitido.");
  return cents;
}

export function treasuryOperationsAllowed(data: Pick<TreasuryOverview,"writesEnabled">): boolean {
  return TREASURY_WRITE_RELEASE_ENABLED && data.writesEnabled===true;
}

export function TreasuryOperations({data,role,onSaved}:{data:TreasuryOverview;role:string|null;onSaved:()=>void}) {
  if (!treasuryOperationsAllowed(data) || (role!=="ADMIN" && role!=="MANAGER")) return null;
  return <OperationEditor data={data} role={role} onSaved={onSaved}/>;
}

function OperationEditor({data,role,onSaved}:{data:TreasuryOverview;role:string;onSaved:()=>void}) {
  const [operation,setOperation]=useState<Operation|null>(null);
  const [busy,setBusy]=useState(false);
  const [uncertain,setUncertain]=useState(false);
  const [message,setMessage]=useState("");
  const [confirmed,setConfirmed]=useState(false);
  const [currency,setCurrency]=useState("");
  const [from,setFrom]=useState("");
  const [to,setTo]=useState("");
  const [payable,setPayable]=useState("");
  const [movement,setMovement]=useState("");
  const [name,setName]=useState("");
  const [amount,setAmount]=useState("");
  const [dates,setDates]=useState("");
  const [reference,setReference]=useState("");
  const [reason,setReason]=useState("");
  const key=useRef<string|null>(null);
  const inFlight=useRef(false);
  const createAccount=trpc.treasury.createAccount.useMutation({retry:false});
  const createPayables=trpc.treasury.createPayables.useMutation({retry:false});
  const transfer=trpc.treasury.transfer.useMutation({retry:false});
  const payPayable=trpc.treasury.payPayable.useMutation({retry:false});
  const reverseMovement=trpc.treasury.reverseMovement.useMutation({retry:false});
  const accounts=data.accounts.items.filter(a=>a.currency===currency);
  const payables=data.payables.items.filter(p=>p.currency===currency&&p.balanceCents>0);
  const movements=data.movements.items.filter(m=>!m.reversal);
  const reset=(next:Operation|null)=>{
    setOperation(next);setCurrency("");setFrom("");setTo("");setPayable("");setMovement("");setName("");setAmount("");setDates("");setReference("");setReason("");setMessage("");setConfirmed(false);setUncertain(false);key.current=null;
  };
  const submit=async()=>{
    if (!operation||!confirmed||inFlight.current||!treasuryOperationsAllowed(data)) return;
    let perform:()=>Promise<unknown>;
    try {
      if (!key.current) key.current=globalThis.crypto.randomUUID();
      const entryKey=key.current;
      if(operation==="account"){
        const input=treasuryAccountInput.parse({entryKey,name,currency,openingBalanceCents:treasuryAmountCents(amount)});
        perform=()=>createAccount.mutateAsync(input);
      }else if(operation==="payable"){
        const input=treasuryPayablesInput.parse({entryKey,title:name,currency,totalCents:treasuryAmountCents(amount),dueDates:dates.split(/\s+/).filter(Boolean)});
        perform=()=>createPayables.mutateAsync(input);
      }else if(operation==="transfer"){
        const input=treasuryTransferInput.parse({entryKey,fromAccountId:from,toAccountId:to,currency,amountCents:treasuryAmountCents(amount),reference});
        if(from===to) throw new Error("Escolha contas diferentes.");
        perform=()=>transfer.mutateAsync(input);
      }else if(operation==="payment"){
        const input=treasuryPaymentInput.parse({entryKey,fromAccountId:from,payableId:payable,currency,amountCents:treasuryAmountCents(amount),reference});
        perform=()=>payPayable.mutateAsync(input);
      }else{
        if(role!=="ADMIN") throw new Error("Estorno reservado ao administrador.");
        const input=treasuryReversalInput.parse({entryKey,movementId:movement,reason,reference});
        perform=()=>reverseMovement.mutateAsync(input);
      }
    }catch(error){setMessage(error instanceof Error?error.message:"Confira os campos.");return;}
    inFlight.current=true;setBusy(true);setMessage("");
    try{
      await perform();reset(null);onSaved();
    }catch{
      setUncertain(true);
      setMessage("Não foi possível confirmar o resultado. Consulte o extrato antes de abandonar esta tentativa. Repetir mantém a mesma chave e os mesmos dados.");
    }finally{inFlight.current=false;setBusy(false);}
  };
  const locked=busy||uncertain;
  return <section aria-label="Operações da tesouraria" className="min-w-0 space-y-3">
    {!operation&&<div className="flex flex-wrap gap-2">{(Object.keys(labels) as Operation[]).filter(k=>k!=="reverse"||role==="ADMIN").map(k=><Button key={k} variant="outline" onClick={()=>reset(k)}>{labels[k]}</Button>)}</div>}
    {operation&&<form className="min-w-0 space-y-3 rounded-xl border border-[var(--border-subtle)] p-3" onSubmit={e=>{e.preventDefault();void submit();}}>
      <h3 className="font-semibold">{labels[operation]}</h3>
      <p className={muted}>Registre somente movimentações comprovadas. Esta operação não envia dinheiro nem solicita reembolso bancário.</p>
      <fieldset disabled={locked} className="min-w-0 space-y-3">
        {(operation==="account"||operation==="payable")&&<label className={field}>Descrição<input className={control} required maxLength={200} value={name} onChange={e=>setName(e.target.value)}/></label>}
        {operation!=="reverse"&&<>
          <label className={field}>Moeda (código de três letras)<input className={control} required maxLength={3} value={currency} onChange={e=>{setCurrency(e.target.value.toUpperCase());setFrom("");setTo("");setPayable("");}}/></label>
          <label className={field}>{operation==="account"?"Saldo inicial declarado":"Valor total"} em unidades da moeda<input className={control} required inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
        </>}
        {operation==="payable"&&<label className={field}>Vencimentos das parcelas (AAAA-MM-DD, um por linha)<textarea className={control} required rows={4} value={dates} onChange={e=>setDates(e.target.value)}/></label>}
        {(operation==="transfer"||operation==="payment")&&<label className={field}>Conta de origem<select className={control} required value={from} onChange={e=>{setFrom(e.target.value);setTo("");}}><option value="">Selecione</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name} · {formatRecordedMoney(a.balanceCents,a.currency)}</option>)}</select></label>}
        {operation==="transfer"&&<label className={field}>Conta de destino<select className={control} required value={to} onChange={e=>setTo(e.target.value)}><option value="">Selecione</option>{accounts.filter(a=>a.id!==from).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
        {operation==="payment"&&<label className={field}>Obrigação<select className={control} required value={payable} onChange={e=>setPayable(e.target.value)}><option value="">Selecione</option>{payables.map(p=><option key={p.id} value={p.id}>{p.title} · {p.installmentNumber}/{p.installmentCount} · {formatRecordedMoney(p.balanceCents,p.currency)}</option>)}</select></label>}
        {operation==="reverse"&&<>
          <label className={field}>Movimentação<select className={control} required value={movement} onChange={e=>setMovement(e.target.value)}><option value="">Selecione</option>{movements.map(m=><option key={m.id} value={m.id}>{m.reference} · {formatRecordedMoney(m.amountCents,m.currency)}</option>)}</select></label>
          <label className={field}>Justificativa<textarea className={control} required minLength={10} maxLength={200} value={reason} onChange={e=>setReason(e.target.value)}/></label>
        </>}
        {operation!=="account"&&operation!=="payable"&&<label className={field}>Referência do comprovante<input className={control} required maxLength={200} value={reference} onChange={e=>setReference(e.target.value)}/></label>}
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>Conferi os valores e as evidências desta operação.</label>
      </fieldset>
      <p className={muted}>Seleções limitadas aos registros das páginas consultadas. Alterne a paginação antes de iniciar uma operação.</p>
      {message&&<p role="alert" className="break-words text-sm">{message}</p>}
      {uncertain&&<p className={muted}>Chave da tentativa: {key.current}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy||!confirmed}>{busy?"Registrando…":uncertain?"Repetir mesma tentativa":"Confirmar registro"}</Button>
        <Button type="button" variant="outline" disabled={locked} onClick={()=>reset(null)}>Cancelar</Button>
      </div>
    </form>}
  </section>;
}
