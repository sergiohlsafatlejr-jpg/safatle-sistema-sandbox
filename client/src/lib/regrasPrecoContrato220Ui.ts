import {
  regrasContrato220Schema,
  type RegrasContrato220Input,
} from "../../../shared/contratoRegras220";
import type { BaseMatMedFonte, BaseMatMedTipoPreco } from "../../../shared/basesMatMed";

export type BaseFonteValor220 = NonNullable<RegrasContrato220Input["brasindiceBasePreco"]>;
export type BaseRestritoValor220 = NonNullable<
  RegrasContrato220Input["brasindiceRestritoBasePreco"]
>;

export interface BaseMatMedResumoUi {
  id: number;
  nome: string;
  fonte: BaseMatMedFonte;
  basePreco: BaseMatMedTipoPreco;
  percentualPadrao: number;
}

export function hidratarFormRegras220(
  r: Partial<RegrasContrato220Input> & {
    contratoId?: number;
    estabelecimentoId?: number;
  },
  contratoId: number,
  estabelecimentoId: number,
): { ok: true; data: RegrasContrato220Input } | { ok: false; erro: string } {
  if (r.contratoId !== contratoId || r.estabelecimentoId !== estabelecimentoId) {
    return { ok: false, erro: "Resposta de parâmetros fora do escopo" };
  }
  const brasBaseHidratada = r.brasindiceBasePreco ?? r.matMedBasePreco;
  const simproBaseHidratada = r.simproBasePreco ?? r.matMedBasePreco;
  const tnummBaseHidratada = r.tnummBasePreco ?? r.matMedBasePreco;
  const restritoBaseHidratada = r.brasindiceRestritoBasePreco ?? null;
  const parsed = regrasContrato220Schema.safeParse({
    contratoId,
    estabelecimentoId,
    matMedBasePreco: r.matMedBasePreco,
    brasindiceBaseMatMedId: r.brasindiceBaseMatMedId ?? null,
    brasindiceBasePreco: brasBaseHidratada,
    brasindiceMargemDeflator:
      brasBaseHidratada === "tabela_propria" ? 0 : r.brasindiceMargemDeflator,
    brasindiceRestritoBaseMatMedId: r.brasindiceRestritoBaseMatMedId ?? null,
    brasindiceRestritoBasePreco: restritoBaseHidratada,
    brasindiceRestritoMargemDeflator:
      restritoBaseHidratada === "tabela_propria"
        ? 0
        : (r.brasindiceRestritoMargemDeflator ?? null),
    simproBaseMatMedId: r.simproBaseMatMedId ?? null,
    simproBasePreco: simproBaseHidratada,
    simproMargemDeflator: simproBaseHidratada === "tabela_propria" ? 0 : r.simproMargemDeflator,
    tnummBaseMatMedId: r.tnummBaseMatMedId ?? null,
    tnummBasePreco: tnummBaseHidratada,
    tnummMargemDeflator: tnummBaseHidratada === "tabela_propria" ? 0 : r.tnummMargemDeflator,
    priorizarTabelaFixaSobreCatalogo: r.priorizarTabelaFixaSobreCatalogo,
    prazoEnvioDias: r.prazoEnvioDias,
    alertaPreventivoPercentual: r.alertaPreventivoPercentual,
    permiteAcrescimoUrgencia: r.permiteAcrescimoUrgencia,
    percentualAcrescimoUrgencia: r.percentualAcrescimoUrgencia,
    horaInicioNoturno: r.horaInicioNoturno,
    horaFimNoturno: r.horaFimNoturno,
    horarioEspecialFds: r.horarioEspecialFds,
    aplicaAcrescimoEm: r.aplicaAcrescimoEm,
    observacoesRegra: r.observacoesRegra,
  });
  if (parsed.success) return { ok: true, data: parsed.data };
  return { ok: false, erro: "Configuração existente inválida; não foi preenchida automaticamente" };
}

export function derivarBaseLegada220(
  bras: BaseFonteValor220 | null | undefined,
  simpro: BaseFonteValor220 | null | undefined,
  atual: RegrasContrato220Input["matMedBasePreco"],
): RegrasContrato220Input["matMedBasePreco"] {
  const validas = new Set(["pf", "pmc", "pmvg", "auto"]);
  if (bras && validas.has(bras)) return bras as RegrasContrato220Input["matMedBasePreco"];
  if (simpro && validas.has(simpro)) return simpro as RegrasContrato220Input["matMedBasePreco"];
  return atual;
}

export function filtrarBasesParaFonte220(
  basesAtivas: readonly BaseMatMedResumoUi[],
  slot: "brasindice" | "brasindice_restrito" | "simpro" | "tnumm",
): BaseMatMedResumoUi[] {
  if (slot === "brasindice_restrito") {
    return basesAtivas.filter(
      (b) =>
        (b.fonte === "brasindice" && (b.basePreco === "pf" || b.basePreco === "pmvg")) ||
        b.fonte === "tabela_propria",
    );
  }
  return basesAtivas.filter((b) => b.fonte === slot || b.fonte === "tabela_propria");
}

export function margemBloqueadaParaBase220(base: BaseFonteValor220 | null | undefined): boolean {
  return base === "nao_aplica" || base === "tabela_propria";
}

export function margemRestritoBloqueada220(
  baseRestrito: BaseRestritoValor220 | null | undefined,
): boolean {
  return !baseRestrito || baseRestrito === "tabela_propria";
}

export function normalizarPayloadRegras220(form: RegrasContrato220Input): RegrasContrato220Input {
  const brasBaseAtual = form.brasindiceBasePreco ?? form.matMedBasePreco ?? "pf";
  const simproBaseAtual = form.simproBasePreco ?? form.matMedBasePreco ?? "pf";
  const tnummBaseAtual = form.tnummBasePreco ?? form.matMedBasePreco ?? "pf";

  const restritoBase = brasBaseAtual === "pmc" ? (form.brasindiceRestritoBasePreco ?? null) : null;
  const restritoId = brasBaseAtual === "pmc" ? (form.brasindiceRestritoBaseMatMedId ?? null) : null;
  const restritoMargem =
    brasBaseAtual === "pmc" && restritoBase
      ? restritoBase === "tabela_propria"
        ? 0
        : (form.brasindiceRestritoMargemDeflator ?? 0)
      : null;

  return {
    ...form,
    matMedBasePreco: derivarBaseLegada220(
      form.brasindiceBasePreco,
      form.simproBasePreco,
      form.matMedBasePreco,
    ),
    brasindiceMargemDeflator:
      brasBaseAtual === "tabela_propria" ? 0 : form.brasindiceMargemDeflator,
    simproMargemDeflator: simproBaseAtual === "tabela_propria" ? 0 : form.simproMargemDeflator,
    tnummMargemDeflator: tnummBaseAtual === "tabela_propria" ? 0 : form.tnummMargemDeflator,
    brasindiceRestritoBaseMatMedId: restritoId,
    brasindiceRestritoBasePreco: restritoBase,
    brasindiceRestritoMargemDeflator: restritoMargem,
  };
}

export function aplicarSelecaoBaseBrasindice220(
  form: RegrasContrato220Input,
  base: BaseMatMedResumoUi | null,
): RegrasContrato220Input {
  if (!base) {
    return { ...form, brasindiceBaseMatMedId: null };
  }
  const novaBasePreco: BaseFonteValor220 =
    base.fonte === "tabela_propria" ? "tabela_propria" : base.basePreco;
  const ehPmc = novaBasePreco === "pmc";
  return {
    ...form,
    brasindiceBaseMatMedId: base.id,
    brasindiceBasePreco: novaBasePreco,
    brasindiceMargemDeflator: novaBasePreco === "tabela_propria" ? 0 : base.percentualPadrao,
    matMedBasePreco: derivarBaseLegada220(novaBasePreco, form.simproBasePreco, form.matMedBasePreco),
    ...(ehPmc
      ? {}
      : {
          brasindiceRestritoBaseMatMedId: null,
          brasindiceRestritoBasePreco: null,
          brasindiceRestritoMargemDeflator: null,
        }),
  };
}

export function aplicarSelecaoBaseRestrito220(
  form: RegrasContrato220Input,
  base: BaseMatMedResumoUi | null,
): RegrasContrato220Input {
  if (!base) {
    return {
      ...form,
      brasindiceRestritoBaseMatMedId: null,
      brasindiceRestritoBasePreco: null,
      brasindiceRestritoMargemDeflator: null,
    };
  }
  if (base.fonte === "brasindice" && base.basePreco !== "pf" && base.basePreco !== "pmvg") {
    return form;
  }
  const novoTipo: BaseRestritoValor220 =
    base.fonte === "tabela_propria"
      ? "tabela_propria"
      : base.basePreco === "pmvg"
        ? "pmvg"
        : "pf";
  return {
    ...form,
    brasindiceRestritoBaseMatMedId: base.id,
    brasindiceRestritoBasePreco: novoTipo,
    brasindiceRestritoMargemDeflator: novoTipo === "tabela_propria" ? 0 : base.percentualPadrao,
  };
}

export function aplicarSelecaoBaseSimpro220(
  form: RegrasContrato220Input,
  base: BaseMatMedResumoUi | null,
): RegrasContrato220Input {
  if (!base) {
    return { ...form, simproBaseMatMedId: null };
  }
  const novaBasePreco: BaseFonteValor220 =
    base.fonte === "tabela_propria" ? "tabela_propria" : base.basePreco;
  return {
    ...form,
    simproBaseMatMedId: base.id,
    simproBasePreco: novaBasePreco,
    simproMargemDeflator: novaBasePreco === "tabela_propria" ? 0 : base.percentualPadrao,
    matMedBasePreco: derivarBaseLegada220(
      form.brasindiceBasePreco,
      novaBasePreco,
      form.matMedBasePreco,
    ),
  };
}

export function aplicarSelecaoBaseTnumm220(
  form: RegrasContrato220Input,
  base: BaseMatMedResumoUi | null,
): RegrasContrato220Input {
  if (!base) {
    return { ...form, tnummBaseMatMedId: null };
  }
  const novaBasePreco: BaseFonteValor220 =
    base.fonte === "tabela_propria" ? "tabela_propria" : base.basePreco;
  return {
    ...form,
    tnummBaseMatMedId: base.id,
    tnummBasePreco: novaBasePreco,
    tnummMargemDeflator: novaBasePreco === "tabela_propria" ? 0 : base.percentualPadrao,
  };
}
