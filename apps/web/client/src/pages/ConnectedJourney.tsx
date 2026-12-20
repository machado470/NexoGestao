import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowLeft, ArrowRight, Calendar, Check, CreditCard, FileText, Pause, Play, Users, Wrench } from "lucide-react";
import "./connected-journey.css";

const steps = [
  { icon: Users, label: "Cliente", title: "Tudo começa com um cliente.", description: "Centralize contatos e informações para construir um relacionamento organizado desde o início.", module: "Comercial", notice: "Novo cliente cadastrado", detail: "Informações centralizadas", heading: "Cadastro de cliente" },
  { icon: Calendar, label: "Agenda", title: "Organize o próximo passo.", description: "Defina horários, responsáveis e serviços em uma agenda conectada à sua operação.", module: "Agendamentos", notice: "Horário reservado", detail: "Responsável: Rafael Lima", heading: "Agenda de serviços" },
  { icon: Wrench, label: "Execução", title: "Transforme planejamento em ação.", description: "Acompanhe a ordem de serviço, o responsável e o progresso de cada atendimento.", module: "Operacional", notice: "Serviço em andamento", detail: "Ordem de serviço #1847", heading: "Ordem de serviço #1847" },
  { icon: FileText, label: "Cobrança", title: "Serviço concluído. Valor registrado.", description: "Vincule a cobrança ao serviço executado e acompanhe os valores a receber.", module: "Financeiro", notice: "Cobrança registrada", detail: "Vinculada à OS #1847", heading: "Cobrança #1847" },
  { icon: CreditCard, label: "Pagamento", title: "Resultados que fecham o ciclo.", description: "Registre o recebimento, acompanhe o saldo e mantenha o histórico financeiro da operação.", module: "Recebimentos", notice: "Pagamento confirmado", detail: "Baixa manual registrada", heading: "Resumo do recebimento" },
] as const;

const panelId = "como-funciona-painel";
const tabId = (index: number) => "como-funciona-passo-" + (index + 1);
function JourneyDetail({ active }: { active: number }) {
  switch (active) {
    case 0: return <><div className="lp-j-person"><div className="lp-j-avatar">MR</div><div><strong>Marina Rodrigues</strong><small>Cliente · Pessoa física</small></div></div><div className="lp-j-field">Cadastro <span className="lp-j-pill"><Check size={13}/> Ativo</span></div><div className="lp-j-field">Histórico <b>Organizado</b></div></>;
    case 1: return <><p className="lp-j-month">Abril · 2026</p><div className="lp-j-calendar" aria-label="Calendário ilustrativo de abril de 2026">{["S","T","Q","Q","S","S","D"].map((day,index)=><span key={"weekday-"+index} className="lp-j-weekday">{day}</span>)}<span/><span/>{Array.from({length:30},(_,index)=><span key={index} className={index===7?"lp-j-day selected":"lp-j-day"}>{index+1}</span>)}</div><div className="lp-j-field">Manutenção preventiva <b>08/04 · 09:00</b></div></>;
    case 2: return <><div className="lp-j-person"><div className="lp-j-avatar">OS</div><div><strong>Manutenção preventiva</strong><small>Responsável: Rafael Lima</small></div></div><div className="lp-j-field">Prioridade <b className="lp-j-orange">Alta</b></div><div className="lp-j-progress-label"><span>Progresso</span><b>65%</b></div><div className="lp-j-progress" role="progressbar" aria-label="Progresso do serviço" aria-valuenow={65} aria-valuemin={0} aria-valuemax={100}><div/></div></>;
    case 3: return <><p className="lp-j-money">R$ 2.450,00</p><div className="lp-j-field">Ordem de serviço <b>#1847</b></div><div className="lp-j-field">Status <b className="lp-j-orange">A receber</b></div></>;
    default: return <><p className="lp-j-money lp-j-green">+ R$ 2.450,00</p><div className="lp-j-field">Saldo pendente <b>R$ 0,00</b></div><div className="lp-j-field">Situação <span className="lp-j-pill"><Check size={13}/> Recebido</span></div></>;
  }
}
export function ConnectedJourney() {
  const [active, setActive] = useState(0);
  const [playing, setPlaying] = useState(false);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const step = steps[active] ?? steps[0];
  const Icon = step.icon;
  useEffect(() => {
    if (!playing) return;
    if (active === steps.length - 1) {
      const end = window.setTimeout(() => setPlaying(false), 3000);
      return () => window.clearTimeout(end);
    }
    const timer = window.setTimeout(() => setActive(index => Math.min(index + 1, steps.length - 1)), 3000);
    return () => window.clearTimeout(timer);
  }, [active, playing]);
  function select(index: number, focus = false) {
    setPlaying(false);
    setActive(index);
    if (focus) tabRefs.current[index]?.focus();
  }
  function handleKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    switch(event.key) {
      case "ArrowRight": case "ArrowDown": next = (index + 1) % steps.length; break;
      case "ArrowLeft": case "ArrowUp": next = (index + steps.length - 1) % steps.length; break;
      case "Home": next = 0; break;
      case "End": next = steps.length - 1; break;
      default: return;
    }
    event.preventDefault();
    select(next, true);
  }
  return (
    <section id="fluxo" className="lp-journey scroll-mt-20 lg:scroll-mt-24" aria-labelledby="lp-journey-title">
      <div className="container lp-j-inner">
        <div className="lp-j-intro"><span className="lp-j-eyebrow">EXPERIMENTE O NEXO</span><h2 id="lp-journey-title">Uma jornada.<br/><span>Infinitas possibilidades.</span></h2><p>Veja como uma operação acontece, do primeiro contato ao pagamento.</p></div>
        <div className="lp-j-steps" role="tablist" aria-label="Passos do fluxo">
          <div className="lp-j-line" aria-hidden="true"><div style={{width: active * 25 + "%"}}/></div>
          {steps.map(({icon:StepIcon,label},index)=><button key={label} ref={node=>{tabRefs.current[index]=node;}} type="button" role="tab" id={tabId(index)} aria-selected={active===index} aria-controls={panelId} tabIndex={active===index?0:-1} onClick={()=>select(index)} onKeyDown={event=>handleKey(event,index)} className={"lp-j-step"+(active===index?" active":index<active?" done":"")}><span className="lp-j-stepicon"><StepIcon aria-hidden="true"/></span><strong>{label}</strong></button>)}
        </div>
        <div id={panelId} role="tabpanel" aria-labelledby={tabId(active)} tabIndex={0} className="lp-j-stage">
          <div className="lp-j-copy" key={"copy-"+active}><span className="lp-j-number" aria-hidden="true">{String(active+1).padStart(2,"0")}</span><h3>{step.title}</h3><p>{step.description}</p><span className="lp-j-tag">● {step.module}</span></div>
          <div className="lp-j-visual"><div className="lp-j-window" key={active}><div className="lp-j-windowhead"><span>{step.heading}</span><span className="lp-j-dots" aria-hidden="true"><i/><i/><i/></span></div><JourneyDetail active={active}/></div><div className="lp-j-floating"><div className="lp-j-floatingicon"><Icon aria-hidden="true"/></div><div><strong>{step.notice}</strong><small>{step.detail}</small></div></div></div>
        </div>
        <div className="lp-j-bottom"><span className="lp-j-foot">Demonstração interativa · Dados fictícios</span><div className="lp-j-controls"><button className="lp-j-control" type="button" aria-label="Etapa anterior" disabled={active===0} onClick={()=>select(active-1)}><ArrowLeft size={16}/></button><button className="lp-j-control" type="button" onClick={()=>{if(playing)setPlaying(false);else{setActive(0);setPlaying(true);}}}>{playing?<Pause size={15}/>:<Play size={15}/>} {playing?"Pausar":"Reproduzir"}</button><button className="lp-j-control next" type="button" disabled={active===steps.length-1} onClick={()=>select(active+1)}>Avançar <ArrowRight size={16}/></button></div></div>
      </div>
    </section>
  );
}
