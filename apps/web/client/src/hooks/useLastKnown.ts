import { useRef } from "react";

/** Último valor recebido: evita que um total pisque como vazio enquanto outra página ou filtro carrega. */
export function useLastKnown<T>(value: T | undefined): T | undefined {
  const last = useRef(value);
  if (value !== undefined) last.current = value;
  return last.current;
}
