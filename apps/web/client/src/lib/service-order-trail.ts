/**
 * Trilha da O.S.: só apresenta o estado oficial. Não decide transição nem prioridade — isso continua
 * em `operationalDecision`, da API.
 */
export type OrderTrailInput = {
  status: string;
  /**
   * "none" = a decisão oficial pede a cobrança. null = perfil sem Financeiro, fonte indisponível ou
   * O.S. sem cobrança prevista: a etapa não aparece.
   */
  charge: "none" | "pending" | "overdue" | "paid" | null;
};
export type OrderTrailStep = { key: "open" | "execution" | "done" | "charge"; label: string; state: "done" | "current" | "todo" | "alert" };

export function buildOrderTrail({ status, charge }: OrderTrailInput): OrderTrailStep[] | null {
  const stage = status === "DONE" ? 2 : status === "IN_PROGRESS" ? 1 : status === "OPEN" || status === "ASSIGNED" ? 0 : null;
  if (stage === null) return null;
  const at = (index: number) => (index < stage ? "done" : index === stage ? (stage === 2 ? "done" : "current") : "todo") as OrderTrailStep["state"];
  const steps: OrderTrailStep[] = [
    { key: "open", label: status === "ASSIGNED" ? "Atribuída" : "Aberta", state: at(0) },
    { key: "execution", label: "Execução", state: at(1) },
    { key: "done", label: "Concluída", state: at(2) },
  ];
  if (charge) {
    steps.push({
      key: "charge",
      label: charge === "paid" ? "Paga" : charge === "overdue" ? "Vencida" : charge === "pending" ? "A receber" : "A cobrar",
      state: charge === "paid" ? "done" : charge === "overdue" ? "alert" : "current",
    });
  }
  return steps;
}

/** Progresso das tarefas do checklist; null sem tarefas (não existe percentual de lista vazia). */
export function checklistProgress(items: readonly { completed: boolean }[] | undefined) {
  if (!items?.length) return null;
  return { done: items.filter(item => item.completed).length, total: items.length };
}
