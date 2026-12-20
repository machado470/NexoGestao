import { BarChart3, Calendar, Layers, Users, Wrench, CreditCard, TrendingUp, Zap, Database } from "lucide-react";
import { NexoSymbol } from "@/components/NexoSymbol";
import "./unified-operation.css";

const notes = [
  { icon: Users, title: "Comercial", text: "Relacionamento" },
  { icon: Wrench, title: "Operação", text: "Serviços e processos" },
  { icon: Calendar, title: "Organização", text: "Agenda e equipe" },
  { icon: CreditCard, title: "Financeiro", text: "Controle e resultados" },
];
const benefits = [
  { icon: Database, title: "Informações centralizadas.", text: "Um histórico para toda a operação." },
  { icon: Zap, title: "Processos conectados.", text: "Menos tarefas repetitivas." },
  { icon: TrendingUp, title: "Crescimento estruturado.", text: "Controle em cada etapa." },
];
export function UnifiedOperation() {
  return (
    <section className="lp-unified" aria-labelledby="lp-unified-title">
      <div className="container lp-unified-inner">
        <span className="lp-unified-eyebrow">UMA NOVA FORMA DE GERENCIAR</span>
        <h2 id="lp-unified-title">Menos ferramentas.<br/>Mais possibilidades.<br/><span>Uma única plataforma.</span></h2>
        <p className="lp-unified-intro">Da primeira interação à última decisão, tudo faz parte da mesma operação.</p>
        <div className="lp-unified-scene" aria-label="Ilustração conceitual de uma operação unificada">
          <div className="lp-unified-beam" aria-hidden="true"/>
          <div className="lp-unified-plane lp-unified-plane-1" aria-hidden="true"><div className="lp-unified-plane-content"><div><Layers/><i/><i/><i/></div><svg viewBox="0 0 120 70"><rect x="8" y="35" width="15" height="30" rx="3" fill="#99451f"/><rect x="30" y="25" width="15" height="40" rx="3" fill="#ce692c"/><rect x="52" y="15" width="15" height="50" rx="3" fill="#ff9b45"/><rect x="74" y="5" width="15" height="60" rx="3" fill="#ffb96b"/></svg></div></div>
          <div className="lp-unified-plane lp-unified-plane-2" aria-hidden="true"><div className="lp-unified-plane-content"><div><BarChart3/><i/><i/><i/></div><div><i/><i/><i/><i/></div></div></div>
          <div className="lp-unified-plane lp-unified-plane-3" aria-hidden="true"><div className="lp-unified-plane-content"><div><strong><NexoSymbol className="h-5 w-6"/> Nexo<span>Gestão</span></strong><i/><i/><i/></div><svg viewBox="0 0 120 70"><path d="M0 65L20 40L40 48L60 22L80 32L120 3V70H0Z" fill="#ff8c30" opacity=".2"/><path d="M0 65L20 40L40 48L60 22L80 32L120 3" stroke="#ff9b45" strokeWidth="2" fill="none"/></svg></div></div>
          {notes.map(({icon:Icon,title,text},index)=><div key={title} className={"lp-unified-note lp-unified-note-"+index}><Icon aria-hidden="true"/><strong>{title}</strong><small>{text}</small></div>)}
        </div>
        <div className="lp-unified-benefits">{benefits.map(({icon:Icon,title,text})=><div key={title}><Icon aria-hidden="true"/><h3>{title}</h3><p>{text}</p></div>)}</div>
      </div>
    </section>
  );
}
