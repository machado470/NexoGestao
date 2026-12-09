import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { authedGet, authedPatch, authedPost, type NexoContext } from "../_core/nexoTransport";

export const globalSearchRouter = router({
    search: protectedProcedure
      .input(
        z.object({
          query: z.string().optional(),
          limit: z.number().optional(),
        })
      )
      .query(async ({ ctx, input }) => {
        const query = String(input?.query ?? "").trim();

        const [customers, serviceOrders] = await Promise.all([
          authedGet(ctx as NexoContext, "/customers", query ? { search: query } : {}),
          // Lote G: a busca é Core (clientes); as OS são da Gestão de serviços. Uma recusa de acesso
          // às OS (papel sem permissão ou, no MOD-03b, módulo não contratado) não derruba a busca de
          // clientes: as OS saem vazias. Qualquer outro erro continua propagando.
          authedGet(
            ctx as NexoContext,
            "/service-orders",
            query ? { search: query } : {}
          ).catch(error => {
            if (error instanceof TRPCError && error.code === "FORBIDDEN") return [];
            throw error;
          }),
        ]);

        return {
          ok: true,
          data: {
            query,
            customers,
            serviceOrders,
          },
        };
      }),
  })
