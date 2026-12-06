import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { PublicCard } from "@/components/ui/context-cards";
import { AlertCircle, Home } from "lucide-react";
import { useLocation } from "wouter";

export default function NotFound() {
  const [, setLocation] = useLocation();

  const handleGoHome = () => {
    setLocation("/");
  };

  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-gradient-to-br from-slate-50 dark:from-zinc-950 to-slate-100 dark:to-zinc-900">
      <PublicCard className="w-full max-w-lg mx-4 shadow-sm border-0 bg-white/80 dark:bg-zinc-900/80 backdrop-blur-sm">
        <CardContent className="pt-8 pb-8 text-center">
          <div className="flex justify-center mb-6">
            <div className="relative">
              <div className="absolute inset-0 bg-red-100 dark:bg-red-950 rounded-full animate-pulse" />
              <AlertCircle className="relative h-16 w-16 text-red-500" />
            </div>
          </div>

          <h1 className="text-4xl font-bold text-slate-900 dark:text-zinc-100 mb-2">404</h1>

          <h2 className="text-xl font-semibold text-slate-700 dark:text-zinc-200 mb-4">
            Page Not Found
          </h2>

          <p className="text-slate-600 dark:text-zinc-300 mb-8 leading-relaxed">
            Sorry, the page you are looking for doesn't exist.
            <br />
            It may have been moved or deleted.
          </p>

          <div
            id="not-found-button-group"
            className="flex flex-col sm:flex-row gap-3 justify-center"
          >
            <Button
              onClick={handleGoHome}
              className="bg-primary hover:bg-primary/90 text-primary-foreground px-6 py-2.5 rounded-lg transition-all duration-200 shadow-md hover:shadow-sm"
            >
              <Home className="w-4 h-4 mr-2" />
              Go Home
            </Button>
          </div>
        </CardContent>
      </PublicCard>
    </div>
  );
}
