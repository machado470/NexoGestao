-- Somente após seed.mjs 1000 10, na base descartável local, depois do perfil padrão.
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'nexo_scale' OR current_user <> 'nexo_scale'
     OR (SELECT count(*) FROM "Organization" WHERE name LIKE 'Escala %') <> 106
  THEN RAISE EXCEPTION 'Base descartável de escala esperada'; END IF;
END $$;
SELECT "orgId" AS org, id AS customer FROM "Customer"
WHERE "orgId" = (SELECT id FROM "Organization" WHERE name = 'Escala 0') LIMIT 1 \gset
INSERT INTO "Charge"(id,"orgId","customerId","amountCents",currency,"dueDate","updatedAt")
SELECT 'scale-'||n, :'org', :'customer', 10000, CASE WHEN n=10001 THEN 'USD' ELSE 'BRL' END,
  now() + CASE WHEN n%2=0 THEN interval '2 days' ELSE interval '-2 days' END, now()
FROM generate_series(1,10001) n;
INSERT INTO "Payment"(id,"orgId","chargeId","amountCents",method,"paidAt")
SELECT 'p-'||n, :'org', 'scale-'||n, 4000, 'PIX',
  CASE WHEN n=1 THEN now()-interval '14 days' ELSE now() END
FROM generate_series(1,10000) n;
INSERT INTO "PaymentRefund"(id,"orgId","paymentId","providerRefundId","providerEventId","amountCents",currency,"refundedAt")
SELECT 'r-'||n, :'org', 'p-'||n, 'ref-'||n, 'ev-'||n, 333, 'BRL', now()
FROM generate_series(1,1000) n;
INSERT INTO "ServiceOrder"(id,"orgId","customerId",title,status,"dueDate","updatedAt")
SELECT 'order-'||n, :'org', :'customer', 'Escala', state::"ServiceOrderStatus",
  now() + CASE WHEN n=2 THEN interval '2 days' ELSE interval '-2 days' END, now()
FROM unnest(ARRAY['OPEN','ASSIGNED','IN_PROGRESS','DONE','CANCELED']) WITH ORDINALITY AS s(state,n);
COMMIT;
ANALYZE "Charge";
ANALYZE "Payment";
