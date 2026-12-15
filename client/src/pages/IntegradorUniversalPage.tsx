import { useAuth } from "@/_core/hooks/useAuth";
import { IntegradorUniversalTabs } from "@/components/integrador/IntegradorUniversalTabs";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useEstabelecimento } from "@/contexts/EstabelecimentoContext";
import { AlertCircle, Loader2 } from "lucide-react";

/**
 * Rota dedicada do Integrador Universal Multi-Hospital.
 * Acessível para administradores globais e usuários liberados na unidade
 * (autorização verificada pelo backend em cada operação).
 */
export function IntegradorUniversalPage() {
  const { user, loading } = useAuth();
  const { estabelecimentoAtual } = useEstabelecimento();

  if (loading) {
    return (
      <p className="flex items-center gap-2 text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Carregando integrador…
      </p>
    );
  }
  if (!user) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="h-4 w-4" />
        <AlertDescription>
          Faça login para acessar o Integrador Universal.
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">
          Integrador Universal Multi-Hospital
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Conexões multi-banco, queries parametrizadas, Busca de Conta Direto, Atendimentos sem Faturar e Datasets de BI
        </p>
      </header>
      <IntegradorUniversalTabs
        key={estabelecimentoAtual?.id ?? "sem-unidade"}
        estabelecimentoId={estabelecimentoAtual?.id ?? null}
      />
    </div>
  );
}
