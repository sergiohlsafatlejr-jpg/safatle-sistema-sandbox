import { useLocation } from "wouter";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  METADADOS_NATUREZA_GLOSA,
  resumirPorNaturezaGlosa,
  type NaturezaOperacionalGlosa,
} from "@shared/classificacaoTipoGlosa";
import {
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  FileCode2,
  FileText,
  Gavel,
  LayoutGrid,
  Link2,
  Package,
  Scale,
  Send,
  Stethoscope,
} from "lucide-react";

export type EtapaEsteiraRecurso =
  | "visao_geral"
  | "conciliacao"
  | "triagem_demonstrativo"
  | "triagem_conciliacao"
  | "lotes"
  | "acompanhamento"
  | "retornos";

const ETAPAS: Array<{
  id: EtapaEsteiraRecurso;
  numero?: string;
  titulo: string;
  subtitulo: string;
  path: string;
  icon: any;
}> = [
  {
    id: "visao_geral",
    titulo: "Esteira Unificada",
    subtitulo: "Visão Geral",
    path: "/esteira-recurso-glosa",
    icon: LayoutGrid,
  },
  {
    id: "conciliacao",
    numero: "1",
    titulo: "Conciliação Cruzada",
    subtitulo: "Faturado × Recebido",
    path: "/conciliacao-cruzada",
    icon: Link2,
  },
  {
    id: "triagem_demonstrativo",
    numero: "2A",
    titulo: "Triagem Demonstrativo",
    subtitulo: "Tabelas & Tipo de Glosa",
    path: "/recurso-glosa-demonstrativo",
    icon: Scale,
  },
  {
    id: "triagem_conciliacao",
    numero: "2B",
    titulo: "Triagem Conciliação",
    subtitulo: "Guias Conciliadas",
    path: "/recurso-glosa-conciliacao",
    icon: Gavel,
  },
  {
    id: "lotes",
    numero: "3",
    titulo: "Lotes XML / Excel",
    subtitulo: "Pacote por Convênio",
    path: "/envio-recursos-lote",
    icon: Package,
  },
  {
    id: "acompanhamento",
    numero: "4",
    titulo: "Acompanhamento",
    subtitulo: "Protocolos & Envio",
    path: "/acompanhamento-recursos",
    icon: Send,
  },
  {
    id: "retornos",
    numero: "5",
    titulo: "Retornos & Baixa",
    subtitulo: "Deferidos / Pagos",
    path: "/retornos-recursos",
    icon: FileCode2,
  },
];

export function EsteiraRecursoGlosaNav({ etapaAtiva }: { etapaAtiva: EtapaEsteiraRecurso }) {
  const [, navigate] = useLocation();

  return (
    <div className="rounded-xl border bg-card p-2 shadow-sm">
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
        {ETAPAS.map((etapa) => {
          const Icon = etapa.icon;
          const ativa = etapa.id === etapaAtiva;
          return (
            <button
              key={etapa.id}
              type="button"
              onClick={() => navigate(etapa.path)}
              className={`flex items-center gap-2 rounded-lg px-3 py-2 text-left transition-all shrink-0 ${
                ativa
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "hover:bg-muted/70 text-foreground"
              }`}
            >
              {etapa.numero ? (
                <span
                  className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${
                    ativa
                      ? "bg-primary-foreground/20 text-primary-foreground"
                      : "bg-muted text-muted-foreground"
                  }`}
                >
                  {etapa.numero}
                </span>
              ) : (
                <Icon className="h-4 w-4 shrink-0" />
              )}
              <div className="leading-tight">
                <div className="text-xs font-semibold">{etapa.titulo}</div>
                <div
                  className={`text-[10px] ${
                    ativa ? "text-primary-foreground/80" : "text-muted-foreground"
                  }`}
                >
                  {etapa.subtitulo}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

const ICONES_NATUREZA: Record<NaturezaOperacionalGlosa, any> = {
  via_expressa_tabela: Scale,
  auditoria_prontuario: Stethoscope,
  elegibilidade_cadastro: ClipboardCheck,
  ajuste_contratual_aceite: CheckCircle2,
};

export function BarraSeparacaoTipoGlosa({
  itens,
  filtroAtivo,
  onChangeFiltro,
  onAplicarTabelaExpressa,
  aplicandoTabela,
}: {
  itens: any[];
  filtroAtivo: NaturezaOperacionalGlosa | "todas";
  onChangeFiltro: (novo: NaturezaOperacionalGlosa | "todas") => void;
  onAplicarTabelaExpressa?: () => void;
  aplicandoTabela?: boolean;
}) {
  if (!itens || itens.length === 0) return null;
  const resumo = resumirPorNaturezaGlosa(itens);
  const moeda = (v: number) =>
    v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

  const contestaveisTabela = itens.filter(
    (it) =>
      !it.glosaAceita &&
      it.classificacaoContrato === "glosa_indevida" &&
      Number(it.valorRecursoSugeridoContrato || 0) > 0,
  );

  const opcoes: Array<{ id: NaturezaOperacionalGlosa; label: string }> = [
    { id: "via_expressa_tabela", label: "Via Expressa · Preço / Tabela" },
    { id: "auditoria_prontuario", label: "Fila Técnica · Prontuário" },
    { id: "elegibilidade_cadastro", label: "Senha / Guia / Cadastro" },
    { id: "ajuste_contratual_aceite", label: "Ajuste Legítimo (Aceite)" },
  ];

  return (
    <div className="mb-3 rounded-lg border bg-background p-2.5 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-semibold text-muted-foreground mr-1">
            Separar por Tipo de Glosa:
          </span>
          <Button
            type="button"
            size="sm"
            variant={filtroAtivo === "todas" ? "default" : "outline"}
            className="h-7 text-xs px-2.5"
            onClick={() => onChangeFiltro("todas")}
          >
            Todas ({itens.length})
          </Button>
          {opcoes.map((op) => {
            const dados = resumo[op.id];
            const Icon = ICONES_NATUREZA[op.id];
            const selecionada = filtroAtivo === op.id;
            return (
              <Button
                key={op.id}
                type="button"
                size="sm"
                variant={selecionada ? "default" : "outline"}
                className="h-7 text-xs px-2.5 gap-1"
                onClick={() => onChangeFiltro(selecionada ? "todas" : op.id)}
                title={METADADOS_NATUREZA_GLOSA[op.id].descricao}
              >
                <Icon className="h-3 w-3" />
                <span>
                  {op.label} ({dados.quantidade})
                </span>
                {dados.valorGlosa > 0 && (
                  <span className="opacity-80 font-mono text-[10px]">
                    · {moeda(dados.valorGlosa)}
                  </span>
                )}
              </Button>
            );
          })}
        </div>

        {onAplicarTabelaExpressa && contestaveisTabela.length > 0 && (
          <Button
            type="button"
            size="sm"
            disabled={aplicandoTabela}
            onClick={onAplicarTabelaExpressa}
            className="h-7 text-xs bg-emerald-600 hover:bg-emerald-700 text-white gap-1"
          >
            <FileCheck2 className="h-3.5 w-3.5" />
            {aplicandoTabela
              ? "Aplicando tabelas..."
              : `Aplicar Tabela / Brasíndice / Simpro (${contestaveisTabela.length})`}
          </Button>
        )}
      </div>
    </div>
  );
}

export function CelulaTipoGlosaBadge({ row }: { row: any }) {
  const nat = (row?.naturezaGlosa as NaturezaOperacionalGlosa | undefined) ?? undefined;
  if (!nat || !METADADOS_NATUREZA_GLOSA[nat]) {
    return <span className="text-muted-foreground">-</span>;
  }
  const meta = METADADOS_NATUREZA_GLOSA[nat];
  const docs: string[] = Array.isArray(row.documentosSugeridos) ? row.documentosSugeridos : [];
  const tooltip = [
    meta.label,
    row.orientacaoOperacional || meta.descricao,
    docs.length ? `Evidência sugerida: ${docs.join(" | ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return (
    <div className="flex flex-col items-start gap-0.5" title={tooltip}>
      <Badge variant="outline" className={`text-[10px] whitespace-nowrap ${meta.badgeClassName}`}>
        {meta.curta}
      </Badge>
      {row.exigeProntuario && docs[0] && (
        <span className="text-[10px] text-muted-foreground max-w-[150px] truncate flex items-center gap-0.5">
          <FileText className="h-2.5 w-2.5 shrink-0" />
          {docs[0]}
        </span>
      )}
    </div>
  );
}
