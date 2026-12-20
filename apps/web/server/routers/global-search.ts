import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { authedGet, type NexoContext } from "../_core/nexoTransport";

const rows = (value: unknown): Record<string, unknown>[] => {
  const list = Array.isArray(value) ? value : (value as { items?: unknown; data?: unknown } | null)?.items ?? (value as { data?: unknown } | null)?.data;
  return Array.isArray(list) ? list.filter(item => item && typeof item === "object") : [];
};
const pick = (value: unknown, fields: readonly string[]) =>
  rows(value).map(item => Object.fromEntries(fields.map(field => [field, item[field] ?? null])));

/**
 * Lote G: a busca é Core (clientes). Uma recusa de acesso a outra área (papel sem permissão ou, no
 * MOD-03b, módulo não contratado) não derruba a busca de clientes: a área sai vazia.
 * Qualquer outro erro continua propagando.
 */
const emptyWhenForbidden = (error: unknown) => {
  if (error instanceof TRPCError && error.code === "FORBIDDEN") return [];
  throw error;
};

export const globalSearchRouter = router({
    search: protectedProcedure
      .input(
        z.object({
          query: z.string().max(200).optional(),
          limit: z.number().optional(),
        })
      )
      .query(async ({ ctx, input }) => {
        const query = String(input?.query ?? "").trim();
        const context = ctx as NexoContext;
        const unavailable: string[] = [];
        // Produtos, serviços e cobranças complementam a busca: se uma dessas leituras falhar, o restante
        // aparece e a tela avisa o que faltou, em vez de fingir que não há resultado.
        const extra = <T>(area: string, request: Promise<T>) =>
          request.catch(emptyWhenForbidden).catch(() => {
            unavailable.push(area);
            return [];
          });
        const detailed = query.length >= 2;

        const [customers, serviceOrders, products, services, charges] = await Promise.all([
          authedGet(context, "/customers", query ? { search: query } : {}),
          authedGet(context, "/service-orders", query ? { search: query } : {}).catch(emptyWhenForbidden),
          detailed ? extra("products", authedGet(context, "/commerce/products", { page: 1, q: query.slice(0, 120) })) : [],
          detailed ? extra("services", authedGet(context, "/service-catalog", { page: 1, q: query.slice(0, 120), state: "active" })) : [],
          detailed ? extra("charges", authedGet(context, "/finance/charges", { page: 1, limit: 10, q: query })) : [],
        ]);

        return {
          ok: true,
          data: {
            query,
            customers,
            serviceOrders,
            products: pick(products, ["id", "name", "sku"]),
            services: pick(services, ["id", "name", "code"]),
            charges: rows(charges).map(item => ({
              id: item.id,
              status: item.status,
              amountCents: item.amountCents,
              currency: item.currency,
              customerName: (item.customer as { name?: unknown } | null)?.name ?? null,
              serviceOrderTitle: (item.serviceOrder as { title?: unknown } | null)?.title ?? null,
            })),
            unavailable,
          },
        };
      }),
  })
