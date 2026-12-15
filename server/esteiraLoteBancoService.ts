import { TRPCError } from "@trpc/server";
import { and, eq, isNull, or } from "drizzle-orm";
import {
  contasConvenioItens,
  contasConvenioResumo,
  convenios,
  fabricaContas,
  fabricaHistoricoFluxo,
} from "../drizzle/schema";
import { lerLoteAmbulatorialFabricaBanco } from "./fabricaBancoOrigem";

type GuiaAgrupada = {
  chave: string;
  numeroContaHospital: string | null;
  numeroAtendimento: string | null;
  numeroGuia: string;
  pacienteNome: string;
  carteiraBeneficiario: string | null;
  convenioNomeOrigem: string;
  dataEntrada: string | null;
  dataAlta: string | null;
  competencia: string | null;
  protocolo: string | null;
  valorTotal: number;
  itens: Array<{
    codigoItem: string | null;
    descricaoItem: string;
    quantidade: number;
    valorUnitario: number;
    valorTotal: number;
    dataExecucao: string | null;
    setorOrigem: string | null;
    prestador: string | null;
  }>;
};

function txt(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
}

function norm(s: string | null | undefined): string {
  return (s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase();
}

function getFlex(row: Record<string, unknown>, ...keys: string[]): unknown {
  for (const k of keys) {
    if (row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== "") {
      return row[k];
    }
    const lower = k.toLowerCase();
    if (row[lower] !== undefined && row[lower] !== null && String(row[lower]).trim() !== "") {
      return row[lower];
    }
    const upper = k.toUpperCase();
    if (row[upper] !== undefined && row[upper] !== null && String(row[upper]).trim() !== "") {
      return row[upper];
    }
  }
  return null;
}

function parseNum(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (v === null || v === undefined || v === "") return 0;
  const str = String(v).trim().replace(",", ".");
  const n = Number(str);
  return Number.isFinite(n) ? n : 0;
}

function formatDateIso(v: unknown): string | null {
  if (!v) return null;
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return v.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const br = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  const parsed = new Date(s);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

function agruparLinhasLoteBanco(
  rows: Array<Record<string, unknown>>
): GuiaAgrupada[] {
  const mapa = new Map<string, GuiaAgrupada>();

  for (const row of rows) {
    const numConta = txt(getFlex(row, "numconta", "numero_conta", "conta"));
    const numGuia = txt(getFlex(row, "guiacobra", "guia_cobra", "guia", "nr_guia"));
    const numAtend = txt(getFlex(row, "numatend", "numero_atendimento", "atendimento"));
    const chave = numConta || numGuia || numAtend;
    if (!chave) continue;

    let grupo = mapa.get(chave);
    if (!grupo) {
      const paciente =
        txt(getFlex(row, "nomepaciente", "paciente", "nomepac", "nome_paciente")) ||
        "Paciente não informado";
      const convenioNomeOrigem =
        txt(getFlex(row, "nomeconv", "nomeplaco", "convenio", "nome_convenio")) ||
        "Não informado";
      const compRaw = txt(getFlex(row, "mesprod", "competencia", "mes_prod"));
      const competencia = compRaw ? compRaw.replace("-", "/") : null;

      grupo = {
        chave,
        numeroContaHospital: numConta,
        numeroAtendimento: numAtend,
        numeroGuia: numGuia || numConta || numAtend || chave,
        pacienteNome: paciente.slice(0, 255),
        carteiraBeneficiario: txt(getFlex(row, "matricula", "carteirinha", "carteira")),
        convenioNomeOrigem: convenioNomeOrigem.slice(0, 255),
        dataEntrada: formatDateIso(
          getFlex(row, "dataint", "datatend", "data_entrada", "data_internacao", "data")
        ),
        dataAlta: formatDateIso(
          getFlex(row, "datasai", "data_saida", "data_alta", "data")
        ),
        competencia,
        protocolo: txt(getFlex(row, "protocolo")),
        valorTotal: 0,
        itens: [],
      };
      mapa.set(chave, grupo);
    }

    const codItem = txt(getFlex(row, "procdisco", "codproprio", "codigo_item", "codigo"));
    const descItem =
      txt(getFlex(row, "descricao", "descricao_item", "nome_procedimento")) ||
      codItem ||
      "Item";
    const qtd = parseNum(getFlex(row, "quantidade", "qtd")) || 1;
    const vlTotal = parseNum(getFlex(row, "vl_faturado", "vltotreais", "valor_total"));
    const vlUnit =
      parseNum(getFlex(row, "vl_unitario", "vlunitab", "valor_unitario")) ||
      (qtd > 0 ? vlTotal / qtd : vlTotal);

    if (codItem || descItem !== "Item" || vlTotal > 0) {
      grupo.itens.push({
        codigoItem: codItem ? codItem.slice(0, 50) : null,
        descricaoItem: descItem,
        quantidade: qtd,
        valorUnitario: vlUnit,
        valorTotal: vlTotal,
        dataExecucao: formatDateIso(getFlex(row, "data", "data_execucao", "dataint")),
        setorOrigem: txt(getFlex(row, "nomecc", "codcc")),
        prestador: txt(getFlex(row, "nomeprest", "prestexe")),
      });
      grupo.valorTotal += vlTotal;
    }
  }

  return Array.from(mapa.values());
}

async function resolverConvenioLote(
  db: any,
  hospitalId: number,
  convenioIdInformado: number | null | undefined,
  nomeOrigem: string
): Promise<{ id: number | null; nome: string }> {
  const lista = await db
    .select()
    .from(convenios)
    .where(
      and(
        or(
          eq(convenios.estabelecimentoId, hospitalId),
          isNull(convenios.estabelecimentoId)
        ),
        eq(convenios.ativo, "sim")
      )
    );

  if (convenioIdInformado) {
    const found = lista.find((c: any) => Number(c.id) === Number(convenioIdInformado));
    if (found) return { id: Number(found.id), nome: String(found.nome) };
  }

  const alvo = norm(nomeOrigem);
  if (alvo) {
    const exato = lista.find((c: any) => norm(c.nome) === alvo);
    if (exato) return { id: Number(exato.id), nome: String(exato.nome) };
  }

  return { id: convenioIdInformado ?? null, nome: nomeOrigem || "Não informado" };
}

export async function preverLoteAmbulatorialBancoService(params: {
  db: any;
  hospitalEstabelecimentoId: number;
  numeroLote: string;
  convenioId?: number | null;
}) {
  const loteLimpo = params.numeroLote.trim();
  const remote = await lerLoteAmbulatorialFabricaBanco(
    params.db,
    params.hospitalEstabelecimentoId,
    loteLimpo
  );
  const guias = agruparLinhasLoteBanco(remote.dados);
  if (guias.length === 0) {
    return {
      encontrada: false as const,
      numeroLote: loteLimpo,
      configSource: remote.configSource,
      duracaoMs: remote.duracaoMs,
      totalGuias: 0,
      totalItens: 0,
      valorTotal: 0,
      convenioId: null as number | null,
      convenioNome: "",
      competencia: null as string | null,
      amostraGuias: [] as Array<{
        numeroConta: string | null;
        numeroGuia: string;
        paciente: string;
        totalItens: number;
        valorTotal: number;
      }>,
    };
  }

  const conv = await resolverConvenioLote(
    params.db,
    params.hospitalEstabelecimentoId,
    params.convenioId,
    guias[0].convenioNomeOrigem
  );
  const totalItens = guias.reduce((acc, g) => acc + g.itens.length, 0);
  const valorTotal = guias.reduce((acc, g) => acc + g.valorTotal, 0);
  const competencia = guias.find(g => g.competencia)?.competencia ?? null;

  return {
    encontrada: true as const,
    numeroLote: loteLimpo,
    configSource: remote.configSource,
    duracaoMs: remote.duracaoMs,
    totalGuias: guias.length,
    totalItens,
    valorTotal: Number(valorTotal.toFixed(2)),
    convenioId: conv.id,
    convenioNome: conv.nome,
    competencia,
    amostraGuias: guias.slice(0, 15).map(g => ({
      numeroConta: g.numeroContaHospital,
      numeroGuia: g.numeroGuia,
      paciente: g.pacienteNome,
      totalItens: g.itens.length,
      valorTotal: Number(g.valorTotal.toFixed(2)),
    })),
  };
}

export async function importarLoteAmbulatorialBancoService(params: {
  db: any;
  usuarioId: number;
  usuarioNome: string;
  hospitalEstabelecimentoId: number;
  numeroLote: string;
  tipoAtendimento: "ambulatorio_sadt" | "pronto_socorro";
  convenioId?: number | null;
  competenciaManual?: string | null;
  destinoInicial?: "faturamento" | "limpeza_prontuario" | "enviado_convenio";
  protocoloEnvio?: string | null;
}) {
  const loteLimpo = params.numeroLote.trim().slice(0, 50);
  const remote = await lerLoteAmbulatorialFabricaBanco(
    params.db,
    params.hospitalEstabelecimentoId,
    loteLimpo
  );
  const guias = agruparLinhasLoteBanco(remote.dados);
  if (guias.length === 0) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: `Nenhuma conta/guia encontrada no banco do hospital para o lote #${loteLimpo}.`,
    });
  }

  const conv = await resolverConvenioLote(
    params.db,
    params.hospitalEstabelecimentoId,
    params.convenioId,
    guias[0].convenioNomeOrigem
  );

  const now = new Date();
  const nowStr = now.toISOString().slice(0, 19).replace("T", " ");
  const destino = params.destinoInicial ?? "faturamento";
  const isDiretoEnvio = destino === "enviado_convenio";
  const isProntoEnvio = destino === "limpeza_prontuario" || isDiretoEnvio;
  const protocoloFinal = isDiretoEnvio
    ? params.protocoloEnvio?.trim() || `LOTE-${loteLimpo}`
    : null;
  const competenciaFinal =
    params.competenciaManual?.trim() ||
    guias.find(g => g.competencia)?.competencia ||
    `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, "0")}`;

  let criadas = 0;
  let atualizadas = 0;
  let totalItensImportados = 0;
  let valorTotalLote = 0;

  // Buscar contas já existentes deste lote/hospital para idempotência
  const existentesLote = await params.db
    .select()
    .from(fabricaContas)
    .where(
      and(
        eq(fabricaContas.hospitalEstabelecimentoId, params.hospitalEstabelecimentoId),
        eq(fabricaContas.numeroLote, loteLimpo)
      )
    );
  const existentePorChave = new Map<string, any>();
  for (const e of existentesLote) {
    if (e.numeroContaHospital) existentePorChave.set(String(e.numeroContaHospital), e);
    if (e.numeroGuia) existentePorChave.set(String(e.numeroGuia), e);
  }

  for (const g of guias) {
    const valorGuiaStr = g.valorTotal.toFixed(2);
    valorTotalLote += g.valorTotal;
    totalItensImportados += g.itens.length;

    const numeroContaResumo = g.numeroContaHospital || g.numeroGuia;

    // 1. Limpar resumo/itens BANCO_CLIENTE anteriores desta mesma conta/lote (idempotência em Conta Convênio)
    await params.db
      .delete(contasConvenioItens)
      .where(
        and(
          eq(contasConvenioItens.estabelecimentoId, params.hospitalEstabelecimentoId),
          eq(contasConvenioItens.origem, "BANCO_CLIENTE"),
          eq(contasConvenioItens.numeroLote, loteLimpo),
          eq(contasConvenioItens.numeroConta, numeroContaResumo)
        )
      );
    await params.db
      .delete(contasConvenioResumo)
      .where(
        and(
          eq(contasConvenioResumo.estabelecimentoId, params.hospitalEstabelecimentoId),
          eq(contasConvenioResumo.origem, "BANCO_CLIENTE"),
          eq(contasConvenioResumo.numeroLote, loteLimpo),
          eq(contasConvenioResumo.numeroConta, numeroContaResumo)
        )
      );

    // 2. Inserir resumo atualizado em contas_convenio_resumo (origem BANCO_CLIENTE)
    const [resResumo] = await params.db.insert(contasConvenioResumo).values({
      numeroConta: numeroContaResumo,
      numeroLote: loteLimpo,
      estabelecimentoId: params.hospitalEstabelecimentoId,
      origem: "BANCO_CLIENTE",
      convenio: conv.nome,
      convenioId: conv.id,
      pacienteNome: g.pacienteNome,
      carteiraBeneficiario: g.carteiraBeneficiario,
      totalItens: g.itens.length,
      valorTotal: valorGuiaStr,
      dataInternacao: g.dataEntrada ? new Date(`${g.dataEntrada}T12:00:00.000Z`) : null,
      dataAlta: g.dataAlta ? new Date(`${g.dataAlta}T12:00:00.000Z`) : null,
      competencia: competenciaFinal,
      statusAnalise: "pendente",
    });
    const resumoId = Number((resResumo as any)?.insertId ?? 0) || null;

    // 2. Inserir itens da guia em contas_convenio_itens
    if (g.itens.length > 0) {
      const chunkSize = 200;
      for (let i = 0; i < g.itens.length; i += chunkSize) {
        const chunk = g.itens.slice(i, i + chunkSize);
        await params.db.insert(contasConvenioItens).values(
          chunk.map(item => ({
            origem: "BANCO_CLIENTE" as const,
            numeroConta: numeroContaResumo,
            numeroGuia: g.numeroGuia,
            numeroLote: loteLimpo,
            protocolo: g.protocolo,
            pacienteNome: g.pacienteNome,
            carteiraBeneficiario: g.carteiraBeneficiario,
            convenio: conv.nome,
            convenioId: conv.id,
            estabelecimentoId: params.hospitalEstabelecimentoId,
            tipoItem: "PROCEDIMENTO",
            codigoItem: item.codigoItem,
            descricaoItem: item.descricaoItem,
            quantidade: String(item.quantidade),
            valorUnitario: item.valorUnitario.toFixed(2),
            valorTotal: item.valorTotal.toFixed(2),
            dataExecucao: item.dataExecucao
              ? new Date(`${item.dataExecucao}T12:00:00.000Z`)
              : null,
          }))
        );
      }
    }

    // 3. Criar ou atualizar na fabrica_contas
    const existente =
      (g.numeroContaHospital && existentePorChave.get(g.numeroContaHospital)) ||
      existentePorChave.get(g.numeroGuia) ||
      null;

    if (existente) {
      await params.db
        .update(fabricaContas)
        .set({
          nomePaciente: g.pacienteNome,
          convenioId: conv.id,
          convenioNome: conv.nome,
          numeroAtendimento: g.numeroAtendimento || existente.numeroAtendimento,
          numeroGuia: g.numeroGuia,
          valorFaturadoFinal: valorGuiaStr,
          totalItensXml: g.itens.length,
          contaConvenioResumoId: resumoId ?? existente.contaConvenioResumoId,
          setorAtual: destino,
          statusSetor: isProntoEnvio ? "concluido" : existente.statusSetor,
          statusAuditoriaRegras: isProntoEnvio ? "conforme" : existente.statusAuditoriaRegras,
          ...(isDiretoEnvio
            ? {
                protocoloEnvioConvenio: protocoloFinal,
                metodoEnvioConvenio: "manual",
                dataEnvioConvenio: nowStr,
              }
            : {}),
          observacoes: `Atualizada pelo Lote #${loteLimpo} via Banco (${remote.configSource})`,
        })
        .where(eq(fabricaContas.id, existente.id));
      atualizadas++;
    } else {
      const [insConta] = await params.db.insert(fabricaContas).values({
        hospitalEstabelecimentoId: params.hospitalEstabelecimentoId,
        convenioId: conv.id,
        convenioNome: conv.nome,
        numeroContaHospital: g.numeroContaHospital,
        numeroAtendimento: g.numeroAtendimento,
        numeroGuia: g.numeroGuia,
        numeroLote: loteLimpo,
        nomePaciente: g.pacienteNome,
        tipoAtendimento: params.tipoAtendimento,
        dataEntrada: g.dataEntrada ? new Date(`${g.dataEntrada}T12:00:00.000Z`) : null,
        dataAlta: g.dataAlta ? new Date(`${g.dataAlta}T12:00:00.000Z`) : null,
        dataRecebimentoSafatle: now,
        setorAtual: destino,
        statusSetor: isProntoEnvio ? "concluido" : "fila",
        faturistaId: params.usuarioId,
        faturistaNome: params.usuarioNome,
        valorFaturadoInicial: valorGuiaStr,
        valorFaturadoFinal: valorGuiaStr,
        totalItensXml: g.itens.length,
        contaConvenioResumoId: resumoId,
        statusAuditoriaRegras: isProntoEnvio ? "conforme" : "pendente",
        totalDivergenciasRegras: 0,
        scoreRiscoAuditoria: 0,
        ...(isDiretoEnvio
          ? {
              protocoloEnvioConvenio: protocoloFinal,
              metodoEnvioConvenio: "manual",
              dataEnvioConvenio: nowStr,
            }
          : {}),
        observacoes: `Importada pelo Lote #${loteLimpo} direto do Banco (${remote.configSource})`,
      });
      const novaContaId = Number((insConta as any)?.insertId ?? 0);
      if (novaContaId > 0) {
        await params.db.insert(fabricaHistoricoFluxo).values({
          fabricaContaId: novaContaId,
          hospitalEstabelecimentoId: params.hospitalEstabelecimentoId,
          setorOrigem: "recepcao",
          setorDestino: destino,
          acao: isDiretoEnvio ? "enviado_convenio" : "criada",
          usuarioId: params.usuarioId,
          usuarioNome: params.usuarioNome,
          dataEntradaSetor: nowStr,
          dataSaidaSetor: nowStr,
          duracaoSegundos: 0,
          valorMovimentado: valorGuiaStr,
          observacao: `Lote Ambulatorial #${loteLimpo} importado direto do banco do hospital (${g.itens.length} itens, R$ ${valorGuiaStr})${isDiretoEnvio ? ` · Enviado direto (Prot.: ${protocoloFinal})` : ""}.`,
        });
      }
      criadas++;
    }
  }

  return {
    sucesso: true as const,
    numeroLote: loteLimpo,
    convenioNome: conv.nome,
    competencia: competenciaFinal,
    totalGuias: guias.length,
    criadas,
    atualizadas,
    totalItensImportados,
    valorTotalLote: Number(valorTotalLote.toFixed(2)),
    configSource: remote.configSource,
  };
}
