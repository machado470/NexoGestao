import { ArrowLeft, Compass, Home } from "lucide-react";
import { useLocation } from "wouter";
import { isPremiumSkinEnabled, useDocumentPremiumSkin } from "@/theme/premium/flag";
import { Button } from "@/components/ui/button";
import { PublicCard } from "@/components/ui/context-cards";
import { CardContent } from "@/components/ui/card";

/** Endereço inexistente. "/" leva ao Dashboard quem está conectado e à página inicial quem não está. */
export default function NotFound() {
  const [, setLocation] = useLocation();
  // Mesma identidade e o mesmo contraste do aplicativo.
  useDocumentPremiumSkin(isPremiumSkinEnabled());

  return (
    <main className="flex min-h-dvh w-full items-center justify-center bg-background p-4 text-foreground">
      <PublicCard className="w-full max-w-md overflow-hidden rounded-2xl">
        <CardContent className="p-6 text-center sm:p-8">
          <Compass aria-hidden="true" className="mx-auto size-10 stroke-[1.5] text-primary" />
          <h1 className="mt-4 text-2xl font-bold tracking-tight">Página não encontrada</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            Este endereço não existe ou mudou de lugar. Confira o link ou volte para o início.
          </p>
          <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
            <Button className="min-h-11" onClick={() => setLocation("/")}>
              <Home aria-hidden="true" className="size-4" /> Ir para o início
            </Button>
            {window.history.length > 1 ? (
              <Button className="min-h-11" variant="ghost" onClick={() => window.history.back()}>
                <ArrowLeft aria-hidden="true" className="size-4" /> Voltar
              </Button>
            ) : null}
          </div>
        </CardContent>
      </PublicCard>
    </main>
  );
}
