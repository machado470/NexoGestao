import { useState } from "react";
import { FlaskConical, Loader2, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { AppOperationalHeader, AppPageErrorState, AppPageLoadingState, AppPageShell, AppSectionBlock } from "@/components/internal-page-system";
import { AppSectionCard, AppStatCard, AppStatusBadge } from "@/components/app-system";
import { trpc } from "@/lib/trpc";
import {
  ERROR_CLASS_LABEL,
  PLAN_LABEL,
  VERDICT_LABEL,
  canSubmitFeedback,
  millis,
  percent,
  verdictTone,
  type LumaLabErrorClass,
  type LumaLabRecord,
  type LumaLabVerdict,
} from "./LumaLab.logic";

type Metrics = {
  overall: {
    questions: number;
    judged: number;
    precision: number | null;
    coverage: number | null;
    outOfCapability: number | null;
    latencyP50Ms: number | null;
    latencyP95Ms: number | null;
    readsPerQuestion: number | null;
    errorClasses: Record<string, number>;
  };
  byVersion: Record<string, { questions: number; judged: number; precision: number | null; coverage: number | null; latencyP95Ms: number | null }>;
};

/**
 * Laboratório Luma (Plano Mestre §15.9): só na homologação com o modo de teste, para ADMIN ou testador.
 * A API decide o acesso. O feedback não muda nenhuma regra da Luma: vira dado de avaliação e, quando
 * alguém decidir, caso de regressão no repositório.
 */
export default function LumaLabPage() {
  const list = trpc.luma.lab.list.useQuery({ limit: 100 }, { retry: false });
  const metrics = trpc.luma.lab.metrics.useQuery(undefined, { retry: false });
  const quota = trpc.luma.quota.useQuery(undefined, { retry: false });
  const utils = trpc.useUtils();
  const [caseJson, setCaseJson] = useState<string | null>(null);

  if (list.isLoading) return <AppPageLoadingState title="Laboratório Luma" description="Carregando as perguntas de teste…" />;
  if (list.error) {
    const forbidden = list.error.data?.code === "FORBIDDEN";
    return (
      <AppPageErrorState
        title="Laboratório Luma"
        description={forbidden ? "O Laboratório só funciona na homologação, com o modo de teste ligado, para administradores ou testadores autorizados." : "Não foi possível carregar o Laboratório agora."}
        actionLabel="Tentar novamente"
        onAction={() => void list.refetch()}
      />
    );
  }
  const records = ((list.data as { records?: LumaLabRecord[] } | undefined)?.records ?? []) as LumaLabRecord[];
  const m = metrics.data as Metrics | undefined;

  return (
    <AppPageShell className="space-y-4">
      <AppOperationalHeader
        title="Laboratório Luma"
        description="Perguntas de teste da homologação, com o diagnóstico de cada resposta. Avalie para medir a precisão; nada muda sozinho nas regras da Luma."
        primaryAction={
          <Button variant="outline" onClick={() => void Promise.all([utils.luma.lab.list.invalidate(), utils.luma.lab.metrics.invalidate(), utils.luma.quota.invalidate()])}>
            <RefreshCw className="mr-2 h-4 w-4" aria-hidden /> Atualizar
          </Button>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <AppStatCard icon={<FlaskConical className="h-4 w-4" />} label="Precisão (avaliadas)" value={percent(m?.overall.precision)} helper={`${m?.overall.judged ?? 0} de ${m?.overall.questions ?? 0} avaliadas`} />
        <AppStatCard label="Cobertura (respondidas com fonte)" value={percent(m?.overall.coverage)} helper={`Fora da capacidade: ${percent(m?.overall.outOfCapability)}`} />
        <AppStatCard label="Latência p50 / p95" value={`${millis(m?.overall.latencyP50Ms)} / ${millis(m?.overall.latencyP95Ms)}`} helper={`Consultas por pergunta: ${m?.overall.readsPerQuestion ?? "—"}`} />
        <AppStatCard
          label="Cota de hoje"
          value={quota.data ? `${quota.data.remaining} restantes` : "—"}
          helper={quota.data ? `${Math.max(0, quota.data.consumed - quota.data.resetCredit)} de ${quota.data.quota} usadas · renova ${new Date(quota.data.renewsAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : undefined}
        />
      </div>

      {m && Object.keys(m.byVersion).length > 0 ? (
        <AppSectionBlock title="Comparação entre versões" subtitle="Mesmas métricas, separadas pela versão do motor e do léxico que respondeu.">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[var(--text-secondary)]">
                <th className="py-1">Versão</th>
                <th>Perguntas</th>
                <th>Avaliadas</th>
                <th>Precisão</th>
                <th>Cobertura</th>
                <th>p95</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(m.byVersion).map(([version, v]) => (
                <tr key={version} className="border-t border-[var(--border-subtle)]">
                  <td className="py-1 font-mono text-xs">{version}</td>
                  <td>{v.questions}</td>
                  <td>{v.judged}</td>
                  <td>{percent(v.precision)}</td>
                  <td>{percent(v.coverage)}</td>
                  <td>{millis(v.latencyP95Ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </AppSectionBlock>
      ) : null}

      {caseJson ? (
        <AppSectionCard role="region" aria-label="Caso de regressão">
          <p className="mb-2 text-sm font-semibold text-[var(--text-primary)]">Caso de regressão (copie para o repositório)</p>
          <pre className="max-h-64 overflow-auto rounded bg-[var(--surface-subtle)] p-3 text-xs">{caseJson}</pre>
          <Button variant="ghost" size="sm" onClick={() => setCaseJson(null)}>Fechar</Button>
        </AppSectionCard>
      ) : null}

      <AppSectionBlock title="Perguntas de teste" subtitle="Retenção limitada; separado por empresa. Avalie cada resposta e classifique o erro.">
        {records.length === 0 ? (
          <p className="text-sm text-[var(--text-secondary)]">Nenhuma pergunta de teste registrada ainda.</p>
        ) : (
          <ul className="space-y-3">
            {records.map((r) => (
              <LabRecordItem key={r.id} record={r} onCase={setCaseJson} />
            ))}
          </ul>
        )}
      </AppSectionBlock>
    </AppPageShell>
  );
}

function LabRecordItem({ record, onCase }: { record: LumaLabRecord; onCase: (json: string) => void }) {
  const utils = trpc.useUtils();
  const [verdict, setVerdict] = useState<LumaLabVerdict | null>(record.feedback?.verdict ?? null);
  const [errorClass, setErrorClass] = useState<LumaLabErrorClass | null>(record.feedback?.errorClass ?? null);
  const [note, setNote] = useState(record.feedback?.note ?? "");
  const feedback = trpc.luma.lab.feedback.useMutation({
    onSuccess: () => void Promise.all([utils.luma.lab.list.invalidate(), utils.luma.lab.metrics.invalidate()]),
  });

  const exportCase = async () => {
    const value = await utils.luma.lab.regressionCase.fetch({ id: record.id });
    onCase(JSON.stringify(value, null, 2));
  };

  return (
    <li className="rounded-lg border border-[var(--border-subtle)] p-3">
      <div className="flex flex-wrap items-center gap-2">
        <AppStatusBadge label={PLAN_LABEL[record.plan ?? ""] ?? record.status} tone="info" />
        <AppStatusBadge label={record.feedback ? VERDICT_LABEL[record.feedback.verdict] : "Sem avaliação"} tone={verdictTone(record.feedback?.verdict)} />
        <span className="text-xs text-[var(--text-secondary)]">
          {new Date(record.at).toLocaleString("pt-BR")} · {record.role} · {millis(record.latencyMs)} · {record.readsUsed} consultas · {record.brain}
        </span>
      </div>
      <p className="mt-2 text-sm font-medium text-[var(--text-primary)]">{record.question}</p>
      <p className="mt-1 whitespace-pre-wrap text-sm text-[var(--text-secondary)]">{record.text}</p>
      <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)] sm:grid-cols-2">
        <div>
          <dt className="inline font-semibold">Interpretação: </dt>
          <dd className="inline">{record.capabilities.join(", ") || "—"} {record.periods.length ? `(${record.periods.join(", ")})` : ""}</dd>
        </div>
        <div>
          <dt className="inline font-semibold">Fontes: </dt>
          <dd className="inline">{record.sources.join(", ") || "nenhuma"}</dd>
        </div>
        <div>
          <dt className="inline font-semibold">Conversa: </dt>
          <dd className="inline">{record.context ?? "—"}</dd>
        </div>
        <div>
          <dt className="inline font-semibold">Verificação: </dt>
          <dd className="inline">{record.verification ?? "—"}</dd>
        </div>
      </dl>
      <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Avaliação">
        {(Object.keys(VERDICT_LABEL) as LumaLabVerdict[]).map((v) => (
          <Button key={v} size="sm" variant={verdict === v ? "default" : "outline"} onClick={() => setVerdict(v)}>
            {VERDICT_LABEL[v]}
          </Button>
        ))}
        {verdict && verdict !== "correct" ? (
          <select aria-label="Classe do erro" className="rounded border border-[var(--border-subtle)] bg-transparent px-2 py-1 text-sm" value={errorClass ?? ""} onChange={(e) => setErrorClass((e.target.value || null) as LumaLabErrorClass | null)}>
            <option value="">Classe do erro…</option>
            {(Object.keys(ERROR_CLASS_LABEL) as LumaLabErrorClass[]).map((c) => (
              <option key={c} value={c}>{ERROR_CLASS_LABEL[c]}</option>
            ))}
          </select>
        ) : null}
        <input aria-label="Observação" maxLength={280} className="min-w-[12rem] flex-1 rounded border border-[var(--border-subtle)] bg-transparent px-2 py-1 text-sm" placeholder="Observação (opcional)" value={note} onChange={(e) => setNote(e.target.value)} />
        <Button
          size="sm"
          disabled={!canSubmitFeedback(verdict, errorClass) || feedback.isPending}
          onClick={() => verdict && feedback.mutate({ id: record.id, verdict, ...(verdict !== "correct" && errorClass ? { errorClass } : {}), ...(note.trim() ? { note: note.trim() } : {}) })}
        >
          {feedback.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : "Salvar avaliação"}
        </Button>
        {record.feedback && record.feedback.verdict !== "correct" ? (
          <Button size="sm" variant="ghost" onClick={() => void exportCase()}>
            Gerar caso de regressão
          </Button>
        ) : null}
      </div>
    </li>
  );
}
