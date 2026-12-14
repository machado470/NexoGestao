import { mergeConfig } from "vite";
import base from "../vite.config";

/** Mesma configuração do app (React, Tailwind 4, aliases, raiz client/) + proxy para o BFF de demonstração. */
export default mergeConfig(base, {
  server: { port: 5199, strictPort: true, proxy: { "/api/trpc": "http://127.0.0.1:3999" } },
});
