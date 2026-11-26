import { describe, expect, it } from "vitest";
import type { CatalogoBrasindiceSimpro, CatalogoFonte } from "../drizzle/schema";
import {
  catalogoBrasindiceSimpro,
  estabelecimentos,
} from "../drizzle/schema";
import {
  parseArquivoCatalogoBrasindiceSimpro,
  selecionarReferenciaMatMedAplicavel,
} from "./catalogoBrasindiceSimproService";
import {
  buscarReferenciaMatMedNoMapa,
  construirRegraPadrao,
  resolverReferenciasMatMedParaItens,
} from "./contratoRegrasAuditoriaService";

const codigo = "7891234567890";
const pedido = {
  estabelecimentoId: 7,
  ufHospital: "GO",
  codigoItem: codigo,
  dataExecucao: "2026-05-10",
};

// Importador real, dados exclusivamente sintéticos; persistência é simulada abaixo.
function importarAlias(fonte: CatalogoFonte, alias: "codigoTuss" | "codigoEan") {
  const csv = [
    "Código;Código TUSS;EAN;Descrição;Fator Fracionamento;PF;PMC",
    `001122;${alias === "codigoTuss" ? codigo : ""};${alias === "codigoEan" ? codigo : ""};ITEM SINTETICO;1;100;140`,
  ].join("\n");
  const parsed = parseArquivoCatalogoBrasindiceSimpro({
    conteudoBase64: Buffer.from(csv).toString("base64"),
    nomeArquivo: "regressao-alias.csv",
    fonte,
    uf: fonte === "brasindice" ? "GO" : "BR",
    edicao: "P2-2026",
    vigenciaInicio: "2026-01-01",
  });
  expect(parsed.totalErros).toBe(0);
  expect(parsed.itens).toHaveLength(1);
  expect(parsed.itens[0][alias]).toBe(codigo);
  return {
    ...parsed.itens[0],
    id: 1,
    estabelecimentoId: null,
    vigenciaInicio: new Date("2026-01-01T00:00:00Z"),
    vigenciaFim: null,
    ativo: "sim",
    origemArquivo: null,
    importadoPorId: null,
    importadoPorNome: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
  } as CatalogoBrasindiceSimpro;
}

function fonteErrada(alias: CatalogoBrasindiceSimpro): CatalogoBrasindiceSimpro {
  return {
    ...alias,
    id: 2,
    fonte: alias.fonte === "brasindice" ? "simpro" : "brasindice",
    codigo,
    codigoTuss: null,
    codigoEan: null,
    uf: alias.fonte === "brasindice" ? "BR" : "GO",
    aliquotaIcms: "19.00",
    estabelecimentoId: 7,
    valorUnitarioPf: "999.0000",
  };
}

function dbLeitura(candidatos: CatalogoBrasindiceSimpro[]) {
  return {
    select: () => ({
      from: (table: unknown) => ({
        // O mock devolve inclusive candidatos fora do escopo, exercitando o filtro em memória.
        where: async () => table === estabelecimentos
          ? [{ uf: "GO" }]
          : table === catalogoBrasindiceSimpro ? candidatos : [],
      }),
    }),
  };
}

describe("P2 #248 — fonte correta antes de código exato cruzado", () => {
  it.each([
    ["brasindice", "codigoTuss"],
    ["brasindice", "codigoEan"],
    ["simpro", "codigoTuss"],
    ["simpro", "codigoEan"],
  ] as const)("importador → seletor: %s/%s vence exato da outra fonte", (fonte, campo) => {
    const alias = importarAlias(fonte, campo);
    const cruzado = fonteErrada(alias);
    for (const candidatos of [[cruzado, alias], [alias, cruzado]]) {
      expect(selecionarReferenciaMatMedAplicavel(candidatos, {
        ...pedido, fontePreferencial: fonte,
      })).toMatchObject({
        item: { id: alias.id, fonte },
        matchTipo: campo === "codigoTuss" ? "codigo_tuss" : "codigo_ean",
      });
    }
    // Sem fonte preferencial, o ranking anterior por código continua válido.
    expect(selecionarReferenciaMatMedAplicavel([alias, cruzado], pedido)?.item.id).toBe(2);
  });

  it("mantém preferência hospitalar dentro da mesma fonte e mesmo tipo de match", () => {
    const global = importarAlias("brasindice", "codigoTuss");
    const hospital = { ...global, id: 3, estabelecimentoId: 7 };
    const outroHospital = { ...hospital, id: 4, estabelecimentoId: 99 };
    expect(selecionarReferenciaMatMedAplicavel([global, hospital, outroHospital], {
      ...pedido, fontePreferencial: "brasindice",
    })?.item.id).toBe(3);
    expect(selecionarReferenciaMatMedAplicavel([global, outroHospital], {
      ...pedido, fontePreferencial: "brasindice",
    })?.item.id).toBe(1);
  });

  it("não flexibiliza fonte permitida, UF, vigência, ativo nem ambiguidade", () => {
    const alias = importarAlias("brasindice", "codigoTuss");
    const restrito = { ...pedido, fontePreferencial: "brasindice" as const, fontesPermitidas: ["brasindice"] as const };
    const invalidos: CatalogoBrasindiceSimpro[] = [
      fonteErrada(alias),
      { ...alias, id: 3, uf: "SP" },
      { ...alias, id: 4, estabelecimentoId: 99 },
      { ...alias, id: 5, ativo: "nao" },
      { ...alias, id: 6, vigenciaInicio: new Date("2027-01-01T00:00:00Z") },
      { ...alias, id: 7, vigenciaFim: new Date("2026-01-02T00:00:00Z") },
      { ...alias, id: 8, aliquotaIcms: null },
    ];
    expect(selecionarReferenciaMatMedAplicavel(invalidos, restrito)).toBeNull();
    expect(() => selecionarReferenciaMatMedAplicavel([alias, { ...alias, id: 9 }], restrito))
      .toThrow(/ambígua/);
  });

  it.each(["brasindice", "simpro"] as const)("auditor usa alias %s, sem aprovar preço cruzado quando alias falta", async (fonte) => {
    const alias = importarAlias(fonte, "codigoTuss");
    const cruzado = fonteErrada(alias);
    const regra = {
      ...construirRegraPadrao({ contratoId: 10, estabelecimentoId: 7, convenioId: 2, tipoTabelaMatMed: "brasindice_simpro" }),
      brasindiceBasePreco: "pf" as const,
      simproBasePreco: "pf" as const,
    };
    const item = {
      codigoItem: codigo,
      dataExecucao: pedido.dataExecucao,
      codigoTabela: fonte === "brasindice" ? "20" : "18",
      tipoItem: fonte === "brasindice" ? "medicamento" : "material",
    };
    const mapa = await resolverReferenciasMatMedParaItens(dbLeitura([cruzado, alias]), {
      estabelecimentoId: 7, regra, itens: [item],
    });
    expect(buscarReferenciaMatMedNoMapa(mapa, item)).toMatchObject({
      catalogoFonte: fonte, valorUnitarioBase: 100,
    });
    const semAlias = await resolverReferenciasMatMedParaItens(dbLeitura([cruzado]), {
      estabelecimentoId: 7, regra, itens: [item],
    });
    expect(buscarReferenciaMatMedNoMapa(semAlias, item)).toBeUndefined();
    expect(semAlias.size).toBe(0);
  });
});
