import { useState } from "react";
import { NexoSymbol } from "@/components/NexoSymbol";
import { MarketingButton } from "@/components/marketing/MarketingUI";
import type { LucideIcon } from "lucide-react";
import "./website-v2.css";

type Item = { title: string; text: string; icon: LucideIcon; soon?: boolean };
export function ProductShowcase({ items }: { items: Item[] }) {
  const [active, setActive] = useState(0);
  const item = items[active] ?? items[0];
  const Icon = item.icon;
  return <section className="container webv2-section" aria-labelledby="webv2-product-modules">
    <p className="webv2-kicker">EXPLORE O PRODUTO</p><h2 id="webv2-product-modules">Cada módulo. <span className="webv2-accent">Uma operação conectada.</span></h2>
    <div className="webv2-explorer"><div className="webv2-tabs" role="group" aria-label="Módulos do produto">{items.map((entry,i)=><button type="button" key={entry.title} aria-pressed={active===i} onClick={()=>setActive(i)}><entry.icon size={19} aria-hidden="true"/>{entry.title}</button>)}</div>
    <div className="webv2-demo" aria-live="polite"><div className="webv2-windowbar"><NexoSymbol className="h-5 w-6"/> NexoGestão <span>Visão conceitual</span></div><div className="webv2-demobody" key={item.title}><Icon size={44} aria-hidden="true"/><h3>{item.title}</h3><p>{item.text}</p><div className="webv2-demo-lines" aria-hidden="true"><i/><i/><i/></div><div className="webv2-demo-footer">Informações conectadas à operação</div></div></div></div>
  </section>;
}
export function ProductHero() {
  return <section className="container webv2-producthero webv2-section"><div><p className="webv2-kicker">CONHEÇA O NEXO</p><h1>Uma plataforma.<br/>Toda a sua <span className="webv2-accent">operação.</span></h1><p>O NexoGestão conecta clientes, agenda, execução, cobrança e governança em um fluxo único.</p><div className="webv2-actions"><MarketingButton link={{label:"Começar agora",href:"/register"}} arrow/><MarketingButton link={{label:"Ver funcionalidades",href:"/funcionalidades"}} variant="secondary"/></div></div><div className="webv2-heroart" aria-hidden="true"><div className="webv2-artback"/><div className="webv2-artwindow"><div className="webv2-windowbar"><NexoSymbol className="h-5 w-6"/> NexoGestão <span>Operação</span></div><div className="webv2-artgrid"><div>Clientes<i/><i/><i/></div><div>Agendamentos<i/><i/><i/></div><div>Ordens de serviço<i/><i/><i/></div><div>Financeiro<i/><i/><i/></div></div></div><div className="webv2-artnotice">✓ Operação conectada</div></div></section>;
}
export function ProductFlow({ steps }: { steps: string[][] }) {
  return <section className="container webv2-section"><p className="webv2-kicker">PONTA A PONTA</p><h2>Um fluxo. <span className="webv2-accent">Todo o contexto.</span></h2><ol className="webv2-flow">{steps.map(([title,text],i)=><li key={title}><span className="webv2-step">{String(i+1).padStart(2,"0")}</span><div><h3>{title}</h3><p>{text}</p></div></li>)}</ol></section>;
}
const categories = [{title:"Todos",names:[]},{title:"Comercial",names:["Clientes","Orçamentos e catálogo de serviços","WhatsApp"]},{title:"Operação",names:["Agenda","Ordens de serviço"]},{title:"Financeiro",names:["Financeiro"]},{title:"Gestão",names:["Timeline","Governança","Relatórios"]},{title:"Em desenvolvimento",names:["Automações"]}];
export function FeatureCatalog({ items }: { items: Item[] }) {
  const [active,setActive]=useState(0);
  const category=categories[active] ?? categories[0];
  const visible=active===0?items:items.filter(item=>category.names.includes(item.title));
  return <section className="container webv2-section"><p className="webv2-kicker">CATÁLOGO DE RECURSOS</p><h2>Explore por área.</h2><div className="webv2-filters" role="group" aria-label="Categorias">{categories.map((c,i)=><button key={c.title} type="button" aria-pressed={i===active} onClick={()=>setActive(i)}>{c.title}</button>)}</div><div className="webv2-catalog" aria-live="polite">{visible.map(item=><article key={item.title}><item.icon size={26} aria-hidden="true"/><div><h3>{item.title}</h3>{item.soon&&<span className="webv2-soon">Em breve</span>}<p>{item.text}</p></div></article>)}</div></section>;
}
export function AboutManifesto() {
  return <section className="container webv2-section webv2-producthero"><div><p className="webv2-kicker">NOSSO PROPÓSITO</p><h1>Acreditamos em empresas <span className="webv2-accent">mais conectadas.</span></h1><p>Criamos o NexoGestão para transformar operações complexas em processos claros, conectados e preparados para crescer.</p><p>Tecnologia com propósito. Gestão com clareza.</p></div><div className="webv2-symbolscene" aria-hidden="true"><i/><i/><i/><NexoSymbol className="webv2-symbol"/></div></section>;
}
