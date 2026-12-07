import { useState } from "react";
import { Link } from "wouter";
import { Blocks, Check } from "lucide-react";
import { formatPlanPrice } from "@/lib/billing-plan-catalog";

const modules = [
  ["Comercial e CRM",1990],["Gestão de serviços",2490],["Financeiro",2990],
  ["Estoque e produtos",2490],["Compras e fornecedores",1990],["E-commerce",3990],
  ["Gestão de equipe",1990],["Inteligência empresarial",2990],["Governança avançada",2490],["WhatsApp",1990],
] as const;
const base = 3990;

export function PersonalizedPlan() {
  const [selected,setSelected] = useState<string[]>([]);
  const [users,setUsers] = useState(2);
  const total = base + modules.reduce((sum,[name,price])=>sum+(selected.includes(name)?price:0),0) + Math.max(0,users-2)*990;
  const href = "/contato?" + new URLSearchParams({plano:"Personalizado",modulos:selected.join(", "),usuarios:String(users),estimativa:formatPlanPrice(total)}) + "#solicitar-demonstracao";
  return <article id="plano-personalizado" className="rounded-3xl border border-orange-500/40 bg-[var(--surface-base)] p-5 md:p-8">
    <div className="flex items-center gap-3"><Blocks className="size-6 text-orange-500" aria-hidden="true"/><h2 className="text-2xl font-semibold">Monte seu Nexo</h2></div>
    <p className="mt-2 text-sm text-[var(--text-secondary)]">Escolha as áreas que deseja usar. Simulação de proposta comercial, sujeita a validação de disponibilidade e dependências. Não ativa módulos nem gera cobrança.</p>
    <div className="mt-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-orange-500/30 p-4"><div><strong>Nexo Core</strong><p className="text-xs">Base da plataforma · 2 usuários</p></div><strong>{formatPlanPrice(base)}/mês</strong></div>
    <fieldset className="mt-5"><legend className="mb-3 font-semibold">Áreas de interesse</legend><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {modules.map(([name,price])=><label key={name} className={"flex cursor-pointer items-center gap-3 rounded-xl border p-3 "+(selected.includes(name)?"border-orange-500":"border-[var(--border-subtle)]")}><input type="checkbox" checked={selected.includes(name)} onChange={()=>setSelected(old=>old.includes(name)?old.filter(x=>x!==name):[...old,name])} className="size-4 accent-orange-500"/><span className="flex-1 text-sm">{name}<span className="block text-xs text-[var(--text-secondary)]">+ {formatPlanPrice(price)}/mês</span></span>{selected.includes(name)&&<Check className="size-4 text-orange-500" aria-hidden="true"/>}</label>)}
    </div></fieldset>
    <label className="mt-5 flex flex-wrap items-center gap-3 text-sm">Usuários (R$ 9,90 por adicional)<input type="number" min={2} max={100} value={users} onChange={e=>setUsers(Math.max(2,Math.min(100,Math.trunc(Number(e.target.value)||2))))} className="w-20 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)] p-2"/></label>
    <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-[var(--border-subtle)] pt-5"><div aria-live="polite"><p className="text-sm">Estimativa mensal · {selected.length} áreas</p><p className="text-3xl font-semibold text-orange-500">{formatPlanPrice(total)}</p></div><Link href={href} className="rounded-xl bg-orange-600 px-5 py-3 text-sm font-semibold text-white">Consultar plano personalizado</Link></div>
    <p className="mt-3 text-xs text-[var(--text-secondary)]">Tarifas de APIs externas, fiscal, mensagens e integrações não estão incluídas. Contratação modular ainda em preparação.</p>
  </article>;
}
