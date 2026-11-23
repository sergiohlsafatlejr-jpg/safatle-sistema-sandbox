import { memo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Ban, Zap, RotateCcw, Check } from "lucide-react";
import { aceiteValorRecursoExibicao } from "@/lib/aceiteValorRecursoExibicao";
import { detalheGlosaAcatadaExibicao } from "@/lib/glosaAcatadaExibicao";
import {
  statusDecisaoIndividual,
  type StatusDecisaoExibicao,
} from "@/lib/decisaoStatusExibicao";
import { CelulaTipoGlosaBadge } from "./EsteiraRecursoGlosaNav";
import {
  CLASSIFICACAO_CONTRATO_UI,
  contestavelPorContrato,
  type ClassificacaoGlosaContrato,
} from "./recursoGlosaContrato";
import type { GlosaPadronizadaDicionario } from "@shared/glossaryGlosas";

type Props = {
  row: any;
  tipo: "guia" | "item" | "motivo";
  selecionado: boolean;
  checkboxDesabilitado: boolean;
  acoesPermitidas: boolean;
  mutacaoPendente: boolean;
  modoConferencia: boolean;
  editingJustificativa: { id: number; value: string; fonte?: string } | null;
  editingValorRecurso: { id: number; value: string; fonte?: string } | null;
  glosa: GlosaPadronizadaDicionario | null;
  agir: (acao: string, row: any, valor?: any) => void;
};
const formatCurrency = (v: number) => `R$ ${v.toFixed(2).replace(".", ",")}`;
const formatDate = (d: string | null) => {
  if (!d) return "-";
  const parts = d.split("-");
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : d;
};
export const DemonstrativoDetalheLinha = memo(
  function DemonstrativoDetalheLinha({
    row,
    tipo,
    selecionado,
    checkboxDesabilitado,
    acoesPermitidas,
    mutacaoPendente,
    modoConferencia,
    editingJustificativa,
    editingValorRecurso,
    glosa,
    agir,
  }: Props) {
    const exibicao = aceiteValorRecursoExibicao(row);
    const pagamento = detalheGlosaAcatadaExibicao(row);
    const isAceiteAuto = Boolean(
      row.glosaAceitaPor &&
        (row.glosaAceitaPor.includes("Aceite Auto") ||
          row.glosaAceitaPor.includes("(Auto:"))
    );
    return (
      <tr
        className={`border-b hover:bg-muted/20 ${selecionado ? "bg-blue-50/50 dark:bg-blue-950/20" : ""}`}
        data-detalhe-id={row.id}
      >
        <td className="p-2 text-center" onClick={e => e.stopPropagation()}>
          <Checkbox
            aria-label={`Selecionar item ${row.codigo || row.id}`}
            checked={selecionado}
            disabled={
              checkboxDesabilitado ||
              row.fonte !== "demo" ||
              !Number.isSafeInteger(row.id) ||
              row.id <= 0 ||
              !!row.somenteLeitura
            }
            onCheckedChange={() => agir("selecionar", row)}
          />
        </td>
        {tipo !== "guia" && <td className="p-2 font-mono">{row.guia}</td>}
        {tipo !== "guia" && <td className="p-2">{row.paciente}</td>}
        {tipo !== "guia" && (
          <td className="p-2 font-mono">{row.lote || "-"}</td>
        )}
        {tipo !== "guia" && (
          <td className="p-2 font-mono">{row.protocolo || "-"}</td>
        )}
        {tipo === "guia" && <td className="p-2 font-mono">{row.codigo}</td>}
        {tipo === "guia" && (
          <td className="p-2 max-w-[200px] truncate">{row.descricao}</td>
        )}
        {tipo === "guia" && <td className="p-2">{row.tipo || "-"}</td>}
        <td className="p-2">{formatDate(row.dataExecucao)}</td>
        <td className="p-2 text-right">{row.qtde}</td>
        <td className="p-2 text-right">{formatCurrency(row.valorFaturado)}</td>
        <td className="p-2 text-right">{formatCurrency(row.valorPago)}</td>
        <td className="p-2 text-right text-red-600">
          {formatCurrency(row.valorGlosa)}
        </td>
        <td className="p-2 text-right" data-glosa-acatada-detalhe>
          <span
            className={
              pagamento.paga
                ? "font-semibold text-green-700"
                : "text-muted-foreground"
            }
          >
            {pagamento.valor}
          </span>
          {pagamento.paga && (
            <Badge
              variant="outline"
              className="mt-1 border-green-300 bg-green-50 text-green-800"
              data-glosa-acatada-badge
            >
              Recurso acatado
            </Badge>
          )}
          <p className="mt-1 text-[10px] text-muted-foreground">
            {pagamento.observacao}
          </p>
          {pagamento.origem && (
            <p
              className="mt-1 text-[10px] text-muted-foreground"
              data-glosa-acatada-origem
            >
              {pagamento.origem}
            </p>
          )}
          {pagamento.dataTextual && (
            <p
              className="mt-1 text-[10px] text-muted-foreground"
              data-glosa-acatada-data
            >
              Data informada na orientação: {pagamento.dataTextual}
            </p>
          )}
        </td>
        {renderCelulasContrato(row)}
        <td className="p-2 font-mono" title={glosa?.textoFormatado || ""}>
          {row.codigoGlosa || "-"}
        </td>
        <td
          className="p-2 max-w-[180px] truncate"
          title={glosa?.descricao || row.motivoGlosa || ""}
        >
          {glosa?.descricao || row.motivoGlosa}
        </td>
        <td className="p-2">
          <CelulaTipoGlosaBadge row={row} />
        </td>
        <td className="p-2 text-right" data-valor-recurso-exibicao>
          {exibicao.aceita ? (
            <span className="text-muted-foreground">
              {formatCurrency(exibicao.valorRecurso)}
            </span>
          ) : !acoesPermitidas ? (
            <span>{formatCurrency(row.valorRecurso)}</span>
          ) : editingValorRecurso?.id === row.id ? (
            <div className="flex items-center gap-1">
              <Input
                className="h-6 w-20 text-xs"
                value={editingValorRecurso!.value}
                onChange={e => agir("valorChange", row, e.target.value)}
                onKeyDown={e => e.key === "Enter" && agir("valorSalvar", row)}
                onBlur={() => agir("valorSalvar", row)}
                autoFocus
              />
            </div>
          ) : (
            <span
              className="cursor-pointer text-blue-600 hover:underline"
              onClick={e => {
                e.stopPropagation();
                agir("valorEditar", row);
              }}
            >
              {formatCurrency(row.valorRecurso)}
            </span>
          )}
        </td>
        <td
          className="p-2 text-center"
          data-aceite-origem={exibicao.origem || undefined}
        >
          {exibicao.aceita ? (
            <div className="flex flex-col items-center gap-1">
              <Badge variant="destructive" className="text-xs">
                <Ban className="h-3 w-3 mr-1" /> Não recorrer
              </Badge>
              {!exibicao.aceiteDecisao &&
              exibicao.aceiteOperacional &&
              row.glosaAceitaPor ? (
                <div
                  className="text-[10px] text-muted-foreground flex items-center justify-center gap-1 max-w-[160px]"
                  title={row.glosaAceitaPor}
                >
                  {isAceiteAuto && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-purple-100 text-purple-700 text-[9px] font-semibold border border-purple-200 shrink-0">
                      <Zap className="h-2.5 w-2.5" />
                      Auto
                    </span>
                  )}
                  <span className="truncate">{row.glosaAceitaPor}</span>
                </div>
              ) : exibicao.origem ? (
                <p className="text-[10px] text-muted-foreground">
                  {exibicao.origem}
                </p>
              ) : null}
              {acoesPermitidas && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-[11px] border-blue-300 text-blue-700 hover:bg-blue-50"
                  disabled={mutacaoPendente}
                  onClick={e => {
                    e.stopPropagation();
                    agir("aceitar", row, false);
                  }}
                >
                  <RotateCcw className="h-3 w-3 mr-1" /> Voltar p/ recurso
                </Button>
              )}
            </div>
          ) : !acoesPermitidas ? (
            <span>Não marcado</span>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              className="h-6 text-xs"
              onClick={e => {
                e.stopPropagation();
                agir("aceitar", row, true);
              }}
            >
              <Check className="h-3 w-3 mr-1" /> Aceitar
            </Button>
          )}
        </td>
        <td className="p-2 min-w-[240px] max-w-sm" data-decisao-registrada>
          {renderStatusDecisao(statusDecisaoIndividual(row.classificacaoGlosa))}
          {(row.classificacaoGlosa === "recursar" ||
            row.classificacaoGlosa === "aceitar") && (
            <>
              <p className="whitespace-pre-wrap break-words">
                Orientação da análise:{" "}
                {row.classificacaoMotivo || "Não informada"}
              </p>
              {row.classificacaoGlosa === "aceitar" && (
                <>
                  <p className="whitespace-pre-wrap break-words">
                    Motivo do aceite (decisão):{" "}
                    {row.motivoAceite || "Não informado"}
                  </p>
                  <p>
                    Data da decisão de aceite:{" "}
                    {row.dataAceite
                      ? new Date(row.dataAceite).toLocaleDateString("pt-BR")
                      : "Não informada"}
                  </p>
                </>
              )}
              {modoConferencia &&
                ((row.classificacaoGlosa === "recursar" &&
                  exibicao.aceiteOperacional) ||
                  (row.classificacaoGlosa === "aceitar" &&
                    (row.justificativa || row.recursoId))) && (
                  <p className="text-amber-700">
                    Decisão e dados operacionais existentes podem divergir;
                    nenhuma defesa, aceite ou recurso foi alterado por esta
                    conferência.
                  </p>
                )}
            </>
          )}
        </td>
        <td className="p-2">
          {!acoesPermitidas ? (
            <span className="whitespace-pre-wrap">
              {row.justificativa || "Sem justificativa de recurso"}
            </span>
          ) : editingJustificativa?.id === row.id ? (
            <div className="flex items-center gap-1">
              <Input
                className="h-6 text-xs"
                value={editingJustificativa!.value}
                onChange={e => agir("justificativaChange", row, e.target.value)}
                onKeyDown={e =>
                  e.key === "Enter" && agir("justificativaSalvar", row)
                }
                onBlur={() => agir("justificativaSalvar", row)}
                autoFocus
              />
            </div>
          ) : (
            <span
              className={`cursor-pointer hover:underline ${row.justificativa ? "text-green-700" : "text-muted-foreground italic"}`}
              onClick={e => {
                e.stopPropagation();
                agir("justificativaEditar", row);
              }}
            >
              {row.justificativa || "Clique para adicionar"} ✏️
            </span>
          )}
        </td>
      </tr>
    );
    function renderCelulasContrato(row: any) {
      const ui = row.classificacaoContrato
        ? CLASSIFICACAO_CONTRATO_UI[
            row.classificacaoContrato as ClassificacaoGlosaContrato
          ]
        : undefined;
      const detalhePreco =
        row.valorContratadoUnitario != null
          ? `Unitário contratado ${formatCurrency(Number(row.valorContratadoUnitario))}${row.tabelaContratual ? ` · ${row.tabelaContratual}` : ""}${row.vigenciaTabelaContratual ? ` (vigente desde ${formatDate(row.vigenciaTabelaContratual)})` : ""}`
          : undefined;
      return (
        <>
          <td className="p-2 text-right" title={detalhePreco}>
            {row.valorContratadoTotal != null ? (
              formatCurrency(Number(row.valorContratadoTotal))
            ) : row.valorContratadoUnitario != null ? (
              <span className="text-muted-foreground">
                {formatCurrency(Number(row.valorContratadoUnitario))}/un
              </span>
            ) : (
              <span className="text-muted-foreground">-</span>
            )}
          </td>
          <td className="p-2">
            {ui ? (
              <div className="flex flex-col items-start gap-0.5">
                <Badge
                  variant="outline"
                  className={`text-[10px] ${ui.className}`}
                  title={ui.descricao}
                >
                  {ui.label}
                </Badge>
                {row.tabelaContratual && (
                  <span
                    className="text-[10px] text-muted-foreground max-w-[140px] truncate"
                    title={row.tabelaContratual}
                  >
                    {row.tabelaContratual}
                  </span>
                )}
                {contestavelPorContrato(row) && (
                  <button
                    type="button"
                    className="text-[10px] font-medium text-emerald-700 hover:underline disabled:opacity-50"
                    disabled={!acoesPermitidas || mutacaoPendente}
                    title="Aplicar valor de recurso e fundamentação contratual neste item"
                    onClick={e => {
                      e.stopPropagation();
                      agir("contrato", row);
                    }}
                  >
                    Fundamentar{" "}
                    {formatCurrency(Number(row.valorRecursoSugeridoContrato))}
                  </button>
                )}
              </div>
            ) : (
              <span className="text-muted-foreground">-</span>
            )}
          </td>
        </>
      );
    }

    function renderStatusDecisao(status: StatusDecisaoExibicao) {
      return (
        <div className="space-y-1">
          <Badge
            variant="outline"
            className={`text-xs ${status.tipo === "recursar" ? "border-blue-300 bg-blue-50 text-blue-800" : status.tipo === "aceitar" ? "border-orange-300 bg-orange-50 text-orange-800" : status.tipo === "mistas-parciais" ? "border-amber-300 bg-amber-50 text-amber-800" : "text-muted-foreground"}`}
          >
            {status.tipo === "aceitar" ? "Não recorrer (Não)" : status.rotulo}
          </Badge>
          {status.resumo && (
            <p className="text-[10px] text-muted-foreground">{status.resumo}</p>
          )}
        </div>
      );
    }
  }
);
