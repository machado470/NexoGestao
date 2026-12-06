import { motion, useReducedMotion, type Variants } from "framer-motion";
import { useId } from "react";

type NexoSymbolProps = {
  className?: string;
  /** Anima a entrada (peças encaixando) e o brilho. Respeita "reduzir movimento". */
  animated?: boolean;
  title?: string;
};

const PATH_FAIXA =
  "M64.0,0.0 L186.0,0.0 C214.8,0.0 247.6,13.6 267.9,33.9 L550.2,316.2 C562.1,328.1 581.2,336.0 598.0,336.0 L656.0,336.0 C684.8,336.0 704.0,355.2 704.0,384.0 L704.0,508.0 C704.0,546.4 678.4,572.0 640.0,572.0 L514.0,572.0 C485.2,572.0 452.4,558.4 432.1,538.1 L149.8,255.8 C137.9,243.9 118.8,236.0 102.0,236.0 L48.0,236.0 C19.2,236.0 0.0,216.8 0.0,188.0 L0.0,64.0 C0.0,25.6 25.6,0.0 64.0,0.0 Z";
const PATH_PECA_CIMA =
  "M436.0,0.0 L640.0,0.0 C678.4,0.0 704.0,25.6 704.0,64.0 L704.0,252.0 C704.0,280.8 684.8,300.0 656.0,300.0 L628.0,300.0 C601.6,300.0 571.6,287.6 552.9,268.9 L419.1,135.1 C400.4,116.4 388.0,86.4 388.0,60.0 L388.0,48.0 C388.0,19.2 407.2,0.0 436.0,0.0 Z";
const PATH_PECA_BAIXO =
  "M48.0,272.0 L82.0,272.0 C108.4,272.0 138.4,284.4 157.1,303.1 L292.9,438.9 C311.6,457.6 324.0,487.6 324.0,514.0 L324.0,524.0 C324.0,552.8 304.8,572.0 276.0,572.0 L64.0,572.0 C25.6,572.0 0.0,546.4 0.0,508.0 L0.0,320.0 C0.0,291.2 19.2,272.0 48.0,272.0 Z";

const mola = { type: "spring", stiffness: 140, damping: 16 } as const;

const faixa: Variants = {
  oculto: { opacity: 0, scale: 0.6, rotate: -10 },
  visivel: { opacity: 1, scale: 1, rotate: 0, transition: { ...mola, delay: 0.05 } },
  hover: { scale: 1.03, transition: mola },
};
const pecaCima: Variants = {
  oculto: { opacity: 0, x: 140, y: -140 },
  visivel: { opacity: 1, x: 0, y: 0, transition: { ...mola, delay: 0.3 } },
  hover: { x: 18, y: -18, transition: mola },
};
const pecaBaixo: Variants = {
  oculto: { opacity: 0, x: -140, y: 140 },
  visivel: { opacity: 1, x: 0, y: 0, transition: { ...mola, delay: 0.42 } },
  hover: { x: -18, y: 18, transition: mola },
};
const respiro: Variants = {
  visivel: {
    filter: [
      "drop-shadow(0 0 0px rgba(240,120,40,0))",
      "drop-shadow(0 0 10px rgba(240,120,40,0.55))",
      "drop-shadow(0 0 0px rgba(240,120,40,0))",
    ],
    transition: { duration: 3.2, repeat: Infinity, ease: "easeInOut", delay: 1.2 },
  },
};

const origem = { transformBox: "fill-box", transformOrigin: "center" } as const;

/** Símbolo da marca Nexo Gestão (o "N" de três peças). */
export function NexoSymbol({ className, animated = false, title }: NexoSymbolProps) {
  const id = useId().replace(/:/g, "");
  const reduzir = useReducedMotion();
  const animar = animated && !reduzir;

  return (
    <motion.svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="-10 -10 724 592"
      className={className}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      style={{ overflow: "visible" }}
      initial={animar ? "oculto" : false}
      animate="visivel"
      whileHover={animar ? "hover" : undefined}
    >
      <defs>
        <linearGradient id={`nexo-faixa-${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#DEDEE3" />
        </linearGradient>
        <linearGradient id={`nexo-cima-${id}`} x1="0.2" y1="0" x2="0.6" y2="1">
          <stop offset="0" stopColor="#F3A043" />
          <stop offset="1" stopColor="#EA6A2C" />
        </linearGradient>
        <linearGradient id={`nexo-baixo-${id}`} x1="0.2" y1="0" x2="0.7" y2="1">
          <stop offset="0" stopColor="#E9652A" />
          <stop offset="1" stopColor="#F3A043" />
        </linearGradient>
      </defs>
      <motion.g variants={animar ? respiro : undefined}>
        <motion.path
          variants={animar ? faixa : undefined}
          style={origem}
          d={PATH_FAIXA}
          fill={`url(#nexo-faixa-${id})`}
        />
        <motion.path
          variants={animar ? pecaCima : undefined}
          style={origem}
          d={PATH_PECA_CIMA}
          fill={`url(#nexo-cima-${id})`}
        />
        <motion.path
          variants={animar ? pecaBaixo : undefined}
          style={origem}
          d={PATH_PECA_BAIXO}
          fill={`url(#nexo-baixo-${id})`}
        />
      </motion.g>
    </motion.svg>
  );
}
