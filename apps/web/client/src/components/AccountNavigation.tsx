import { Link } from "wouter";

import { useAuth } from "@/contexts/AuthContext";
import { useCommercialEntitlements } from "@/lib/commercial-module-gate";
import { areaDestinations, type NAVIGATION_AREAS } from "@/lib/navigation-areas";
import { cn } from "@/lib/utils";

export function AccountNavigation({
  current,
}: {
  current: (typeof NAVIGATION_AREAS)["account"][number]["route"];
}) {
  const { role } = useAuth();
  const destinations = areaDestinations("account", role, useCommercialEntitlements());
  // Quem só tem o próprio perfil não precisa de abas.
  if (destinations.length < 2) return null;

  return (
    <nav aria-label="Conta e configurações" className="flex flex-wrap gap-x-4 border-b">
      {destinations.map(({ route, label }) => (
        <Link
          key={route}
          href={route}
          aria-current={current === route ? "page" : undefined}
          className={cn(
            "inline-flex min-h-11 items-center border-b-2 px-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2",
            current === route
              ? "border-primary text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
