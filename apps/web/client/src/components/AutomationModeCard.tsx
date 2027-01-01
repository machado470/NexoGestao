import { AppSectionBlock } from "@/components/internal-page-system";
import { trpc } from "@/lib/trpc";

const MODE_LABEL: Record<string, string> = {
  automatic: "Automático: o sistema executa as ações permitidas sem pedir confirmação.",
  semi_automatic: "Semiautomático: cada ação espera a confirmação de uma pessoa.",
  manual: "Manual: o sistema não executa ações sozinho.",
};

type Evidence = { key: string; value: string | number | boolean | null };
type Summary = { sections?: Array<{ key: string; evidence?: Evidence[] }> };

/** CFG-01: modo das automações que vale agora e de onde ele vem. Só leitura: não muda nem liga automação. */
export function AutomationModeCard() {
  // A mesma leitura do mapa de conexões; a tela não faz uma consulta a mais quando os dois aparecem.
  const summary = trpc.settings.administrativeSummary.useQuery(undefined, { retry: false, staleTime: 60_000 });
  const evidence = (summary.data as Summary | undefined)?.sections?.find(section => section.key === "operation")?.evidence ?? [];
  const mode = evidence.find(item => item.key === "executionMode")?.value;
  const configured = evidence.find(item => item.key === "executionModeConfigured")?.value;
  const label = typeof mode === "string" ? MODE_LABEL[mode] : undefined;

  return (
    <AppSectionBlock title="Automações" subtitle="Modo que está valendo para a empresa.">
      {summary.isLoading ? (
        <p role="status" className="text-sm text-muted-foreground">Consultando o modo atual…</p>
      ) : summary.isError || !label ? (
        <p role="alert" className="text-sm text-destructive">
          Não foi possível consultar o modo atual.{" "}
          <button type="button" className="min-h-11 underline" onClick={() => void summary.refetch()}>Tentar novamente</button>
        </p>
      ) : (
        <div className="space-y-1 text-sm">
          <p>{label}</p>
          <p className="text-muted-foreground">
            {configured === true ? "Definido pela empresa." : "Padrão do sistema: a empresa ainda não escolheu um modo."}
          </p>
          <p className="text-muted-foreground">Criar regras próprias ainda não está disponível.</p>
        </div>
      )}
    </AppSectionBlock>
  );
}
