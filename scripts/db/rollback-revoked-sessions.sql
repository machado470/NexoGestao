-- F2 · Lote 13 — rodar LOGO DEPOIS de voltar a API para uma versão anterior às sessões por aparelho (Lote 12.1).
-- A versão anterior confere só `sessionVersion`: uma sessão encerrada individualmente voltaria a valer até o token
-- expirar. Este comando encerra todas as sessões dos usuários que tinham sessão encerrada e ainda não vencida;
-- essas pessoas entram de novo. Não toca em mais nada. Idempotente o bastante para repetir (só pede novo login).
BEGIN;
WITH affected AS (
  SELECT DISTINCT s."userId" FROM "UserSession" s
  WHERE s."revokedAt" IS NOT NULL AND s."expiresAt" > now()
)
UPDATE "User" u SET "sessionVersion" = u."sessionVersion" + 1
FROM affected a WHERE u.id = a."userId";
COMMIT;
