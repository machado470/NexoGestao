/** Uma rede parada não pode segurar o formulário aberto. */
export const CONFIRMATION_TIMEOUT_MS = 10_000;

/** A pessoa fechou, saiu ou trocou de conta: não há o que gravar nem a quem avisar. */
export class InterruptedConfirmation extends Error {
  constructor() { super("Nada foi salvo."); }
}

/**
 * Confere antes de gravar, como parte da própria operação. Só termina bem se o formulário continua aberto e com o mesmo
 * conteúdo do momento em que a pessoa mandou salvar.
 */
export async function confirmDraft({ check, snapshot, alive }: { check: () => Promise<unknown>; snapshot: () => string; alive: () => boolean }): Promise<void> {
  const before = snapshot();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([check(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("O fuso da empresa não respondeu a tempo. Nada foi salvo, e o que você digitou continua aqui.")), CONFIRMATION_TIMEOUT_MS);
    })]);
  } catch (error) {
    throw alive() ? error : new InterruptedConfirmation();
  } finally {
    clearTimeout(timer);
  }
  if (!alive()) throw new InterruptedConfirmation();
  if (snapshot() !== before) throw new Error("O formulário mudou durante a conferência. Nada foi salvo: confira e salve de novo.");
}

export function reportUnconfirmed(error: unknown, show: (message: string) => void) {
  if (error instanceof InterruptedConfirmation) return;
  show(error instanceof Error ? error.message : "Não foi possível confirmar o fuso da empresa.");
}
