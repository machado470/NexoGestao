import { useState } from "react";
import { KeyRound, LogOut, MonitorSmartphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { trpc } from "@/lib/trpc";

/**
 * F2 · Lote 12 — segurança da conta em Meu perfil.
 * - "Encerrar sessões em todos os aparelhos": a API invalida todos os tokens da conta (inclusive deste aparelho).
 * - Trocar senha: confere a senha atual; ao trocar, todas as sessões terminam e a pessoa entra de novo.
 * Contas que entram com o Google não têm senha: a API explica como criar uma.
 */
export function AccountSecurity({ onSignedOut }: { onSignedOut: () => void }) {
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [changing, setChanging] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [error, setError] = useState<string | null>(null);
  const revoke = trpc.auth.revokeAllSessions.useMutation();
  // F2 · Lote 12.1: sessões por aparelho, com último acesso e encerramento individual.
  const sessions = trpc.auth.sessions.useQuery(undefined, { retry: false, staleTime: 30_000 });
  const revokeOne = trpc.auth.revokeSession.useMutation();
  const [pendingSession, setPendingSession] = useState<{ id: string; label: string; current: boolean } | null>(null);
  const when = (value: string) => new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
  const change = trpc.auth.changePassword.useMutation();

  const finish = (message: string) => {
    toast.success(message);
    onSignedOut();
  };

  const submitPassword = async () => {
    setError(null);
    if (next.length < 8) return setError("A nova senha precisa ter pelo menos 8 caracteres.");
    if (next !== repeat) return setError("A confirmação não confere com a nova senha.");
    try {
      await change.mutateAsync({ currentPassword: current, newPassword: next });
      setCurrent(""); setNext(""); setRepeat("");
      finish("Senha alterada. Entre de novo com a nova senha.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível trocar a senha.");
    }
  };

  return (
    <div className="space-y-4" data-account-security>
      <section aria-label="Sessões abertas" data-account-sessions className="space-y-2">
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">Sessões abertas</h3>
        {sessions.isLoading ? <p className="text-sm text-[var(--text-muted)]">Consultando sessões…</p> : null}
        {sessions.isError ? <p role="alert" className="text-sm text-[var(--danger)]">Não foi possível consultar as sessões agora.</p> : null}
        {sessions.data ? (
          <ul className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)]">
            {sessions.data.sessions.map(item => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                <span className="flex min-w-0 items-start gap-2">
                  <MonitorSmartphone className="mt-0.5 size-4 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-[var(--text-primary)]">{item.deviceLabel ?? "Aparelho não identificado"}{item.current ? <span className="ml-2 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-xs text-[var(--accent-text)]">Este aparelho</span> : null}</span>
                    <span className="block text-xs text-[var(--text-muted)]">Entrou em {when(item.createdAt)} · último acesso {when(item.lastSeenAt)}</span>
                  </span>
                </span>
                <Button type="button" variant="ghost" size="sm" className="min-h-11" data-revoke-session onClick={() => setPendingSession({ id: item.id, label: item.deviceLabel ?? "este aparelho", current: item.current })}>
                  {item.current ? "Sair deste aparelho" : "Encerrar"}
                </Button>
              </li>
            ))}
            {sessions.data.sessions.length === 0 ? <li className="px-3 py-2.5 text-sm text-[var(--text-secondary)]">Nenhuma sessão registrada ainda.</li> : null}
          </ul>
        ) : null}
        {sessions.data && (sessions.data.hasMore ?? sessions.data.sessions.length >= 20) ? <p role="status" className="text-xs text-[var(--text-secondary)]">A lista mostra até 20 sessões, as usadas mais recentemente. {sessions.data.hasMore ? "Há outras abertas." : "Pode haver outras abertas."} "Encerrar sessões em todos os aparelhos" encerra todas, inclusive as que não aparecem.</p> : null}
        {sessions.data && !sessions.data.currentTracked ? <p className="text-xs text-[var(--text-muted)]">Esta entrada é anterior ao controle por aparelho e não aparece na lista. "Encerrar sessões em todos os aparelhos" também a encerra.</p> : null}
      </section>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" className="min-h-11" data-revoke-sessions onClick={() => setConfirmRevoke(true)} disabled={revoke.isPending}>
          <LogOut className="size-4" aria-hidden="true" />Encerrar sessões em todos os aparelhos
        </Button>
        <Button type="button" variant="outline" className="min-h-11" data-change-password aria-expanded={changing} onClick={() => setChanging(value => !value)}>
          <KeyRound className="size-4" aria-hidden="true" />Trocar senha
        </Button>
      </div>
      {changing ? (
        <form className="grid max-w-md gap-3" onSubmit={event => { event.preventDefault(); void submitPassword(); }}>
          <div className="space-y-1.5">
            <Label htmlFor="profile-current-password">Senha atual</Label>
            <Input id="profile-current-password" type="password" autoComplete="current-password" value={current} onChange={e => setCurrent(e.target.value)} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="profile-new-password">Nova senha</Label>
            <Input id="profile-new-password" type="password" autoComplete="new-password" minLength={8} value={next} onChange={e => setNext(e.target.value)} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="profile-repeat-password">Repita a nova senha</Label>
            <Input id="profile-repeat-password" type="password" autoComplete="new-password" minLength={8} value={repeat} onChange={e => setRepeat(e.target.value)} required />
          </div>
          <p className="text-xs text-[var(--text-muted)]">Ao trocar a senha, todas as sessões terminam, inclusive esta.</p>
          {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
          <div className="flex gap-2">
            <Button type="submit" className="min-h-11" disabled={change.isPending || !current || !next || !repeat}>{change.isPending ? "Salvando…" : "Salvar nova senha"}</Button>
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => { setChanging(false); setError(null); }}>Cancelar</Button>
          </div>
        </form>
      ) : null}
      <ConfirmDialog
        open={Boolean(pendingSession)}
        title={pendingSession?.current ? "Sair deste aparelho?" : "Encerrar esta sessão?"}
        description={pendingSession?.current ? "Você sairá da conta neste navegador." : `A conta deixa de estar aberta em ${pendingSession?.label ?? "outro aparelho"} a partir do próximo acesso.`}
        actionLabel={pendingSession?.current ? "Sair" : "Encerrar sessão"}
        isDangerous
        isLoading={revokeOne.isPending}
        onCancel={() => setPendingSession(null)}
        onConfirm={async () => {
          const target = pendingSession;
          if (!target) return;
          try {
            await revokeOne.mutateAsync({ id: target.id, current: target.current });
            setPendingSession(null);
            if (target.current) return finish("Você saiu deste aparelho.");
            toast.success("Sessão encerrada.");
            await sessions.refetch();
          } catch (e) {
            setPendingSession(null);
            toast.error(e instanceof Error ? e.message : "Não foi possível encerrar a sessão.");
          }
        }}
      />
      <ConfirmDialog
        open={confirmRevoke}
        title="Encerrar todas as sessões?"
        description="Você sairá deste e de todos os outros aparelhos e navegadores onde sua conta está aberta. Use se perdeu um aparelho ou suspeita de acesso indevido."
        actionLabel="Encerrar sessões"
        isDangerous
        isLoading={revoke.isPending}
        onCancel={() => setConfirmRevoke(false)}
        onConfirm={async () => {
          try {
            await revoke.mutateAsync();
            setConfirmRevoke(false);
            finish("Sessões encerradas em todos os aparelhos.");
          } catch (e) {
            setConfirmRevoke(false);
            toast.error(e instanceof Error ? e.message : "Não foi possível encerrar as sessões.");
          }
        }}
      />
    </div>
  );
}
