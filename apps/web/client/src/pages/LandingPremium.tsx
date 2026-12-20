import { ArrowRight, BarChart3, Calendar, CheckCircle2, CreditCard, Home, Package, Shield, Users, Wrench, FileText, Settings, Play, Layers } from "lucide-react";
import { NexoSymbol } from "@/components/NexoSymbol";
import "./landing-premium.css";

const modules = [
  { icon: Users, label: "Clientes" }, { icon: Calendar, label: "Agenda" },
  { icon: Package, label: "Estoque" }, { icon: BarChart3, label: "Relatórios" },
  { icon: CreditCard, label: "Financeiro" }, { icon: Settings, label: "Operações" },
];
const menu = [{icon:Home,label:"Visão geral"}, {icon:Users,label:"Clientes"}, {icon:FileText,label:"Orçamentos"}, {icon:Wrench,label:"Ordens de serviço"}, {icon:Calendar,label:"Agendamentos"}, {icon:CreditCard,label:"Financeiro"}, {icon:Package,label:"Estoque"}, {icon:BarChart3,label:"Relatórios"}];
const metrics = [["Faturamento hoje","R$ 12.480","18,4%"],["O.S. em andamento","24","12,5%"],["Agendamentos","18","20,0%"],["Recebimentos","R$ 9.320","16,8%"]];
export function PremiumHero({onStart}: {onStart: () => void}) {
  return <section className="lp-premium">
    <div className="container lp-hero-grid">
      <div className="lp-copy">
        <h1>Toda a sua<br/>empresa.<br/><span>Conectada.</span></h1>
        <p>Do comercial ao financeiro, do serviço ao estoque. O NexoGestão integra processos, pessoas e resultados em uma única plataforma.</p>
        <div className="lp-actions"><button type="button" onClick={onStart} className="lp-primary">Começar agora <ArrowRight size={18} aria-hidden="true"/></button><a href="#fluxo" className="lp-secondary"><Play size={16} aria-hidden="true"/> Ver demonstração</a></div>
        <ul className="lp-benefits"><li><Layers size={20}/> Gestão integrada</li><li><Shield size={20}/> Segurança e controle</li><li><CheckCircle2 size={20}/> Web e mobile</li></ul>
      </div>
      <figure className="lp-stage" aria-label="Dashboard demonstrativo com dados fictícios">
        <svg className="lp-orbit" viewBox="0 0 600 440" aria-hidden="true"><g transform="rotate(-12 300 220)"><ellipse cx="300" cy="220" rx="276" ry="181" className="lp-orbit-base"/><ellipse cx="300" cy="220" rx="276" ry="181" pathLength="1000" className="lp-orbit-pulse"/></g></svg>
        <div className="lp-panel">
          <div className="lp-dashboard">
            <aside className="lp-dash-side"><div className="lp-brand"><NexoSymbol className="h-4 w-5"/> Nexo<span>Gestão</span></div>{menu.map(({icon:Icon,label},i)=><div className={i===0?"lp-menu lp-active":"lp-menu"} key={label}><Icon size={12}/>{label}</div>)}</aside>
            <div className="lp-dash-main"><div className="lp-dash-top">Visão geral <span className="lp-avatar">N</span></div><strong className="lp-dash-title">Visão geral da empresa</strong><p className="lp-demo-label">Dados ilustrativos · Demonstração</p>
              <div className="lp-metrics">{metrics.map(([label,value,change])=><div className="lp-metric" key={label}><small>{label}</small><strong>{value}</strong><span>↑ {change}</span></div>)}</div>
              <div className="lp-charts"><div className="lp-chart"><strong>Faturamento (últimos 7 dias)</strong><svg viewBox="0 0 250 105" aria-hidden="true"><defs><linearGradient id="lp-area" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#ff7900" stopOpacity=".65"/><stop offset="1" stopColor="#ff7900" stopOpacity="0"/></linearGradient></defs><path d="M4 25H246M4 50H246M4 75H246" stroke="#ffffff12"/><path d="M4 94 C20 86 32 63 48 72 S75 80 90 56 S112 48 128 60 S150 32 168 38 S193 44 210 14 L246 28 V105 H4Z" fill="url(#lp-area)"/><path className="lp-chart-line" pathLength="1000" d="M4 94 C20 86 32 63 48 72 S75 80 90 56 S112 48 128 60 S150 32 168 38 S193 44 210 14 L246 28" fill="none" stroke="#ff9d46" strokeWidth="2.2"/><circle cx="210" cy="14" r="3" fill="#fff1db"/></svg></div><div className="lp-chart"><strong>Ordens de serviço</strong><div className="lp-ring"><span>72%<small>Concluídas</small></span></div></div></div>
            </div>
          </div>
        </div>
        {modules.map(({icon:Icon,label},i)=><div key={label} className={"lp-satellite lp-satellite-"+i} title={label} aria-hidden="true"><Icon/></div>)}
      </figure>
    </div>
    <svg className="lp-waves" viewBox="0 0 1200 180" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="lp-wave" x1="0" y1="0" x2=".3" y2="1"><stop stopColor="#ff8b19" stopOpacity=".86"/><stop offset="1" stopColor="#601600" stopOpacity=".03"/></linearGradient></defs><g className="lp-wave-back"><path d="M0 55C180 165 320 30 530 101S920 190 1200 5V180H0Z" fill="url(#lp-wave)" stroke="#ff9f70" strokeOpacity=".45"/></g><g className="lp-wave-front"><path d="M0 12C210 190 265 25 480 110S900 200 1200 65V180H0Z" fill="url(#lp-wave)"/><path d="M0 12C210 190 265 25 480 110S900 200 1200 65" className="lp-wave-line" fill="none" stroke="#ffce9b" strokeWidth="2"/></g></svg>
  </section>;
}

const nodes = [
  {icon:Users,label:"Clientes",x:0,y:0},{icon:FileText,label:"Orçamentos",x:0,y:1},{icon:Calendar,label:"Agendamentos",x:0,y:2},{icon:Package,label:"Produtos",x:0,y:3},
  {icon:BarChart3,label:"Vendas",x:1,y:0},{icon:Wrench,label:"Serviços",x:1,y:1},{icon:CreditCard,label:"Financeiro",x:1,y:2}
];
const connections=["M155 42H180Q200 42 200 62Q200 75 215 75H245","M155 132H180Q200 132 200 75H245","M155 132H180Q200 132 200 177H245","M155 222H180Q200 222 200 177H245","M155 222H180Q200 222 200 279H245","M155 312H180Q200 312 200 279H245","M390 75H417Q450 75 450 177H487","M390 177H487","M390 279H417Q450 279 450 177H487"];
// Compact mobile layout: the original seven modules and the hub stay visible
// together, without a horizontally scrollable SVG.
const mobileConnections = [
  "M143 33H150Q160 33 160 43V56Q160 66 170 66H177",
  "M143 99H150Q160 99 160 89V76Q160 66 170 66H177",
  "M143 99H150Q160 99 160 109V122Q160 132 170 132H177",
  "M143 165H150Q160 165 160 155V142Q160 132 170 132H177",
  "M143 165H150Q160 165 160 175V188Q160 198 170 198H177",
  "M143 231H150Q160 231 160 221V208Q160 198 170 198H177",
  "M297 66H301Q309 66 309 74V278Q309 290 297 290H247Q237 290 237 302",
  "M297 132H309",
  "M297 198H309",
];
function NetworkPaths({ paths }: { paths: readonly string[] }) {
  return <g aria-hidden="true">{paths.map((d,i)=><g key={d}><path d={d} className="lp-connection"/><path d={d} pathLength="100" className="lp-connection-pulse" style={{animationDelay: (i * -.31)+"s"}}/></g>)}</g>;
}
function EcosystemDiagram({ mobile = false }: { mobile?: boolean }) {
  return <svg className={mobile?"lp-network-mobile":"lp-network-desktop"} viewBox={mobile?"0 0 320 352":"0 0 650 354"} role="img" aria-label="Clientes, orçamentos, agendamentos e produtos conectados a vendas, serviços e financeiro no NexoGestão">
    <NetworkPaths paths={mobile?mobileConnections:connections}/>
    {nodes.map(({icon:Icon,label,x,y})=>{
      const left=mobile?(x?177:5):(x?245:5);
      const top=mobile?(x?45+y*66:12+y*66):(x?50+y*102:17+y*90);
      const width=mobile?(x?120:138):150;
      const height=mobile?42:50;
      return <g key={label} className="lp-node"><rect x={left} y={top} width={width} height={height} rx={mobile?8:10}/><Icon x={left+(mobile?8:12)} y={top+(mobile?11:13)} width={mobile?20:24} height={mobile?20:24}/><text x={left+(mobile?34:45)} y={top+(mobile?25:30)}>{label}</text></g>;
    })}
    <g className="lp-hub">{mobile?<><rect x="165" y="302" width="144" height="44" rx="10"/><text x="237" y="329" textAnchor="middle">NexoGestão</text></>:<><rect x="487" y="150" width="158" height="54" rx="12"/><text x="566" y="182" textAnchor="middle">NexoGestão</text></>}</g>
  </svg>;
}
export function ConnectedEcosystem(){
  return <section className="lp-ecosystem" aria-labelledby="lp-ecosystem-title"><div className="container lp-eco-grid"><div className="lp-eco-copy"><span className="lp-eyebrow">ECOSSISTEMA CONECTADO</span><h2 id="lp-ecosystem-title">Centralize sua operação.<br/><span>Conecte seus fluxos.</span></h2><p>Clientes, orçamentos, agenda, estoque e financeiro trabalhando na mesma direção. Menos retrabalho, mais controle.</p><a href="#fluxo" className="lp-primary">Conheça o fluxo <ArrowRight size={18}/></a></div><div className="lp-network"><EcosystemDiagram/><EcosystemDiagram mobile/></div></div></section>;
}
