import React, { useState } from "react";
import type { TipoRelatorioInteligente } from "@shared/relatoriosInteligentes";
import { useEstabelecimento } from "@/contexts/EstabelecimentoContext";
import { Button } from "@/components/ui/button";
import { Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { RelatorioInteligenteModal } from "./RelatorioInteligenteModal";

export interface BotaoRelatorioInteligenteProps {
  tipoRelatorio: TipoRelatorioInteligente;
  competencia?: string | null;
  convenio?: string | null;
  modoFonte?: "AUTO" | "OFICIAL" | "WARLEINE" | "XML" | "BANCO_CSV";
  criterioPeriodo?: "AUTO" | "FATURAMENTO" | "PAGAMENTO";
  label?: string;
  size?: "sm" | "default";
  aparencia?: "padrao" | "escuro" | "contorno";
  className?: string;
}

export function BotaoRelatorioInteligente({
  tipoRelatorio,
  competencia,
  convenio,
  modoFonte = "AUTO",
  criterioPeriodo = "AUTO",
  label = "Relatório Inteligente",
  size = "sm",
  aparencia = "padrao",
  className,
}: BotaoRelatorioInteligenteProps) {
  const { estabelecimentoAtual } = useEstabelecimento();
  const [aberto, setAberto] = useState(false);

  const estabelecimentoId = estabelecimentoAtual?.id ?? 0;

  const estiloAparencia =
    aparencia === "escuro"
      ? "bg-amber-500 hover:bg-amber-600 text-slate-950 font-semibold border-amber-400 shadow-sm"
      : aparencia === "contorno"
        ? "border-teal-600 text-teal-800 hover:bg-teal-50 font-semibold bg-white"
        : "bg-gradient-to-r from-slate-900 to-teal-900 hover:from-slate-800 hover:to-teal-800 text-white font-semibold shadow-sm";

  return (
    <>
      <Button
        type="button"
        size={size}
        variant={aparencia === "contorno" ? "outline" : "default"}
        disabled={estabelecimentoId <= 0}
        onClick={() => setAberto(true)}
        className={cn("gap-1.5", estiloAparencia, className)}
      >
        <Sparkles className="h-3.5 w-3.5 text-amber-300 shrink-0" />
        <span>{label}</span>
      </Button>

      {estabelecimentoId > 0 && (
        <RelatorioInteligenteModal
          open={aberto}
          onOpenChange={setAberto}
          estabelecimentoId={estabelecimentoId}
          estabelecimentoNome={estabelecimentoAtual?.nome}
          tipoInicial={tipoRelatorio}
          competenciaInicial={competencia}
          convenioInicial={convenio}
          modoFonteInicial={modoFonte}
          criterioPeriodoInicial={criterioPeriodo}
        />
      )}
    </>
  );
}
