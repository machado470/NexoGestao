type Deps<Session> = {
  /** Quem está conectado agora, direto do servidor. Nulo: ninguém. */
  read: () => Promise<Session | null>;
  isSignedOut: (error: unknown) => boolean;
  /** Muda a cada entrada, saída ou conferência desta aba. */
  epoch: () => number;
  ended: () => Promise<void> | void;
  alive: (session: Session) => Promise<void> | void;
  /** O servidor não respondeu quem está conectado: a aba espera e pergunta de novo, sem apagar nada. */
  uncertain: (error: unknown) => Promise<void> | void;
};

/**
 * Outra aba anunciou uma saída. O anúncio não prova nada: uma página antiga o envia mesmo quando o servidor a recusa.
 * Só a resposta do servidor encerra esta aba; falha de transporte não é resposta.
 */
export function createLogoutCheck<Session>({ read, isSignedOut, epoch, ended, alive, uncertain }: Deps<Session>) {
  let running = false, again = false;
  return async () => {
    // Anúncios seguidos viram uma só conferência, refeita se algum chegou depois de a pergunta ter saído.
    if (running) { again = true; return; }
    running = true;
    try {
      do {
        again = false;
        const born = epoch();
        let session: Session | null;
        try { session = await read(); } catch (error) {
          if (epoch() !== born) continue;
          if (!isSignedOut(error)) { await uncertain(error); continue; }
          session = null;
        }
        // Outra entrada ou conferência terminou antes: esta resposta é de uma sessão anterior.
        if (epoch() !== born || again) continue;
        if (session === null) { await ended(); return; }
        await alive(session);
      } while (again);
    } finally { running = false; }
  };
}
