import { useState } from "react";
import { Link } from "wouter";
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogTrigger } from "@/components/ui/dialog";
import { Blocks, Check } from "lucide-react";
import { formatPlanPrice } from "@/lib/billing-plan-catalog";
import {
  estimateMonthlyCents,
  isSelectableModule,
  normalizeModularCatalog,
  requiredBy,
  selectWithDependencies,
  type ModularCatalog,
} from "@/lib/commercial-catalog";
import { trpc } from "@/lib/trpc";

/** Preços, dependências e disponibilidade vêm do catálogo oficial (`/billing/catalog`). */
export function PersonalizedPlan() {
  const catalogQuery = trpc.billing.catalog.useQuery(undefined, { retry: false, staleTime: 5 * 60_000 });
  const catalog = normalizeModularCatalog(catalogQuery.data);
  const [step,setStep] = useState(0);
  const [selected,setSelected] = useState<string[]>([]);
  const [users,setUsers] = useState(2);
  const [notice,setNotice] = useState("");
  return <Dialog><article id="plano-personalizado" className="rounded-3xl border border-orange-500/40 bg-[var(--surface-base)] p-5 md:p-8">
    <div className="flex flex-wrap items-center justify-between gap-4"><div><h2 className="text-2xl font-semibold">Personalize seu plano</h2><p className="mt-2 text-sm text-[var(--text-secondary)]">Escolha somente as áreas que sua empresa precisa.</p></div><DialogTrigger asChild><button type="button" onClick={()=>setStep(0)} className="rounded-xl bg-orange-700 px-5 py-3 font-semibold text-white">Personalize seu plano →</button></DialogTrigger></div>
  </article><DialogContent className="sm:max-w-5xl max-h-[90dvh] overflow-y-auto"><DialogTitle>Personalize seu plano</DialogTitle><DialogDescription>Configure sua proposta em quatro etapas.</DialogDescription>
  {catalog
    ? <Configurator catalog={catalog} step={step} setStep={setStep} selected={selected} setSelected={setSelected} users={Math.min(catalog.users.max,Math.max(catalog.users.min,users))} setUsers={setUsers} notice={notice} setNotice={setNotice}/>
    : <p role="status" className="rounded-xl border border-[var(--border-subtle)] p-5 text-sm text-[var(--text-secondary)]">{catalogQuery.isLoading ? "Carregando catálogo de módulos…" : "Catálogo de módulos indisponível no momento. Tente novamente mais tarde ou fale com a equipe comercial."}</p>}
  </DialogContent></Dialog>;
}

type ConfiguratorProps = {
  catalog: ModularCatalog;
  step: number; setStep: (update: (value: number) => number) => void;
  selected: string[]; setSelected: (value: string[]) => void;
  users: number; setUsers: (value: number) => void;
  notice: string; setNotice: (value: string) => void;
};

function Configurator({ catalog, step, setStep, selected, setSelected, users, setUsers, notice, setNotice }: ConfiguratorProps) {
  const chosen = catalog.modules.filter(module => selected.includes(module.id));
  const extraUsers = Math.max(0, users - catalog.core.includedUsers);
  const extraUsersCents = extraUsers * (catalog.extraUserCents ?? 0);
  const total = estimateMonthlyCents(catalog, selected, users);
  const href = "/contato?" + new URLSearchParams({plano:"Personalizado",modulos:chosen.map(module=>module.name).join(", "),usuarios:String(users),estimativa:formatPlanPrice(total),catalogo:catalog.version}) + "#solicitar-demonstracao";
  const names = (ids: string[]) => catalog.modules.filter(module => ids.includes(module.id)).map(module => module.name).join(", ");
  const toggle = (id: string) => {
    if (selected.includes(id)) {
      setSelected(selected.filter(item => item !== id));
      setNotice("");
      return;
    }
    const next = selectWithDependencies(catalog, selected, id);
    const added = next.filter(item => item !== id && !selected.includes(item));
    setSelected(next);
    setNotice(added.length ? `Incluído automaticamente: ${names(added)} (exigido por ${names([id])}).` : "");
  };
  return <>
  <ol className="grid grid-cols-4 gap-2 text-xs" aria-label="Etapas">{["Base","Módulos","Extras","Resumo"].map((label,i)=><li key={label} aria-current={step===i?"step":undefined} className={"border-b-2 pb-2 "+(step===i?"border-orange-500 font-bold":"border-[var(--border-subtle)]")}>{i+1}. {label}</li>)}</ol>
  <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"><div>
  {step===0 && <div><div className="flex items-center gap-3"><Blocks className="size-6 text-orange-500" aria-hidden="true"/><h2 className="text-2xl font-semibold">Monte seu Nexo</h2></div>
    <p className="mt-2 text-sm text-[var(--text-secondary)]">Escolha as áreas que deseja usar. Simulação de proposta comercial, sujeita a validação de disponibilidade e dependências. Não ativa módulos nem gera cobrança.</p>
    <div className="mt-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-orange-500/30 p-4"><div><strong>{catalog.core.name}</strong><p className="text-xs">Base da plataforma · {catalog.core.includedUsers} usuários</p></div><strong>{formatPlanPrice(catalog.core.priceCents)}/mês</strong></div>
    </div>}
    {step===1 && <fieldset className="mt-5"><legend className="mb-3 font-semibold">Áreas de interesse</legend><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {catalog.modules.map(module=>{
        const checked = selected.includes(module.id);
        const unavailable = !isSelectableModule(module);
        const dependents = requiredBy(catalog, selected, module.id);
        const locked = checked && dependents.length > 0;
        const note = module.priceCents === null && module.availability !== "unavailable" ? "Preço a definir" : unavailable ? "Em preparação" : locked ? `Necessário para ${dependents.map(item=>item.name).join(", ")}` : module.excludedCosts ?? module.availabilityNote;
        return <label key={module.id} className={"flex items-center gap-3 rounded-xl border p-3 "+(unavailable||locked?"cursor-not-allowed ":"cursor-pointer ")+(unavailable?"opacity-60 ":"")+(checked?"border-orange-500":"border-[var(--border-subtle)]")}><input type="checkbox" checked={checked} disabled={unavailable||locked} onChange={()=>toggle(module.id)} className="size-4 accent-orange-500"/><span className="flex-1 text-sm">{module.name}{module.priceCents !== null && <span className="block text-xs text-[var(--text-secondary)]">+ {formatPlanPrice(module.priceCents)}/mês</span>}{note && <span className="mt-0.5 block text-xs text-[var(--text-secondary)]">{note}</span>}</span>{checked&&<Check className="size-4 text-orange-500" aria-hidden="true"/>}</label>;
      })}
    </div><p aria-live="polite" className="mt-3 min-h-5 text-xs text-[var(--text-secondary)]">{notice}</p></fieldset>}
    {step===2 && <label className="mt-5 flex flex-wrap items-center gap-3 text-sm">Usuários{catalog.extraUserCents ? ` (${formatPlanPrice(catalog.extraUserCents)} por adicional)` : ""}<input type="number" min={catalog.users.min} max={catalog.users.max} value={users} disabled={!catalog.extraUserCents} onChange={e=>setUsers(Math.max(catalog.users.min,Math.min(catalog.users.max,Math.trunc(Number(e.target.value)||catalog.users.min))))} className="w-20 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)] p-2"/></label>}
    {step===3 && <div className="space-y-2"><h3 className="font-semibold">Revise sua seleção</h3><p>{catalog.core.name} · {users} usuários</p>{chosen.map(module=><p key={module.id}>{module.name}</p>)}<p className="text-sm">A proposta é estimativa e depende de validação comercial. Não ativa módulos nem gera cobrança.</p></div>}
    <div className="mt-6 flex justify-between gap-3"><button type="button" disabled={step===0} onClick={()=>setStep(x=>x-1)} className="rounded-lg border px-4 py-2 disabled:opacity-40">Voltar</button>{step<3 && <button type="button" onClick={()=>setStep(x=>x+1)} className="rounded-lg bg-orange-700 px-4 py-2 text-white">Continuar</button>}</div>
    </div><aside className="rounded-xl border border-orange-500/40 p-4 self-start"><h3 className="font-semibold">Resumo do plano</h3><p className="mt-3 text-sm">{catalog.core.name} · {formatPlanPrice(catalog.core.priceCents)}</p>{chosen.map(module=><p key={module.id} className="mt-2 text-sm">{module.name} · {formatPlanPrice(module.priceCents ?? 0)}</p>)}<p className="mt-2 text-sm">{users} usuários · extras {formatPlanPrice(extraUsersCents)}</p>
    <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-[var(--border-subtle)] pt-5"><div aria-live="polite"><p className="text-sm">Estimativa mensal · {chosen.length} áreas</p><p className="text-3xl font-semibold text-orange-500">{formatPlanPrice(total)}</p></div>{step===3 && <Link href={href} className="rounded-xl bg-orange-600 px-5 py-3 text-sm font-semibold text-white">Solicitar proposta</Link>}</div>
    <p className="mt-3 text-xs text-[var(--text-secondary)]">Tarifas de APIs externas, fiscal, mensagens e integrações não estão incluídas. Contratação modular ainda em preparação.</p>
  </aside></div></>;
}
