-- Histórico fictício: 240 cobranças pagas em 24 meses (10% às 02:30Z do dia 1º = mês anterior em São Paulo), 40 reembolsos, 10 estornos.
INSERT INTO "Charge"(id,"orgId","customerId","amountCents","dueDate","updatedAt",status,currency)
SELECT 'hist-ch-'||g,'d3991d18-4b84-48ca-aa00-d17e48f7ec46','b0f0a82c-9776-49ac-ace4-b12a788ccf6b',1000+g*7,
       timestamp '2024-12-01' + (g||' days')::interval, now(),'PAID','BRL' FROM generate_series(1,240) g;
INSERT INTO "Payment"(id,"orgId","chargeId","amountCents",method,"paidAt")
SELECT 'hist-pay-'||g,'d3991d18-4b84-48ca-aa00-d17e48f7ec46','hist-ch-'||g,1000+g*7,
       (ARRAY['PIX','CASH','CARD','TRANSFER']::"PaymentMethod"[])[1+g%4],
       CASE WHEN g%10=0 THEN date_trunc('month', timestamp '2024-12-01' + (g*3||' days')::interval) + interval '2 hours 30 minutes'
            ELSE timestamp '2024-12-01' + (g*3||' days')::interval + interval '15 hours' END
FROM generate_series(1,240) g;
INSERT INTO "PaymentRefund"(id,"orgId","paymentId","providerRefundId","providerEventId","amountCents",currency,"refundedAt","reversedAt")
SELECT 'hist-ref-'||g,'d3991d18-4b84-48ca-aa00-d17e48f7ec46','hist-pay-'||(g*6),'re_hist_'||g,'evt_hist_'||g,333,'brl',
       timestamp '2024-12-01' + ((g*6*3+2)||' days')::interval,
       CASE WHEN g%4=0 THEN timestamp '2024-12-01' + ((g*6*3+5)||' days')::interval END
FROM generate_series(1,40) g;
