import { Link } from "wouter";
import { useEffect, useState } from "react";

import { brandGradientText } from "@/components/marketing/MarketingUI";

type LegalSection = { title: string; text: string };

function sectionId(title: string) {
  return (
    "secao-" +
    title
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
  );
}

/** Layout dos documentos legais (Privacidade e Termos) com índice clicável. */
export function LegalDocument({
  title,
  description,
  sections,
  contactTitle,
  contactLead,
  contactEmail,
  updatedAt,
  related,
}: {
  title: string;
  description: string;
  sections: LegalSection[];
  contactTitle: string;
  contactLead: string;
  contactEmail: string;
  updatedAt: string;
  related: { label: string; href: string };
}) {
  const [active, setActive] = useState(sections[0]?.title ?? "");
  const [progress, setProgress] = useState(0);
  const [mobileIndex, setMobileIndex] = useState(false);
  useEffect(() => {
    const update = () => {
      const elements = sections.map(section => document.getElementById(sectionId(section.title))).filter((el): el is HTMLElement => el !== null);
      const current = [...elements].reverse().find(el => el.getBoundingClientRect().top <= 150);
      setActive(sections.find(section => sectionId(section.title) === current?.id)?.title ?? sections[0]?.title ?? "");
      const article = document.getElementById("webv2-legal-article");
      if (article) {
        const rect = article.getBoundingClientRect();
        setProgress(Math.max(0, Math.min(100, (window.innerHeight - rect.top) / Math.max(1, rect.height) * 100)));
      }
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => { window.removeEventListener("scroll", update); window.removeEventListener("resize", update); };
  }, [sections]);
  return (
    <section className="container webv2-legal py-14 md:py-20">
      <div className="mx-auto max-w-5xl">
        <p className="text-xs font-semibold tracking-[0.14em] text-orange-600 dark:text-orange-400">CENTRAL DE CONFIANÇA / DOCUMENTO LEGAL</p>
        <h1 className="mt-4 text-4xl font-semibold tracking-tight md:text-5xl">
          <span className={brandGradientText}>{title}</span>
        </h1>
        <p className="mt-4 max-w-3xl text-base text-slate-600 dark:text-zinc-300 md:text-lg">{description}</p>
        <p className="mt-3 text-xs text-slate-500 dark:text-zinc-400">Última atualização: {updatedAt}.</p>

        <div className="mt-6 flex flex-wrap items-center gap-4"><Link href={related.href} className="inline-flex min-h-8 items-center text-sm text-orange-300 underline-offset-4 hover:underline">{related.label} →</Link><button type="button" onClick={()=>window.print()} className="webv2-legal-print rounded-lg border border-zinc-700 px-4 py-2 text-sm">Imprimir documento</button></div>
        <div className="mt-10 grid gap-8 lg:grid-cols-[15rem_1fr] webv2-legal-grid">
          <nav aria-label="Índice do documento" className="webv2-legal-nav lg:sticky lg:top-28 lg:self-start">
            <p className="text-xs font-semibold tracking-[0.12em] text-slate-500 dark:text-zinc-400">NESTA PÁGINA</p>
            <div className="webv2-legal-progress" role="progressbar" aria-label="Progresso da leitura" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}><span style={{width:progress+"%"}}/></div>
            <button type="button" className="webv2-legal-toggle lg:hidden" aria-expanded={mobileIndex} aria-controls="webv2-legal-index" onClick={()=>setMobileIndex(v=>!v)}>{mobileIndex?"Ocultar índice":"Mostrar índice"}</button>
            <ol id="webv2-legal-index" className={"mt-3 space-y-1 text-sm "+(mobileIndex?"":"hidden lg:block")}>
              {sections.map(section => (
                <li key={section.title}>
                  <a
                    href={`#${sectionId(section.title)}`}
                    aria-current={active===section.title?"location":undefined}
                    onClick={()=>setMobileIndex(false)}
                    className="block rounded-md px-2 py-1 text-slate-600 dark:text-zinc-300 transition hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-zinc-100"
                  >
                    {section.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>

          <article id="webv2-legal-article" className="min-w-0 space-y-8 rounded-3xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-5 shadow-[0_18px_40px_rgba(15,23,42,0.08)] md:p-10">
            {sections.map(section => (
              <section key={section.title} id={sectionId(section.title)} className="scroll-mt-28">
                <h2 className="text-xl font-semibold text-slate-900 dark:text-zinc-100">{section.title}</h2>
                <p className="mt-2 text-[15px] leading-7 text-slate-600 dark:text-zinc-300">{section.text}</p>
              </section>
            ))}

            <section className="rounded-2xl border border-orange-200 dark:border-orange-900 bg-orange-50/60 dark:bg-orange-950/40 p-5">
              <h2 className="text-lg font-semibold text-slate-900 dark:text-zinc-100">{contactTitle}</h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-zinc-300">
                {contactLead}{" "}
                <a
                  className="break-all font-semibold text-orange-700 dark:text-orange-300 underline-offset-2 hover:underline"
                  href={`mailto:${contactEmail}`}
                >
                  {contactEmail}
                </a>{" "}
                ou pela{" "}
                <Link
                  href="/contato"
                  className="font-semibold text-orange-700 dark:text-orange-300 underline-offset-2 hover:underline"
                >
                  página de contato
                </Link>
                .
              </p>
            </section>

            <p className="border-t border-slate-200 dark:border-zinc-700 pt-6 text-sm text-slate-500 dark:text-zinc-400">
              Veja também:{" "}
              <Link
                href={related.href}
                className="font-semibold text-slate-700 dark:text-zinc-200 underline-offset-2 hover:underline"
              >
                {related.label}
              </Link>
            </p>
          </article>
        </div>
      </div>
    </section>
  );
}
