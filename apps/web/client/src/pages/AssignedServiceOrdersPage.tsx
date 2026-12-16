import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OrderTrail } from "@/components/service-orders/OrderTrail";
import { ServiceOrderChecklist } from "@/components/ServiceOrderChecklist";
import { ServiceOrderEvidence } from "@/components/ServiceOrderEvidence";
import { useAuth } from "@/contexts/AuthContext";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { trpc } from "@/lib/trpc";
import { isPremiumSkinEnabled, useDocumentPremiumSkin } from "@/theme/premium/flag";

const statusLabels = {
  OPEN: "Aberta",
  ASSIGNED: "Atribuída",
  IN_PROGRESS: "Em execução",
  DONE: "Concluída",
  CANCELED: "Cancelada",
};

// Organiza só a página carregada, na ordem recebida; os totais da carteira não vêm neste contrato.
const groups = [
  { title: "Em execução", statuses: ["IN_PROGRESS"] },
  { title: "A fazer", statuses: ["ASSIGNED", "OPEN"] },
  { title: "Encerradas", statuses: ["DONE", "CANCELED"] },
];

// Iniciar e concluir a O.S. exige um papel interno; o colaborador precisa saber quem faz isso.
const guidance: Record<string, string> = {
  OPEN: "Quando a coordenação iniciar esta O.S., você poderá marcar o checklist e enviar fotos.",
  ASSIGNED: "Quando a coordenação iniciar esta O.S., você poderá marcar o checklist e enviar fotos.",
  IN_PROGRESS: "Marque as tarefas e registre as fotos. A coordenação conclui a O.S.",
};

export default function AssignedServiceOrdersPage() {
  const { logout } = useAuth();
  const premium = isPremiumSkinEnabled();
  // Esta tela vive fora do AppLayout, que é quem aplica o tema nas demais.
  useDocumentPremiumSkin(premium);
  const { timezone } = useOrganizationLocale();
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const orders = trpc.serviceOrders.assigned.useQuery({ page });
  const detail = trpc.serviceOrders.assignedDetail.useQuery(
    { id: selectedId ?? "" },
    { enabled: Boolean(selectedId), gcTime: 0, refetchOnWindowFocus: "always" }
  );

  const showList = () => {
    setSelectedId(null);
    void orders.refetch();
  };

  return (
    <main className="mx-auto grid w-full max-w-3xl min-w-0 gap-4 p-4 sm:p-6">
      <header className="flex items-center justify-between gap-3">
        <h1 className="min-w-0 text-2xl font-semibold">Minhas ordens de serviço</h1>
        <Button variant="outline" className="min-h-11 shrink-0" onClick={() => void logout()}>Sair</Button>
      </header>
      {selectedId ? (
        <>
          <Button variant="outline" className="min-h-11 justify-self-start" onClick={showList}>
            Voltar às ordens
          </Button>
          {detail.isPending ? <p role="status">Carregando O.S.</p> : detail.isError ? (
            <div role="alert" className="grid gap-2">
              <p>Não foi possível abrir esta O.S. Verifique se ela continua atribuída a você.</p>
              <Button variant="outline" className="justify-self-start" onClick={() => void detail.refetch()}>
                Tentar novamente
              </Button>
            </div>
          ) : (
            <section className="grid min-w-0 gap-4">
              <div>
                <h2 className="break-words text-xl font-semibold">{detail.data.title}</h2>
                {premium && detail.data.status !== "CANCELED" ? (
                  <OrderTrail className="mt-4" status={detail.data.status} charge={null} />
                ) : <p>{statusLabels[detail.data.status]}</p>}
                {premium && (
                  <p className="mt-4 text-sm"><span className="text-[var(--text-secondary)]">Agendada para </span><strong className="font-semibold">{detail.data.scheduledFor ? formatOrganizationDate(detail.data.scheduledFor, timezone) : "data não definida"}</strong></p>
                )}
                {premium && guidance[detail.data.status] && (
                  <p className="mt-2 rounded-xl bg-[var(--accent-soft)] p-3 text-sm">{guidance[detail.data.status]}</p>
                )}
                {detail.data.description && <p className="mt-2 whitespace-pre-wrap break-words">{detail.data.description}</p>}
              </div>
              <ServiceOrderChecklist key={`checklist-${detail.data.id}`} serviceOrderId={detail.data.id} status={detail.data.status} canWrite allowTaskCreation={false} />
              <ServiceOrderEvidence key={detail.data.id} serviceOrderId={detail.data.id} status={detail.data.status} canWrite />
            </section>
          )}
        </>
      ) : orders.isPending ? <p role="status">Carregando ordens.</p> : orders.isError ? (
        <div role="alert" className="grid gap-2">
          <p>Não foi possível consultar suas ordens.</p>
          <Button variant="outline" className="justify-self-start" onClick={() => void orders.refetch()}>
            Tentar novamente
          </Button>
        </div>
      ) : (
        <>
          {orders.data.items.length === 0 && <p>Nenhuma O.S. nesta página.</p>}
          {premium ? groups.map(group => {
            const items = orders.data.items.filter(order => group.statuses.includes(order.status));
            if (!items.length) return null;
            return (
              <section key={group.title} aria-label={group.title} className="grid min-w-0 gap-2">
                <h2 className="text-sm font-semibold text-[var(--text-secondary)]">{group.title}</h2>
                <ul className="grid min-w-0 divide-y divide-[var(--border-subtle)] overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]">
                  {items.map(order => (
                    <li key={order.id}>
                      <button type="button" className="flex min-h-16 w-full min-w-0 items-center gap-3 px-4 py-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ring)]" onClick={() => setSelectedId(order.id)}>
                        <span className="min-w-0 flex-1">
                          <span className="block break-words font-semibold">{order.title}</span>
                          <span className="mt-0.5 block text-sm text-[var(--text-secondary)]">{order.scheduledFor ? formatOrganizationDate(order.scheduledFor, timezone) : "Sem data"}{order.status === "CANCELED" ? " · Cancelada" : ""}</span>
                        </span>
                        <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-[var(--text-muted)]" />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          }) : <ul className="grid gap-2">
            {orders.data.items.map(order => (
              <li key={order.id}>
                <button type="button" className="grid min-h-11 w-full min-w-0 gap-1 rounded-xl border p-3 text-left focus-visible:outline focus-visible:outline-2" onClick={() => setSelectedId(order.id)}>
                  <span className="break-words font-semibold">{order.title}</span>
                  <span className="text-sm">{statusLabels[order.status]}{order.scheduledFor ? ` · ${formatOrganizationDate(order.scheduledFor, timezone)}` : ""}</span>
                </button>
              </li>
            ))}
          </ul>}
          {(page > 1 || orders.data.nextPage) && (
            <nav aria-label="Páginas das ordens" className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Anterior</Button>
              <Button variant="outline" disabled={!orders.data.nextPage} onClick={() => setPage(page + 1)}>Próxima</Button>
            </nav>
          )}
        </>
      )}
    </main>
  );
}
