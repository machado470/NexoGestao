import { useState, type ReactNode } from "react";
import { AlertTriangle, HardDrive, Info, RefreshCw } from "lucide-react";
import { AppPageShell } from "@/components/app-system";
import { GroupedBars, ModuleBanner, SegmentedTabs, StateBlock, useSegmentedTabsIds } from "@/components/nexo-ui";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { transientReadOptions } from "@/lib/read-query-retry";
import { cn } from "@/lib/utils";
import type { PlatformStorage, RetentionReport, StorageOverview } from "../../../server/routers/settings";

/**
 * TL-09 — Central de Armazenamento (evolução do relatório de retenção do Lote 12.1). Somente leitura: não existe aqui
 * botão para apagar, arquivar ou ligar um prazo. As regras são propostas até a decisão.
 */
export const RETENTION_ACTION_LABEL: Record<string, string> = {
  MANTER: "Manter",
  APAGAR: "Apagar (proposta)",
  ANONIMIZAR: "Anonimizar (proposta)",
  AGREGAR: "Agregar e apagar o detalhe (proposta)",
};
const RUN_LABEL: Record<string, string> = { RETENTION: "Descarte", ARCHIVE: "Arquivamento", RESTORE: "Recuperação", POLICY: "Prazo alterado" };
const STATUS_LABEL: Record<string, string> = { COMPLETED: "Concluída", PARTIAL: "Parcial", FAILED: "Falhou", INTERRUPTED: "Interrompida", RUNNING: "Em andamento" };
const CATEGORY_LABEL: Record<string, string> = {
  timeline: "Histórico operacional", "execution-blocked": "Bloqueios do executor", notifications: "Notificações", "whatsapp-events": "Eventos do WhatsApp",
  outbox: "Fila de saída", "webhook-deliveries": "Entregas de webhook", idempotency: "Repetição segura", sessions: "Sessões",
};

const fmt = (n: number) => n.toLocaleString("pt-BR");
export function formatBytes(bytes: number) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes, unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value.toLocaleString("pt-BR", { maximumFractionDigits: value < 10 && unit > 0 ? 1 : 0 })} ${units[unit]}`;
}
const dateTime = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
// O arquivo é por mês em UTC: no fuso local, o dia 1º apareceria como o mês anterior.
const monthOf = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
const shortDate = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });

function Panel({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3 sm:p-4">
      <h2 className="px-1 text-sm font-semibold">{title}</h2>
      {note ? <p className="mt-1 px-1 text-xs text-[var(--text-muted)]">{note}</p> : null}
      <div className="mt-2 min-w-0 px-1">{children}</div>
    </section>
  );
}

function Figures({ items }: { items: { label: string; value: string; note?: string }[] }) {
  return (
    <section aria-label="Resumo" className="grid min-w-0 gap-3 sm:grid-cols-3">
      {items.map(item => (
        <article key={item.label} className="min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4">
          <p className="text-xs text-[var(--text-secondary)]">{item.label}</p>
          <p className="mt-2 break-words text-2xl font-semibold tabular-nums">{item.value}</p>
          {item.note ? <p className="mt-1 text-xs text-[var(--text-muted)]">{item.note}</p> : null}
        </article>
      ))}
    </section>
  );
}

function Alerts({ items }: { items: StorageOverview["alerts"] }) {
  if (!items.length) return null;
  return (
    <Panel title="Alertas">
      <ul className="divide-y divide-[var(--border-subtle)]">
        {items.map(alert => (
          <li key={alert.title} className="flex min-w-0 gap-3 py-3">
            {alert.severity === "warning" ? <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[var(--warning)]" /> : <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[var(--text-secondary)]" />}
            <span className="min-w-0"><span className="block text-sm font-medium">{alert.title}</span><span className="block text-xs text-[var(--text-secondary)]">{alert.description}</span></span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Uma linha por item: nome, detalhe e, quando houver, a barra da proporção. */
function Rows({ items }: { items: { key: string; label: string; detail: string; value: string; share?: number }[] }) {
  return (
    <ul className="divide-y divide-[var(--border-subtle)]">
      {items.map(item => (
        <li key={item.key} className="min-w-0 py-3">
          <span className="flex min-w-0 items-baseline justify-between gap-3">
            <span className="min-w-0 break-words text-sm font-medium">{item.label}</span>
            <span className="shrink-0 text-sm font-semibold tabular-nums">{item.value}</span>
          </span>
          <span className="block text-xs text-[var(--text-muted)]">{item.detail}</span>
          {item.share === undefined ? null : <span aria-hidden="true" className="mt-2 block h-1.5 overflow-hidden rounded-full bg-[var(--surface-elevated)]"><span className="block h-full rounded-full bg-[var(--accent-primary)]" style={{ width: `${Math.max(1, Math.round(item.share * 100))}%` }} /></span>}
        </li>
      ))}
    </ul>
  );
}

function Consumption({ data }: { data: StorageOverview }) {
  const shown = data.tables.filter(table => table.rows > 0);
  const biggest = Math.max(1, ...shown.map(table => table.bytes ?? 0));
  return (
    <>
      <Figures items={[
        { label: "Espaço estimado da empresa", value: formatBytes(data.totals.bytes), note: "Linhas da empresa pelo tamanho médio de cada tabela, com índices." },
        { label: "Registros", value: fmt(data.totals.rows) },
        { label: "Última cópia conferida", value: data.lastBackupAt ? dateTime(data.lastBackupAt) : "Sem registro", note: "Cópia do banco restaurada e conferida pela plataforma." },
      ]} />
      <Alerts items={data.alerts} />
      <Panel title="Crescimento do histórico" note="Eventos gravados por semana, nas últimas 12 semanas. A última coluna é a semana em curso.">
        {data.growth.some(week => week.events > 0)
          ? <GroupedBars label="Eventos por semana" data={data.growth.map(week => ({ label: shortDate(week.from), values: [week.events] }))} series={[{ name: "Eventos", color: "var(--accent-primary)" }]} detailLabel={label => `Semana de ${label}`} />
          : <StateBlock kind="empty" title="Nenhum evento nas últimas 12 semanas" />}
      </Panel>
      <Panel title="Onde está o espaço">
        {shown.length
          ? <Rows items={shown.map(table => ({ key: table.key, label: table.label, detail: `${fmt(table.rows)} registros`, value: table.bytes === null ? "Sem estimativa" : formatBytes(table.bytes), share: (table.bytes ?? 0) / biggest }))} />
          : <StateBlock kind="empty" title="Nenhum registro ainda" />}
      </Panel>
    </>
  );
}

function History({ data }: { data: StorageOverview }) {
  return (
    <>
      <Panel title="Arquivos históricos" note="Um arquivo cifrado por mês encerrado. O conteúdo fica fora do sistema; aqui aparece só o registro.">
        {data.archives.length
          ? <Rows items={data.archives.map(item => ({ key: `${item.category}-${item.fromAt}`, label: `${CATEGORY_LABEL[item.category] ?? item.category}, ${monthOf(item.fromAt)}`, detail: `${fmt(item.records)} registros · ${item.verifiedAt ? `conferido em ${dateTime(item.verifiedAt)}` : "não conferido"}${item.prunedAt ? " · só no arquivo" : ""}`, value: formatBytes(item.bytes) }))} />
          : <StateBlock kind="empty" title="Nenhum arquivo histórico" description="Todo o histórico está no banco." />}
      </Panel>
      <Panel title="Histórico de manutenção">
        {data.runs.length
          ? <Rows items={data.runs.map((run, index) => ({ key: `${run.startedAt}-${index}`, label: `${RUN_LABEL[run.kind] ?? run.kind}: ${CATEGORY_LABEL[run.category] ?? run.category}`, detail: `${dateTime(run.startedAt)}${run.detail ? ` · ${run.detail}` : ""}${run.kind === "POLICY" ? "" : ` · ${fmt(run.affected)} registros`}${run.skipped ? ` · ${fmt(run.skipped)} mantidos` : ""}`, value: STATUS_LABEL[run.status] ?? run.status }))} />
          : <StateBlock kind="empty" title="Nenhuma manutenção realizada" />}
      </Panel>
    </>
  );
}

function Retention({ data, policies }: { data: RetentionReport; policies: StorageOverview["policies"] | undefined }) {
  const groups = [...new Set(data.categories.map(c => c.group))].map(group => ({ group, items: data.categories.filter(c => c.group === group) }));
  const enabled = policies?.filter(policy => policy.enabled) ?? [];
  return (
    <>
      <Figures items={[
        { label: "Registros nas categorias", value: fmt(data.totals.records) },
        { label: "Elegíveis pela proposta", value: fmt(data.totals.eligible) },
        // Sem a leitura das políticas não se afirma que nada está ligado.
        { label: "Descarte por prazo", value: !policies ? "Não confirmado" : enabled.length ? `Ligado em ${enabled.length}` : "Desligado", note: enabled.length ? enabled.map(policy => `${CATEGORY_LABEL[policy.category] ?? policy.category}: ${policy.days} dias`).join(" · ") : data.notice },
      ]} />
      {groups.map(({ group, items }) => (
        <section key={group} aria-label={group} className="min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3 sm:p-4">
          <h2 className="px-1 text-sm font-semibold">{group}</h2>
          <ul className="mt-2 divide-y divide-[var(--border-subtle)] px-1">
            {items.map(item => (
              <li key={item.key} className="grid min-w-0 gap-1 py-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] sm:items-center sm:gap-3">
                <span className="min-w-0">
                  <span className="block break-words text-sm font-medium">{item.label}</span>
                  <span className="block break-words text-xs text-[var(--text-muted)]">{item.rule}{item.note ? ` · ${item.note}` : ""}</span>
                </span>
                <span className="text-sm tabular-nums text-[var(--text-secondary)]"><span className="sm:hidden">Total: </span>{fmt(item.total)}{item.eligible === null ? " · não vence por idade" : <> · <span className="font-semibold text-[var(--text-primary)]">{fmt(item.eligible)}</span> elegíveis</>}</span>
                <span className={cn("w-fit rounded-full px-2 py-0.5 text-xs font-medium", item.action === "MANTER" ? "bg-[var(--surface-elevated)] text-[var(--text-secondary)]" : "bg-[var(--accent-soft)] text-[var(--accent-text)]")}>{RETENTION_ACTION_LABEL[item.action]}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <section aria-label="Simulação por plano" className="min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3 sm:p-4">
        <h2 className="px-1 text-sm font-semibold">Simulação por plano</h2>
        <p className="mt-1 px-1 text-xs text-[var(--text-muted)]">Quantos eventos do histórico operacional ficariam fora de cada janela em estudo. É uma hipótese: nenhuma janela está em vigor.</p>
        <ul className="mt-2 grid min-w-0 grid-cols-2 gap-3 px-1 sm:grid-cols-4">
          {data.planWindows.map(window => (
            <li key={window.plan} className="min-w-0 py-1">
              <span className="block text-xs text-[var(--text-secondary)]">{window.plan}, {window.days} dias</span>
              <span className="block text-lg font-semibold tabular-nums">{fmt(window.outside)}</span>
            </li>
          ))}
        </ul>
      </section>
      <p className="px-1 text-xs text-[var(--text-muted)]">Calculado em {new Date(data.evaluatedAt).toLocaleString("pt-BR")}. Prazos legais a confirmar com a assessoria jurídica e contábil.</p>
    </>
  );
}

function Platform() {
  const query = trpc.settings.platformStorage.useQuery(undefined, transientReadOptions);
  if (query.isLoading) return <StateBlock kind="loading" title="Medindo todas as empresas" />;
  if (!query.data) return <StateBlock kind="error" title="Medição indisponível" description="Não foi possível medir a plataforma agora." action={{ label: "Tentar novamente", onClick: () => void query.refetch() }} />;
  const data: PlatformStorage = query.data;
  const biggest = Math.max(1, ...data.organizations.map(org => org.bytes));
  return (
    <>
      <Figures items={[
        { label: "Tamanho do banco", value: formatBytes(data.databaseBytes), note: data.volumeBytes ? `${Math.round((data.databaseBytes / data.volumeBytes) * 100)}% de ${formatBytes(data.volumeBytes)}` : "Limite do volume não informado neste ambiente." },
        { label: "Maior tabela", value: data.tables[0] ? formatBytes(data.tables[0].bytes) : "Sem dados", note: data.tables[0]?.key },
        { label: "Última cópia conferida", value: data.backups[0] ? dateTime(data.backups[0].finishedAt) : "Sem registro" },
      ]} />
      <Alerts items={data.alerts} />
      <Panel title="Consumo por empresa" note="Estimativa, da maior para a menor. Até 50 empresas.">
        {data.organizations.length
          ? <Rows items={data.organizations.map(org => ({ key: org.orgId, label: org.name, detail: `${fmt(org.rows)} registros · ${fmt(org.timeline)} no histórico`, value: formatBytes(org.bytes), share: org.bytes / biggest }))} />
          : <StateBlock kind="empty" title="Ainda sem estimativa" description="O banco ainda não calculou o tamanho médio das linhas." />}
      </Panel>
      <Panel title="Cópias conferidas" note="Registradas pelo operador depois de restaurar e conferir.">
        {data.backups.length
          ? <Rows items={data.backups.map(item => ({ key: item.finishedAt, label: dateTime(item.finishedAt), detail: `sha256 ${item.sha256?.slice(0, 16) ?? "não informado"}`, value: "Conferida" }))} />
          : <StateBlock kind="empty" title="Nenhuma cópia registrada" />}
      </Panel>
    </>
  );
}

type Area = "consumption" | "retention" | "history" | "platform";

export default function RetentionReportPage() {
  return <StorageCenter />;
}

export function StorageCenter({ initialArea = "consumption" }: { initialArea?: Area }) {
  const [area, setArea] = useState<Area>(initialArea);
  const ids = useSegmentedTabsIds("storage");
  const storage = trpc.settings.storage.useQuery(undefined, transientReadOptions);
  const report = trpc.settings.retentionReport.useQuery(undefined, { ...transientReadOptions, enabled: area === "retention" });
  const utils = trpc.useUtils();
  const tabs = [
    { key: "consumption" as const, label: "Consumo" },
    { key: "retention" as const, label: "Retenção" },
    { key: "history" as const, label: "Arquivos e manutenção" },
    ...(storage.data?.platform ? [{ key: "platform" as const, label: "Todas as empresas" }] : []),
  ];
  const query = area === "retention" ? report : storage;
  const refresh = () => { void query.refetch(); if (area === "platform") void utils.settings.platformStorage.invalidate(); };

  return (
    <AppPageShell className="operational-mobile-page mobile-module-page min-w-0 gap-4" data-retention-report>
      <ModuleBanner
        title="Central de armazenamento"
        description="Quanto a empresa ocupa, o que poderia vencer e o que já foi arquivado. Somente leitura."
        icon={<HardDrive className="size-5 stroke-[1.7]" />}
        action={<Button variant="outline" size="icon-lg" aria-label="Atualizar" disabled={query.isFetching} onClick={refresh}><RefreshCw aria-hidden="true" className={cn("size-4", query.isFetching && "animate-spin motion-reduce:animate-none")} /></Button>}
      />
      <SegmentedTabs tabs={tabs} value={area} onChange={setArea} label="Áreas do armazenamento" ids={ids} />
      <div role="tabpanel" id={ids.panelId(area)} aria-labelledby={ids.tabId(area)} className="grid min-w-0 gap-4">
        {query.isLoading ? <StateBlock kind="loading" title="Calculando volumes" /> : null}
        {query.isError ? <StateBlock kind="error" title="Volumes indisponíveis" description="Não foi possível calcular agora." action={{ label: "Tentar novamente", onClick: refresh }} /> : null}
        {area === "consumption" && storage.data ? <Consumption data={storage.data} /> : null}
        {area === "retention" && report.data ? <Retention data={report.data} policies={storage.data?.policies} /> : null}
        {area === "history" && storage.data ? <History data={storage.data} /> : null}
        {area === "platform" && storage.data?.platform ? <Platform /> : null}
      </div>
    </AppPageShell>
  );
}
