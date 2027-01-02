import { createHash } from "node:crypto";

/** Cookie e marca da sessão, como o navegador envia. Mesma conta de `sessionViewOf` (apps/web/server/_core/sessionView.ts). */
export const sessionHeaders = token => ({
  cookie: `nexo_token=${token}`,
  "x-session-view": createHash("sha256").update(`nexo-session-view:${token}`).digest("hex").slice(0, 32),
});
