import React, { useState } from "react";
import { trpc } from "@/lib/trpc";

export type EscopoAvisoContratual = {
  numeroConta: string;
  estabelecimentoId: number;
  numeroLote?: string;
  arquivoId?: number;
  competencia?: string;
};

const situacoes = {
  cobranca_menor_contrato: "Abaixo do contrato",
  cobranca_maior_contrato: "Acima do contrato",
  conforme_contrato: "Conforme (tolerância de R$ 0,05)",
  sem_preco_tabela: "Sem preço elegível ou contrato vigente",
  indeterminado: "Sem base suficiente",
  auditoria_indisponivel: "Comparativo indisponível",
} as const;

type ItemAviso = {
  id: number;
  codigoItem?: string | null;
  codigoItemTuss?: string | null;
  dataExecucao?: string | Date | null;
  valorTotal?: string | number | null;
  valorContratadoTotal?: number | null;
  diferencaContratoXml?: number | null;
  statusCobrancaContrato?: keyof typeof situacoes;
};

function moeda(valor: number | string | null | undefined) {
  if (valor == null || String(valor).trim() === "" || !Number.isFinite(Number(valor))) return "—";
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(valor));
}

/** Deve ser remontado pela identidade completa da conta/lote; padrão XML puro, sem consulta contratual. */
export function CobrancaContratualAviso({ escopo }: { escopo: EscopoAvisoContratual }) {
  const [ativo, setAtivo] = useState(false);
  const comparativo = trpc.contasConvenio.listarItens.useQuery({
    ...escopo, origem: "XML", incluirComparativoContratual: true,
  }, { enabled: ativo, retry: false });
  const itens: readonly ItemAviso[] = comparativo.data?.items ?? [];
  return (
    <section className="mb-4 rounded-lg border p-3 text-xs" aria-label="Cobrança XML x Contrato">
      <label className="flex flex-wrap items-center gap-2 font-semibold">
        Modo de leitura dos itens
        <select className="rounded border bg-background p-2 text-foreground" value={ativo ? "aviso_contratual" : "xml_puro"}
          onChange={event => setAtivo(event.target.value === "aviso_contratual")}>
          <option value="xml_puro">XML puro (sem comparativo)</option>
          <option value="aviso_contratual">XML x Contrato (apenas aviso)</option>
        </select>
      </label>
      <p className="mt-2 text-muted-foreground">Apenas leitura: não altera preços, decisões, divergências nem libera ou bloqueia o avanço da conta na esteira.</p>
      {ativo && (
        comparativo.isFetching ? <p role="status" className="mt-2">Consultando comparativo contratual…</p> :
        comparativo.isError ? <p role="status" className="mt-2">Comparativo indisponível. Os itens XML e o fluxo foram preservados.</p> :
        !comparativo.data?.items.length ? <p role="status" className="mt-2">Nenhum item no recorte XML selecionado.</p> : (
          <div className="mt-3 overflow-x-auto">
            <p className="mb-2">Cobrança XML x Contrato — vigência na data de execução de cada item. Diferença = contratado menos cobrado; não é ajuste financeiro.</p>
            <table className="w-full text-left">
              <thead><tr><th className="p-2">Código / Data Exec.</th><th className="p-2">Cobrado (XML)</th><th className="p-2">Contratado total</th><th className="p-2">Diferença</th><th className="p-2">Situação (aviso)</th></tr></thead>
              <tbody>{itens.map((item, indice) => {
                const status = item.statusCobrancaContrato;
                const total = item.valorContratadoTotal;
                const diferenca = item.diferencaContratoXml;
                return <tr key={`${item.id}:${indice}`} className="border-t">
                  <td className="p-2">{item.codigoItem || item.codigoItemTuss || "—"} / {item.dataExecucao ? new Date(item.dataExecucao).toLocaleDateString("pt-BR", { timeZone: "UTC" }) : "—"}</td>
                  <td className="p-2">{moeda(item.valorTotal)}</td><td className="p-2">{moeda(total)}</td><td className="p-2">{moeda(diferenca)}</td>
                  <td className="p-2">{status && status in situacoes ? situacoes[status] : "Sem base suficiente"}</td>
                </tr>;
              })}</tbody>
            </table>
          </div>
        )
      )}
    </section>
  );
}
