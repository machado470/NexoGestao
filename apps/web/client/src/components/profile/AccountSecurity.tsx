import { useState } from "react";
import { KeyRound, LogOut } from "lucide-react";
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
