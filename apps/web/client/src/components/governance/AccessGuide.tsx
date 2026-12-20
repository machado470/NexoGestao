import { useState } from "react";
import { Check, LockKeyhole, Minus } from "lucide-react";
import { Link } from "wouter";
import { ACCESS_ROLES, ADMIN_ONLY_SCREENS, roleAccess } from "@/lib/access-matrix";
import { normalizeObjectPayload } from "@/lib/query-helpers";
import { getRoleLabel, type Role } from "@/lib/rbac";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";

type Members = { users?: { id: string; role: Role; active: boolean; person?: { name?: string } | null; email?: string }[] };

/** Quem pode o quê, por papel. Somente leitura: papéis são trocados em Equipe e acessos. */
export function AccessGuide({ viewerRole }: { viewerRole: Role | null }) {
  const [selected, setSelected] = useState<Role>(viewerRole ?? "ADMIN");
  const isAdmin = viewerRole === "ADMIN";
  const membersQuery = trpc.invites.members.useQuery(undefined, { ...transientReadOptions, enabled: isAdmin });
  const users = normalizeObjectPayload<Members>(membersQuery.data)?.users;
  const active = Array.isArray(users) ? users.filter(user => user.active) : null;
  const role = ACCESS_ROLES.find(item => item.role === selected) ?? ACCESS_ROLES[0];
  const people = active?.filter(user => user.role === role.role) ?? [];
  const access = roleAccess(role.role);
  const contractor = role.role === "CONTRACTOR";
  return (
    <section aria-labelledby="access-title" className="min-w-0 space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4 sm:p-5">
      <div className="min-w-0">
        <h2 id="access-title" className="text-lg font-semibold">Papéis e acessos</h2>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">O que cada papel pode fazer nas telas. A API confere a permissão de novo em cada operação.</p>
      </div>
      <div role="radiogroup" aria-label="Papel" className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
        {ACCESS_ROLES.map(item => {
          const count = active?.filter(user => user.role === item.role).length;
          return (
            <button key={item.role} type="button" role="radio" aria-checked={item.role === role.role} onClick={() => setSelected(item.role)}
              className="min-h-14 min-w-0 rounded-xl border border-[var(--border-subtle)] px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-[var(--ring)] aria-checked:border-[var(--accent-primary)] aria-checked:bg-[var(--accent-soft)]">
              <span className="block break-words text-sm font-semibold leading-tight">{getRoleLabel(item.role)}</span>
              <span className="block text-xs text-[var(--text-secondary)]">
                {item.role === viewerRole ? "Seu papel" : null}
                {count !== undefined ? `${item.role === viewerRole ? " · " : ""}${count} ${count === 1 ? "pessoa" : "pessoas"}` : null}
              </span>
            </button>
          );
        })}
      </div>
      <div className="min-w-0 rounded-xl bg-[var(--surface-elevated)] p-4">
        <p className="text-sm"><strong>{getRoleLabel(role.role)}.</strong> {role.duty}</p>
        {people.length ? <p className="mt-2 break-words text-sm text-[var(--text-secondary)]">Com este papel: {people.slice(0, 6).map(user => user.person?.name || user.email || "Pessoa sem nome").join(", ")}{people.length > 6 ? ` e mais ${people.length - 6}` : ""}.</p> : null}
        {isAdmin && membersQuery.isError ? <p role="status" className="mt-2 text-sm text-[var(--text-secondary)]">Não foi possível consultar quem usa cada papel agora.</p> : null}
      </div>
      {contractor ? null : (
        <dl className="grid min-w-0 gap-x-6 lg:grid-cols-2">
          {access.map(item => (
            <div key={item.area} className="min-w-0 border-t border-[var(--border-subtle)] py-3">
              <dt className={cn("text-sm font-semibold", !item.allowed.length && "text-[var(--text-muted)]")}>{item.area}</dt>
              <dd className="mt-1.5 flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-sm">
                {item.allowed.map(label => <span key={label} className="inline-flex items-center gap-1"><Check aria-hidden="true" className="size-4 shrink-0 text-[var(--success)]" /><span className="sr-only">Pode: </span>{label}</span>)}
                {item.denied.map(label => <span key={label} className="inline-flex items-center gap-1 text-[var(--text-muted)]"><Minus aria-hidden="true" className="size-4 shrink-0" /><span className="sr-only">Não pode: </span>{label}</span>)}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <div className="flex min-w-0 items-start gap-3 border-t border-[var(--border-subtle)] pt-4 text-sm">
        <LockKeyhole aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-[var(--nx-brand-text,var(--accent-primary))]" />
        <p className="min-w-0"><strong>Só administradores abrem:</strong> {ADMIN_ONLY_SCREENS.join(", ")}.{isAdmin ? <> Para convidar alguém ou trocar um papel, use <Link href="/settings/access" className="font-medium underline underline-offset-4">Equipe e acessos</Link>.</> : " Peça a um administrador para mudar um papel."}</p>
      </div>
    </section>
  );
}
