import * as React from "react";

const MOBILE_BREAKPOINT = 768;

/**
 * F2 · Lote 3: o "celular" não é decidido só pela largura. Um telefone deitado (por exemplo
 * 844×390) tem mais de 768 px de largura, mas é uma tela baixa operada por toque; nele a barra
 * inferior V9 e o cabeçalho único funcionam melhor que a barra lateral compacta. Tablets
 * (altura > 500 px) e janelas desktop baixas (ponteiro fino) continuam no layout de desktop.
 * O mesmo critério está no CSS (`MOBILE_SHELL_MEDIA`), para casca e estilos andarem juntos.
 */
export const MOBILE_SHELL_MEDIA =
  "(max-width: 767px), (pointer: coarse) and (max-height: 500px) and (max-width: 1023px)";

export function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState<boolean | undefined>(
    undefined
  );

  React.useEffect(() => {
    const mql = window.matchMedia(MOBILE_SHELL_MEDIA);
    const onChange = () => {
      setIsMobile(window.innerWidth < MOBILE_BREAKPOINT || mql.matches);
    };
    mql.addEventListener("change", onChange);
    onChange();
    return () => mql.removeEventListener("change", onChange);
  }, []);

  return !!isMobile;
}
