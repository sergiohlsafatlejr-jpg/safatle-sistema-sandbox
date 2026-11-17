import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  arquivos,
  convenioEstabelecimentoPrestador,
  convenios,
  recebimentoTiss,
  users,
} from "../../drizzle/schema";

const {
  storagePutMock,
  createArquivoMock,
  insertRecebimentoTissMock,
  syncDemonstrativoByArquivoMock,
  mockState,
} = vi.hoisted(() => ({
  storagePutMock: vi.fn(),
  createArquivoMock: vi.fn(),
  insertRecebimentoTissMock: vi.fn(),
  syncDemonstrativoByArquivoMock: vi.fn(),
  mockState: {
    convenio: {
      id: 20,
      estabelecimentoId: 10,
      registroAns: "005711",
      ativo: "sim",
    },
    vinculos: [
      {
        estabelecimentoId: 10,
        convenioId: 20,
        codigoPrestador: "998877",
        ativo: "sim",
      },
    ],
    arquivoCriado: null as Record<string, unknown> | null,
    updatesArquivo: [] as Array<Record<string, unknown>>,
  },
}));

vi.mock("../storage", () => ({
  storagePut: storagePutMock,
}));

vi.mock("../syncDemonstrativo", () => ({
  syncDemonstrativoByArquivo: syncDemonstrativoByArquivoMock,
}));

vi.mock("../db", async () => {
  const atual = await vi.importActual<typeof import("../db")>("../db");
  const drizzleDbMock = {
    transaction: vi.fn(async (callback: (tx: unknown) => Promise<unknown>): Promise<unknown> => callback(drizzleDbMock)),
    insert: (table: unknown) => ({
      values: async (payload: Record<string, unknown> | unknown[]) => {
        if (table === arquivos) {
          const arquivo = await createArquivoMock(payload);
          return [{ insertId: arquivo.id, affectedRows: 1 }];
        }
        if (table === recebimentoTiss) {
          const count = await insertRecebimentoTissMock(payload);
          return [{ affectedRows: count }];
        }
        throw new Error("Tabela inesperada na transacao sintetica TISS");
      },
    }),
    select: () => ({
      from: (table: unknown) => {
        const resolver = () => {
          if (table === convenios) return [mockState.convenio];
          if (table === convenioEstabelecimentoPrestador) return mockState.vinculos;
          if (table === arquivos) {
            return mockState.arquivoCriado ? [mockState.arquivoCriado] : [];
          }
          if (table === users) return [{ id: 7 }];
          if (table === recebimentoTiss) return [];
          return [];
        };
        const chain: any = {
          where: () => chain,
          limit: () => Promise.resolve(resolver()),
          then: (onFulfilled: any, onRejected: any) =>
            Promise.resolve(resolver()).then(onFulfilled, onRejected),
        };
        return chain;
      },
    }),
    update: () => ({
      set: (payload: Record<string, unknown>) => ({
        where: async () => {
          mockState.updatesArquivo.push(payload);
          return [{ affectedRows: 1 }];
        },
      }),
    }),
  };

  return {
    ...atual,
    getDb: async () => drizzleDbMock,
    createArquivo: createArquivoMock,
    insertRecebimentoTiss: insertRecebimentoTissMock,
  };
});

import { processarArquivoRpa } from "./importador";

function criarXmlDemonstrativoTiss(registroAns = "005711", codigoPrestador = "00998877"): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<ans:mensagemTISS xmlns:ans="http://www.ans.gov.br/padroes/tiss/schemas">
  <ans:cabecalho>
    <ans:identificacaoTransacao>
      <ans:tipoTransacao>DEMONSTRATIVO_ANALISE_CONTA</ans:tipoTransacao>
      <ans:dataRegistroTransacao>2026-10-15</ans:dataRegistroTransacao>
    </ans:identificacaoTransacao>
    <ans:Padrao>4.01.00</ans:Padrao>
  </ans:cabecalho>
  <ans:operadoraParaPrestador>
    <ans:demonstrativosRetorno>
      <ans:demonstrativoAnaliseConta>
        <ans:registroANS>${registroAns}</ans:registroANS>
        <ans:dadosPrestador>
          <ans:codigoPrestadorNaOperadora>${codigoPrestador}</ans:codigoPrestadorNaOperadora>
        </ans:dadosPrestador>
        <ans:dadosConta>
          <ans:dadosProtocolo>
            <ans:numeroLote>L-50</ans:numeroLote>
            <ans:numeroProtocolo>778899</ans:numeroProtocolo>
            <ans:relacaoGuias>
              <ans:numeroGuiaPrestador>900123</ans:numeroGuiaPrestador>
              <ans:detalhesGuia>
                <ans:dataRealizacao>2026-10-10</ans:dataRealizacao>
                <ans:codigoProcedimento>10101012</ans:codigoProcedimento>
                <ans:descricaoProcedimento>Consulta</ans:descricaoProcedimento>
                <ans:valorInformado>150.00</ans:valorInformado>
                <ans:valorLiberado>100.00</ans:valorLiberado>
                <ans:codigoGlosa>1001</ans:codigoGlosa>
              </ans:detalhesGuia>
            </ans:relacaoGuias>
          </ans:dadosProtocolo>
        </ans:dadosConta>
      </ans:demonstrativoAnaliseConta>
    </ans:demonstrativosRetorno>
  </ans:operadoraParaPrestador>
</ans:mensagemTISS>`;
}

const pastasCriadas: string[] = [];

function criarArquivoNoNamespaceRpa(nomeArquivo: string, conteudo: string): string {
  const dir = path.join(os.tmpdir(), `rpa_estab_10_conv_20_${randomUUID()}`);
  fs.mkdirSync(dir, { recursive: true });
  pastasCriadas.push(dir);
  const fullPath = path.join(dir, nomeArquivo);
  fs.writeFileSync(fullPath, conteudo, "utf8");
  return fullPath;
}

afterEach(() => {
  vi.clearAllMocks();
  mockState.arquivoCriado = null;
  mockState.updatesArquivo = [];
  mockState.convenio = {
    id: 20,
    estabelecimentoId: 10,
    registroAns: "005711",
    ativo: "sim",
  };
  mockState.vinculos = [
    {
      estabelecimentoId: 10,
      convenioId: 20,
      codigoPrestador: "998877",
      ativo: "sim",
    },
  ];
  while (pastasCriadas.length > 0) {
    const dir = pastasCriadas.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("processarArquivoRpa (modo XML TISS)", () => {
  it("importa XML demonstrativo TISS tolerando zeros à esquerda e sincroniza demonstrativo", async () => {
    const fileName = "demo_bradesco.xml";
    const filePath = criarArquivoNoNamespaceRpa(
      fileName,
      criarXmlDemonstrativoTiss("005711", "00998877")
    );

    storagePutMock.mockImplementationOnce(async (key: string) => ({
      key,
      url: `https://storage.local/${key}`,
    }));
    createArquivoMock.mockImplementationOnce(async (dados: Record<string, unknown>) => {
      mockState.arquivoCriado = {
        id: 901,
        nome: dados.nome,
        tipoArquivo: dados.tipoArquivo,
        direcao: dados.direcao,
        convenioId: dados.convenioId,
        estabelecimentoId: dados.estabelecimentoId,
        userId: dados.userId,
        s3Key: dados.s3Key,
        s3Url: dados.s3Url,
        totalItens: 0,
      };
      return mockState.arquivoCriado;
    });
    insertRecebimentoTissMock.mockImplementationOnce(async (items: unknown[]) => items.length);
    syncDemonstrativoByArquivoMock.mockResolvedValueOnce({ success: true, total: 1 });

    const res = await processarArquivoRpa(
      filePath,
      fileName,
      {
        estabelecimentoId: 10,
        convenioId: 20,
        registroAns: "005711",
        codigoPrestadorOperadora: "998877",
      },
      "10/2026"
    );

    expect(res).toEqual({ success: true, arquivoId: 901, registros: 1 });
    expect(storagePutMock).toHaveBeenCalledWith(
      expect.stringContaining("demo_bradesco.xml"),
      expect.any(Buffer),
      "application/xml"
    );
    expect(insertRecebimentoTissMock).toHaveBeenCalledTimes(1);
    expect(syncDemonstrativoByArquivoMock).toHaveBeenCalledWith(901, "xml", {
      database: expect.objectContaining({ transaction: expect.any(Function), insert: expect.any(Function) }),
      contexto: undefined,
    });
    expect(mockState.updatesArquivo.at(-1)).toMatchObject({ status: "processado" });
  });

  it("recusa XML com registro ANS conflitante no preflight antes de enviar ao storage", async () => {
    const fileName = "ans_errado.xml";
    const filePath = criarArquivoNoNamespaceRpa(
      fileName,
      criarXmlDemonstrativoTiss("346659", "00998877")
    );

    const res = await processarArquivoRpa(
      filePath,
      fileName,
      {
        estabelecimentoId: 10,
        convenioId: 20,
        registroAns: "005711",
        codigoPrestadorOperadora: "998877",
      },
      "10/2026"
    );

    expect(res.success).toBe(false);
    expect(res.error).toBe("Registro ANS conflitante no escopo da importação RPA");
    expect(storagePutMock).not.toHaveBeenCalled();
    expect(createArquivoMock).not.toHaveBeenCalled();
    expect(insertRecebimentoTissMock).not.toHaveBeenCalled();
  });
});
