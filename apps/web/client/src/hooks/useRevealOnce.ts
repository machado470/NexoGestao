import { useEffect, useRef } from "react";

/**
 * Entrada discreta, uma única vez, para um grupo de cards.
 *
 * O conteúdo é visível por padrão (sem JS, sem IntersectionObserver ou com
 * `prefers-reduced-motion: reduce` nada muda). Só grupos que começam abaixo
 * da dobra recebem `data-reveal="pending"`; ao entrar na tela passam a
 * `data-reveal="shown"`, e o CSS da página cuida da animação.
 */
export function useRevealOnce<T extends HTMLElement>() {
  const ref = useRef<T>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    if (globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    const viewportHeight = globalThis.innerHeight || document.documentElement.clientHeight;
    if (element.getBoundingClientRect().top < viewportHeight) return;

    element.dataset.reveal = "pending";
    const observer = new IntersectionObserver(
      entries => {
        if (!entries.some(entry => entry.isIntersecting)) return;
        element.dataset.reveal = "shown";
        observer.disconnect();
      },
      { threshold: 0.15 }
    );
    observer.observe(element);

    return () => {
      observer.disconnect();
      if (element.dataset.reveal === "pending") delete element.dataset.reveal;
    };
  }, []);

  return ref;
}
