import type { WorkScheduleDraft } from "@/lib/weekly-work-schedule";

/** Quem entra por convite recebe o papel de acesso como função; mostramos o nome dele em português. */
const accessRoles: Record<string, string> = {
  ADMIN: "Administrador",
  MANAGER: "Gestor",
  STAFF: "Operador",
  VIEWER: "Leitura",
  CONTRACTOR: "Prestador terceirizado",
};
export const accessRoleLabel = (role?: string | null) => (role ? (accessRoles[role] ?? role) : "Não informado");
export const teamFunctionLabel = (role?: string | null) => (role?.trim() ? (accessRoles[role] ?? role) : "Função não informada");

/** Uso da capacidade planejada. Sem capacidade configurada não existe percentual. */
export function capacityMeter(count: number, limit: number | null | undefined) {
  if (!limit || limit <= 0) return { label: `${count} · sem limite definido`, value: null, over: false };
  return { label: `${count} de ${limit}`, value: Math.min(count / limit, 1), over: count > limit };
}

export function dayScheduleLabel(day: WorkScheduleDraft[number]) {
  return day.intervals.length ? day.intervals.map(item => `${item.start} às ${item.end}`).join(", ") : "Folga";
}

export type AccessMember = { id: string; email: string; role: string; active: boolean };
/**
 * Cadastro na equipe e login são coisas diferentes: só há acesso quando o cadastro aponta para um
 * usuário. Nome ou e-mail iguais nunca contam como vínculo.
 */
export function personAccess(userId: string | null | undefined, members: readonly AccessMember[] | undefined) {
  if (userId === undefined) return { kind: "unknown" as const };
  if (userId === null) return { kind: "none" as const };
  const member = members?.find(item => item.id === userId);
  return member ? { kind: "linked" as const, member } : { kind: "unknown" as const };
}
