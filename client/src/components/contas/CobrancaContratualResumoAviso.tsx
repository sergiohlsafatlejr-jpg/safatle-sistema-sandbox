import React from "react";
import type { ResumoAvisoAmbulatorial } from "../../../../server/cobrancaContratualResumoAmbulatorial";

function moeda(valor: string | null) {
  return valor === null ? "—" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(valor));
}

/** Independente do badge de regras persistidas; nunca altera seleção/liberação. */
export function CobrancaContratualResumoAviso({ resumo, carregando }: {
  resumo?: ResumoAvisoAmbulatorial; carregando?: boolean;
}) {
  return <div className="mt-2 rounded border p-2 text-[11px] text-muted-foreground" aria-label="Aviso agregado XML x Contrato">
    <p className="font-semibold">XML x Contrato · apenas aviso</p>
    {carregando ? <p role="status">Consultando versão XML vigente…</p>
      : !resumo || resumo.status === "indisponivel" ? <p role="status">Comparativo indisponível; não indica ausência de divergência.</p>
      : resumo.status === "indeterminado" ? <p role="status">Recorte XML sem identidade única ou dados completos; sem agregado.</p>
      : resumo.totalItens === 0 ? <p>Nenhum item no snapshot XML vigente (0 itens); sem comparação.</p>
      : <>
        <p>{resumo.acima} acima · {resumo.abaixo} abaixo · {resumo.conformes} na tolerância de R$ 0,05</p>
        <p>Diferença acima: {moeda(resumo.diferencaAcima)} · abaixo: {moeda(resumo.diferencaAbaixo)}</p>
        {resumo.status === "parcial" && <p role="status">Comparação parcial: {resumo.semBase} sem base/preço elegível · {resumo.indisponiveis} indisponível(is).</p>}
      </>}
    <p>Vigência por data de execução; diferenças não são perda comprovada nem ajuste financeiro.</p>
  </div>;
}
