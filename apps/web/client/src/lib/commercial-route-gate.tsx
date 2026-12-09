/**
 * Lote L (I-3) — URL direta de uma tela de módulo (`commercialRouteAccess` nas rotas do `App.tsx`).
 *
 * Fica dentro do layout, depois do RBAC (`ProtectedRoute` já recusou quem não tem permissão), e usa os
 * mesmos direitos do menu e das seções. Com o interruptor `COMMERCIAL_NAVIGATION_HIDES_ITEMS` desligado
 * (hoje), a API sem restrição para a organização (`off`, sombra ou legado), direitos indisponíveis ou rota
 * do Core, a tela abre exatamente como antes. Só módulo não contratado, com tudo ligado, mostra a
 * contratação no lugar da tela, sem montá-la (nenhuma consulta recusada).
 */
import { Fragment, createElement, type ReactNode } from "react";
import { useLocation } from "wouter";
import { CommercialUpgradeNotice } from "@/components/CommercialUpgradeNotice";
import { useCommercialEntitlements } from "./commercial-module-gate";
import { COMMERCIAL_NAVIGATION_HIDES_ITEMS } from "./commercial-navigation";
import { commercialRouteAccess } from "./commercial-route-access";

export function CommercialRouteGate({ children, hidesItems = COMMERCIAL_NAVIGATION_HIDES_ITEMS }: { children: ReactNode; hidesItems?: boolean }) {
  const [location] = useLocation();
  const access = commercialRouteAccess(location, useCommercialEntitlements(), hidesItems);
  if (access.kind === "upsell") {
    return createElement(CommercialUpgradeNotice, { moduleId: access.moduleId, moduleName: access.moduleName, variant: "page" });
  }
  // Sem nenhum elemento a mais: a árvore da tela é idêntica à de antes da I-3.
  return createElement(Fragment, null, children);
}
