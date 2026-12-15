import { useAuth } from "@/_core/hooks/useAuth";
import { AtendimentosHopDiario } from "@/components/integrador/AtendimentosHopDiario";
import { EasyLocalIntegradorTabs } from "@/components/integrador/EasyLocalIntegradorTabs";
import { IntegradorUniversalTabs } from "@/components/integrador/IntegradorUniversalTabs";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useEstabelecimento } from "@/contexts/EstabelecimentoContext";
import { AlertCircle, Loader2 } from "lucide-react";
import { Link } from "wouter";

/** A área administrativa protege a consulta de contexto e todos os hooks das abas do integrador. */
export function IntegradorEasyLocal() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <p className="flex items-center gap-2 text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Carregando integrador…
      </p>
    );
  }
  if (user?.role !== "admin") {
    return (
      <Alert variant="destructive">
        <AlertCircle className="h-4 w-4" />
        <AlertDescription>
          O Integrador EASYLocal é restrito a administradores.
        </AlertDescription>
      </Alert>
    );
  }

  return <IntegradorEasyLocalConteudo />;
}

function IntegradorEasyLocalConteudo() {
  const { estabelecimentoAtual } = useEstabelecimento();

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">
          Integrador de Dados
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Conexão EASYLocal e preparação controlada de tabelas e leituras
        </p>
      </header>
      <IntegradorUniversalTabs
        key={`universal-${estabelecimentoAtual?.id ?? "sem-unidade"}`}
        estabelecimentoId={estabelecimentoAtual?.id ?? null}
      />
      <details className="rounded-lg border bg-muted/20 p-4">
        <summary className="cursor-pointer text-sm font-medium text-muted-foreground hover:text-foreground">
          Módulos anteriores: EASYLocal Central (TLS/DNS) e Rotina Hop Diária
        </summary>
        <div className="mt-4 space-y-5">
          <EasyLocalIntegradorTabs
            key={estabelecimentoAtual?.id ?? "sem-unidade"}
            estabelecimentoId={estabelecimentoAtual?.id ?? null}
          />
          <AtendimentosHopDiario
            estabelecimentoId={estabelecimentoAtual?.id ?? null}
          />
        </div>
      </details>
      <p className="text-xs text-muted-foreground">
        As integrações anteriores permanecem separadas em{" "}
        <Link href="/integracao-legado" className="underline">
          Integrador legado
        </Link>
        ; seus cadastros não configuram o EASYLocal.
      </p>
    </div>
  );
}
