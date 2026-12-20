import { useState } from "react";
import { Link } from "wouter";
import { ArrowRight, Users, Layers, CreditCard, BarChart3 } from "lucide-react";
import { NexoSymbol } from "@/components/NexoSymbol";
import "./modular-plans.css";

const modules = [
  { key:"atendimento", label:"Atendimento", subtitle:"Clientes e agenda", icon:Users, title:"Organize seus relacionamentos.", description:"Centralize clientes, contatos e agendamentos." },
  { key:"operacao", label:"Operação", subtitle:"Serviços e processos", icon:Layers, title:"Conecte cada etapa da operação.", description:"Acompanhe serviços, responsáveis e processos em um único ambiente." },
  { key:"financeiro", label:"Financeiro", subtitle:"Cobranças e saldo", icon:CreditCard, title:"Tenha controle sobre seus recebimentos.", description:"Gerencie cobranças, pagamentos e saldos." },
  { key:"gestao", label:"Gestão", subtitle:"Controle e indicadores", icon:BarChart3, title:"Evolua com informações centralizadas.", description:"Acompanhe indicadores e tome decisões com mais controle." },
] as const;
const paths = ["M155 75C280 75 215 155 335 155","M645 82C520 82 585 155 465 155","M155 325C280 325 215 245 335 245","M645 325C520 325 585 245 465 245"];

export function ModularPlans() {
  const [active, setActive] = useState(1);
  const selected = modules[active] ?? modules[1];
  return (
    <section className="lp-modular" aria-labelledby="lp-modular-title">
      <div className="container lp-modular-inner">
        <span className="lp-modular-eyebrow">FLEXIBILIDADE PARA EVOLUIR</span>
        <h2 id="lp-modular-title">Empresas diferentes.<br/><span>Possibilidades ilimitadas.</span></h2>
        <p className="lp-modular-intro">Escolha uma estrutura de gestão que faça sentido para sua operação.</p>
        <div className="lp-modular-scene">
          <svg className="lp-modular-connections" viewBox="0 0 800 400" preserveAspectRatio="none" aria-hidden="true">
            {paths.map((d,i)=><g key={d} className={active===i?"lp-modular-path active":"lp-modular-path"}><path d={d}/><path d={d} pathLength="100" className="lp-modular-pulse" style={{animationDelay: (-i*.7)+"s"}}/></g>)}
          </svg>
          <div className="lp-modular-core" aria-hidden="true">
            <div className="lp-modular-brand"><NexoSymbol className="h-7 w-8"/><strong>Nexo<span>Gestão</span></strong></div>
            <p>Sua estrutura de gestão</p>
            {[95,76,52,86].map((width,i)=><div key={i} className={"lp-modular-track"+(active===i?" active":"")}><i style={{width:width+"%"}}/></div>)}
          </div>
          {modules.map(({key,label,subtitle,icon:Icon},i)=><button type="button" key={key} className={"lp-modular-node lp-modular-node-"+i+(active===i?" active":"")} aria-pressed={active===i} onClick={()=>setActive(i)}><Icon aria-hidden="true"/><span><strong>{label}</strong><small>{subtitle}</small></span></button>)}
        </div>
        <div className="lp-modular-selector" role="group" aria-label="Explore as áreas de gestão">
          {modules.map(({key,label},i)=><button type="button" key={key} aria-pressed={active===i} onClick={()=>setActive(i)} className={active===i?"active":""}>{label}</button>)}
        </div>
        <div className="lp-modular-summary">
          <div aria-live="polite"><h3>{selected.title}</h3><p>{selected.description}</p></div>
          <Link href="/precos" className="lp-modular-cta">Compare nossos planos <ArrowRight size={18} aria-hidden="true"/></Link>
        </div>
      </div>
    </section>
  );
}
