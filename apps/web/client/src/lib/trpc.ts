import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { createTRPCReact, httpBatchLink } from "@trpc/react-query";
import superjson from "superjson";
import type { AppRouter } from "../../../server/routers";
import { reportCommercialDenial, shouldRetryQuery } from "./commercial-denial-events";
import { sessionViewHeaders, sessionViewLink } from "./session-view";
import { readGateLink } from "./read-gate";
import { isMissingProcedure, reloadOutdatedTab } from "./stale-build";

export const trpc = createTRPCReact<AppRouter>();

function resolveTrpcUrl() {
  if (typeof window === "undefined") {
    return "http://localhost:5173/api/trpc";
  }

  return `${window.location.origin}/api/trpc`;
}

let queryClientSingleton: QueryClient | null = null;
let trpcClientSingleton: ReturnType<typeof trpc.createClient> | null = null;
let trpcProviderMounted = false;

export function getQueryClient() {
  if (!queryClientSingleton) {
    // Lote L (I-3): recusa comercial da API (só com `enforce`) relê os direitos, avisa a tela e não é
    // repetida. Qualquer outro erro segue exatamente como antes.
    const client: QueryClient = new QueryClient({
      queryCache: new QueryCache({
        onError: (error) => {
          if (isMissingProcedure(error)) return reloadOutdatedTab();
          void reportCommercialDenial(error, client);
        },
      }),
      mutationCache: new MutationCache({ onError: (error) => void reportCommercialDenial(error, client) }),
      defaultOptions: {
        queries: {
          staleTime: 30_000,
          refetchOnWindowFocus: false,
          retry: shouldRetryQuery,
        },
        mutations: {
          retry: 0,
        },
      },
    });
    queryClientSingleton = client;
  }

  return queryClientSingleton;
}

export function getTrpcClient() {
  if (!trpcClientSingleton) {
    trpcClientSingleton = trpc.createClient({
      links: [
        sessionViewLink,
        readGateLink,
        httpBatchLink({
          transformer: superjson,
          url: resolveTrpcUrl(),
          headers: ({ opList }) => sessionViewHeaders(opList),
          fetch(url, options) {
            return fetch(url, {
              ...options,
              credentials: "include",
            });
          },
        }),
      ],
    });
  }

  return trpcClientSingleton;
}

export function TRPCProvider({
  client,
  queryClient,
  children,
}: {
  client: ReturnType<typeof trpc.createClient>;
  queryClient: QueryClient;
  children: ReactNode;
}) {
  trpcProviderMounted = true;
  console.info("[BOOT] TRPCProvider ativo");
  return createElement(trpc.Provider, { client, queryClient, children });
}

export function useSafeTRPC() {
  if (!trpcProviderMounted) {
    throw new Error(
      "[DIAGNOSTIC] tRPC usado fora do provider. Garanta árvore: QueryClientProvider -> TRPCProvider -> ErrorBoundary -> App."
    );
  }
  return trpc.useUtils();
}
