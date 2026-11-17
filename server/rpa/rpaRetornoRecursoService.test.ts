import { createHash } from "node:crypto";
import { parseRetornoRecursoTissXml } from "../retornosRecursosParser";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RoboBradesco } from "./robos/RoboBradesco";
import {
  executarBuscaRetornoRecursoRpa,
  identificarPortalRetornoPorConvenio,
  normalizarProtocolosConsulta,
  type DependenciasRetornoRecursoRpa,
} from "./rpaRetornoRecursoService";
import { processarArquivoRpa } from "./importador";
import { executarWorkerPythonRpa, limparDiretorioJobPythonRpa } from "./pythonBridge";

const forbiddenEffects = vi.hoisted(() => ({ ia: vi.fn(), storage: vi.fn() }));
vi.mock("../_core/llm", () => ({ invokeLLM: forbiddenEffects.ia }));
vi.mock("../retornosRecursosStorage", () => ({
  armazenamentoRetornosPronto: () => true,
  lerArquivoRetorno: forbiddenEffects.storage,
  salvarArquivoRetorno: forbiddenEffects.storage,
}));

vi.mock("./pythonBridge", async () => {
  const atual = await vi.importActual<typeof import("./pythonBridge")>("./pythonBridge");
  return {
    ...atual,
    executarWorkerPythonRpa: vi.fn(),
    limparDiretorioJobPythonRpa: vi.fn(atual.limparDiretorioJobPythonRpa),
  };
});

vi.mock("./importador", () => ({
  processarArquivoRpa: vi.fn(),
}));

describe("RoboBradesco", () => {
  it("aciona bradesco_demonstrativos.py, importa XMLs e remove downloadPath ao concluir", async () => {
    vi.mocked(executarWorkerPythonRpa).mockResolvedValueOnce({
      ok: true,
      status: "sucesso",
      mensagem: "ok",
      arquivos: ["123_demo.xml"],
      arquivosCaminhos: [],
      evidencias: [],
      evidenciasCaminhos: [],
      itens: [],
      metricas: {},
      outputDir: "",
    });
    vi.mocked(processarArquivoRpa).mockImplementationOnce(async (caminho) => {
      expect(fs.existsSync(caminho)).toBe(true);
      return { success: true, arquivoId: 42, registros: 3 };
    });

    let pastaCriada = "";
    const originalWrite = fs.writeFileSync;
    const exec = new RoboBradesco().executar({
      estabelecimentoId: 10,
      convenioId: 20,
      convenioNome: "Bradesco Saúde",
      registroAns: "005711",
      codigoPrestadorOperadora: "998877",
      url: "https://wwws.bradescosaude.com.br/PCBS-GerenciadorPortal/td/loginReferenciado.do",
      login: "12345678000199",
      senha: "segredo-super-confidencial",
      parametrosExtras: { cpf: "11122233344" },
    });

    vi.mocked(executarWorkerPythonRpa).mock.calls.forEach((call) => {
      pastaCriada = String(call[0]?.payload?.outputDir ?? "");
    });
    // Cria o XML esperado dentro do diretório gerado pelo RoboBase assim que o mock resolver
    await vi.waitFor(() => {
      const lastCall = vi.mocked(executarWorkerPythonRpa).mock.calls.at(-1);
      pastaCriada = String(lastCall?.[0]?.payload?.outputDir ?? "");
      expect(pastaCriada).toBeTruthy();
      const xmlAlvo = path.join(pastaCriada, "123_demo.xml");
      if (!fs.existsSync(xmlAlvo)) {
        originalWrite(xmlAlvo, "<xml/>");
      }
    });

    const resultado = await exec;
    expect(resultado.status).toBe("sucesso");
    expect(resultado.arquivosBaixados).toBe(1);
    expect(resultado.arquivosImportados).toBe(1);
    expect(resultado.registrosImportados).toBe(3);
    expect(vi.mocked(executarWorkerPythonRpa).mock.calls.at(-1)?.[0]?.scriptName).toBe(
      "bradesco_demonstrativos.py"
    );
    expect(vi.mocked(limparDiretorioJobPythonRpa)).toHaveBeenCalledWith(pastaCriada);
    expect(fs.existsSync(pastaCriada)).toBe(false);
  });

  it("limpa o diretório temporário quando o worker Python falha", async () => {
    vi.mocked(executarWorkerPythonRpa).mockResolvedValueOnce({
      ok: false,
      status: "login_falhou",
      mensagem: "Senha incorreta",
      arquivos: [],
      arquivosCaminhos: [],
      evidencias: [],
      evidenciasCaminhos: [],
      itens: [],
      metricas: {},
      outputDir: "",
    });

    await expect(
      new RoboBradesco().executar({
        estabelecimentoId: 10,
        convenioId: 20,
        convenioNome: "Bradesco Saúde",
        registroAns: "005711",
        codigoPrestadorOperadora: "998877",
        url: "https://wwws.bradescosaude.com.br/PCBS-GerenciadorPortal/td/loginReferenciado.do",
        login: "12345678000199",
        senha: "segredo",
        parametrosExtras: { cpf: "11122233344" },
      })
    ).rejects.toThrow("Falha na execução do worker RPA.");

    const ultimaPasta = String(
      vi.mocked(executarWorkerPythonRpa).mock.calls.at(-1)?.[0]?.payload?.outputDir ?? ""
    );
    expect(ultimaPasta).toBeTruthy();
    expect(fs.existsSync(ultimaPasta)).toBe(false);
  });

  it("importa com signal não abortado e transmite contexto ao importador cooperativo", async () => {
    const signal = new AbortController().signal;
    vi.mocked(executarWorkerPythonRpa).mockImplementationOnce(async (opcoes) => {
      fs.writeFileSync(path.join(String(opcoes.payload.outputDir), "qa.xml"), "<synthetic/>");
      return {
        ok: true, status: "sucesso", mensagem: "synthetic", arquivos: ["qa.xml"],
        arquivosCaminhos: [], evidencias: [], evidenciasCaminhos: [], itens: [], metricas: {}, outputDir: "",
      };
    });
    vi.mocked(processarArquivoRpa).mockResolvedValueOnce({ success: true, arquivoId: 1, registros: 1 });
    const chamadasAntes = vi.mocked(processarArquivoRpa).mock.calls.length;
    const resultado = await new RoboBradesco().executar({
      estabelecimentoId: 10, convenioId: 20, registroAns: "005711", codigoPrestadorOperadora: "111",
      url: "https://wwws.bradescosaude.com.br/", login: "synthetic-login", senha: "synthetic-password",
      parametrosExtras: { cpf: "123456" },
    }, { signal });
    expect(resultado.status).toBe("sucesso");
    expect(resultado.arquivosImportados).toBe(1);
    expect(vi.mocked(processarArquivoRpa).mock.calls.length).toBe(chamadasAntes + 1);
    expect(vi.mocked(processarArquivoRpa).mock.calls.at(-1)?.[4]).toEqual({ signal, deadlineAt: expect.any(Number) });
  });
});


function xmlSintetico(protocolo: string): Buffer {
  return Buffer.from(`<mensagemTISS><cabecalho><identificacaoTransacao><tipoTransacao>RESPOSTA_RECURSO_GLOSA</tipoTransacao><dataRegistroTransacao>2026-02-02</dataRegistroTransacao></identificacaoTransacao><Padrao>4.01.00</Padrao></cabecalho><operadoraParaPrestador><respostaRecursoGlosa><reciboGlosa><registroANS>346659</registroANS><codigoPrestador>111</codigoPrestador><numeroLote>QA-L</numeroLote><numeroProtocolo>${protocolo}</numeroProtocolo><numeroGuiaRecGlosaPrestador>QA-P</numeroGuiaRecGlosaPrestador><numeroGuiaRecGlosaOperadora>QA-O</numeroGuiaRecGlosaOperadora><nomeOperadora>Sintetica</nomeOperadora><objetoRecurso>2</objetoRecurso><dataRecurso>2026-02-01</dataRecurso><opcaoRecurso><recursoGuia><respostaGuiaItens><numeroGuiaPrestador>QA-GP</numeroGuiaPrestador><numeroGuiaOperadora>QA-GO</numeroGuiaOperadora><procRecurso><codigoTabela>22</codigoTabela><codigoProcedimento>QA-1</codigoProcedimento></procRecurso><codGlosa>QA</codGlosa><valorRecursado>0.00</valorRecursado><valorAcatadado>0.00</valorAcatadado><justificativaPrestador>Sintetica</justificativaPrestador><justificativaOperadora>Sintetica</justificativaOperadora></respostaGuiaItens></recursoGuia></opcaoRecurso></reciboGlosa></respostaRecursoGlosa></operadoraParaPrestador></mensagemTISS>`);
}
function manifestoSintetico(arquivoXml: string, protocoloPagamento: string, protocoloRecurso: string, bytes: Buffer) {
  return { arquivoXml, protocoloPagamento, protocoloRecurso, revisao: protocoloRecurso, sha256: createHash("sha256").update(bytes).digest("hex") };
}

function criarDbRetornoMock(opcoes: {
  convenio?: Record<string, unknown> | null;
  credencial?: Record<string, unknown> | null;
  protocolosDemo?: Array<{ protocolo: string | null }>;
  protocolosLote?: Array<{ protocolo: string | null }>;
}) {
  const updates: Array<Record<string, unknown>> = [];
  const selectQueue: unknown[] = [
    opcoes.convenio ? [opcoes.convenio] : [],
    ...(opcoes.credencial !== undefined
      ? [opcoes.credencial ? [opcoes.credencial] : []]
      : []),
    ...(opcoes.protocolosDemo !== undefined ? [opcoes.protocolosDemo] : []),
    ...(opcoes.protocolosLote !== undefined ? [opcoes.protocolosLote] : []),
  ];

  const makeBuilder = (): any => {
    let resolved: unknown;
    const consume = () => {
      if (resolved === undefined) {
        resolved = selectQueue.length > 0 ? selectQueue.shift() : [];
      }
      return resolved;
    };
    const chain: any = {
      from: () => chain,
      where: () => chain,
      orderBy: () => chain,
      limit: () => Promise.resolve(consume()),
      then: (onFulfilled: any, onRejected: any) =>
        Promise.resolve(consume()).then(onFulfilled, onRejected),
    };
    return chain;
  };

  return {
    updates,
    db: {
      select: () => makeBuilder(),
      update: () => ({
        set: (payload: Record<string, unknown>) => ({
          where: async () => {
            updates.push(payload);
            return [{ affectedRows: 1 }];
          },
        }),
      }),
    },
  };
}

describe("rpaRetornoRecursoService", () => {
  it("normaliza protocolos e identifica portal CASSI / BRADESCO", () => {
    expect(identificarPortalRetornoPorConvenio({ nome: "Bradesco Saúde S/A" })).toBe("BRADESCO");
    expect(identificarPortalRetornoPorConvenio({ nome: "CASSI", codigo: "CASSI" })).toBe("CASSI");
    expect(() => identificarPortalRetornoPorConvenio({ nome: "Unimed Goiânia" })).toThrow();

    expect(
      normalizarProtocolosConsulta([" 123 45 ", "999", "12345", "../bad", "888"])
    ).toEqual(["12345", "999", "888"]);
  });

  it("bloqueia credencial pertencente a outro hospital", async () => {
    const mock = criarDbRetornoMock({
      convenio: {
        id: 2,
        nome: "CASSI",
        codigo: "CASSI",
        registroAns: "346659",
        estabelecimentoId: null,
        ativo: "sim",
      },
      credencial: null,
    });
    const deps: DependenciasRetornoRecursoRpa = {
      getDb: async () => mock.db as any,
      executarWorkerPythonRpa: vi.fn(),
      criarDiretorioTemporarioPythonRpa: () => os.tmpdir(),
      limparDiretorioJobPythonRpa: vi.fn(),
      retornosPrever: vi.fn(),
      retornosImportar: vi.fn(),
      obterSenhaParaRobo: (s) => s,
    };

    await expect(
      executarBuscaRetornoRecursoRpa(
        { estabelecimentoId: 10, convenioId: 2, credencialId: 999 },
        7,
        deps
      )
    ).rejects.toThrow("Credencial do portal não encontrada ou não pertence ao hospital selecionado.");
    expect(deps.executarWorkerPythonRpa).not.toHaveBeenCalled();
  });

  it("exige CPF para Bradesco antes de acionar worker Python", async () => {
    const mock = criarDbRetornoMock({
      convenio: {
        id: 3,
        nome: "Bradesco Saúde",
        codigo: "BRADESCO",
        registroAns: "005711",
        estabelecimentoId: 10,
        ativo: "sim",
      },
      credencial: {
        id: 50,
        convenioId: 3,
        estabelecimentoId: 10,
        codigoPrestadorOperadora: "998877",
        registroAns: "005711",
        login: "12345678000199",
        senha: "enc",
        urlLogin: null,
        parametrosExtras: {},
      },
    });
    const deps: DependenciasRetornoRecursoRpa = {
      getDb: async () => mock.db as any,
      executarWorkerPythonRpa: vi.fn(),
      criarDiretorioTemporarioPythonRpa: () => os.tmpdir(),
      limparDiretorioJobPythonRpa: vi.fn(),
      retornosPrever: vi.fn(),
      retornosImportar: vi.fn(),
      obterSenhaParaRobo: () => "senha-plana",
    };

    await expect(
      executarBuscaRetornoRecursoRpa({ estabelecimentoId: 10, convenioId: 3 }, 7, deps)
    ).rejects.toThrow("CPF");
    expect(deps.executarWorkerPythonRpa).not.toHaveBeenCalled();
  });

  it("descobre protocolos CASSI do banco, baixa XMLs, importa em /retornos-recursos e limpa pasta", async () => {
    const pastaJob = fs.mkdtempSync(path.join(os.tmpdir(), "rpa_ret_test_"));
    const xmlNovo = path.join(pastaJob, "777__recurso_1.xml");
    const xmlDup = path.join(pastaJob, "888__recurso_2.xml");
    const bytesNovo = xmlSintetico("1");
    const bytesDup = xmlSintetico("2");
    fs.writeFileSync(xmlNovo, bytesNovo);
    fs.writeFileSync(xmlDup, bytesDup);

    const mock = criarDbRetornoMock({
      convenio: {
        id: 2,
        nome: "CASSI",
        codigo: "CASSI",
        registroAns: "346659",
        estabelecimentoId: null,
        ativo: "sim",
      },
      credencial: {
        id: 11,
        convenioId: 2,
        estabelecimentoId: 10,
        codigoPrestadorOperadora: "111",
        registroAns: "346659",
        login: "12345678000199",
        senha: "enc",
        urlLogin: "https://servicosonline.cassi.com.br/Autenticacao/Login?perfil=Prestador",
        parametrosExtras: null,
      },
      protocolosDemo: [{ protocolo: "777" }],
      protocolosLote: [{ protocolo: "888" }],
    });

    const retornosPrever = vi
      .fn()
      .mockResolvedValueOnce({
        documento: parseRetornoRecursoTissXml(bytesNovo),
        totalItens: 2,
        contagens: { sugerido: 2, ambiguo: 0, sem_vinculo: 0, divergente: 0 },
        tokenPrevia: "token-valido-min-20-chars-12345",
        jaImportado: false,
        armazenamentoPronto: true,
      })
      .mockResolvedValueOnce({
        documento: parseRetornoRecursoTissXml(bytesDup),
        totalItens: 1,
        contagens: { sugerido: 1, ambiguo: 0, sem_vinculo: 0, divergente: 0 },
        tokenPrevia: "token-dup-20-chars",
        jaImportado: true,
        importacaoId: 90,
        armazenamentoPronto: true,
      });

    const retornosImportar = vi.fn().mockResolvedValueOnce({
      importacaoId: 101,
      jaImportado: false,
      mensagem: "Resposta importada para revisão.",
    });

    const executarWorkerMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: "sucesso",
      mensagem: "2 XMLs",
      arquivos: ["777__recurso_1.xml", "888__recurso_2.xml"],
      arquivosCaminhos: [xmlNovo, xmlDup],
      evidencias: [],
      evidenciasCaminhos: [],
      itens: [manifestoSintetico("777__recurso_1.xml", "777", "1", bytesNovo), manifestoSintetico("888__recurso_2.xml", "888", "2", bytesDup)],
      metricas: { arquivosBaixados: 2 },
      outputDir: pastaJob,
    });

    const limparMock = vi.fn((dir?: string | null) => {
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });

    const res = await executarBuscaRetornoRecursoRpa(
      { estabelecimentoId: 10, convenioId: 2 },
      7,
      {
        getDb: async () => mock.db as any,
        executarWorkerPythonRpa: executarWorkerMock,
        criarDiretorioTemporarioPythonRpa: () => pastaJob,
        limparDiretorioJobPythonRpa: limparMock,
        retornosPrever: retornosPrever as any,
        retornosImportar: retornosImportar as any,
        obterSenhaParaRobo: () => "senha-plana",
      }
    );

    expect(executarWorkerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        scriptName: "cassi_recurso.py",
        payload: expect.objectContaining({
          parametros: expect.objectContaining({
            protocolos: expect.arrayContaining(["777", "888"]),
          }),
        }),
      })
    );
    expect(retornosImportar).toHaveBeenCalledTimes(1);
    expect(res.status).toBe("sucesso");
    expect(res.importados).toBe(1);
    expect(res.jaImportados).toBe(1);
    expect(res.arquivosBaixados).toBe(2);
    expect(res.resultadosArquivo).toEqual([]);
    expect(res.itensPortal).toEqual([]);
    expect(mock.updates[0]?.statusAcesso).toBe("sucesso");
    expect(limparMock).toHaveBeenCalledWith(pastaJob);
    expect(fs.existsSync(pastaJob)).toBe(false);
  });

  it("retorna status captcha sem materializar evidencia autenticada e limpa diretório temporário", async () => {
    const pastaJob = fs.mkdtempSync(path.join(os.tmpdir(), "rpa_ret_cap_"));
    const pngPath = path.join(pastaJob, "evidencia_captcha.png");
    fs.writeFileSync(pngPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const mock = criarDbRetornoMock({
      convenio: {
        id: 3,
        nome: "Bradesco Saúde",
        codigo: "BRADESCO",
        registroAns: "005711",
        estabelecimentoId: 10,
        ativo: "sim",
      },
      credencial: {
        id: 50,
        convenioId: 3,
        estabelecimentoId: 10,
        codigoPrestadorOperadora: "998877",
        registroAns: "005711",
        login: "12345678000199",
        senha: "enc",
        urlLogin: null,
        parametrosExtras: { cpf: "11122233344" },
      },
    });

    const limparMock = vi.fn((dir?: string | null) => {
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });

    const res = await executarBuscaRetornoRecursoRpa(
      { estabelecimentoId: 10, convenioId: 3, competencia: "10/2026" },
      7,
      {
        getDb: async () => mock.db as any,
        executarWorkerPythonRpa: vi.fn().mockResolvedValueOnce({
          ok: false,
          status: "captcha",
          mensagem: "Captcha exigido no portal Bradesco.",
          arquivos: [],
          arquivosCaminhos: [],
          evidencias: ["evidencia_captcha.png"],
          evidenciasCaminhos: [pngPath],
          itens: [],
          metricas: {},
          outputDir: pastaJob,
        }),
        criarDiretorioTemporarioPythonRpa: () => pastaJob,
        limparDiretorioJobPythonRpa: limparMock,
        retornosPrever: vi.fn(),
        retornosImportar: vi.fn(),
        obterSenhaParaRobo: () => "senha-plana",
      }
    );

    expect(res.status).toBe("captcha");
    expect(res.screenshotBase64).toBeUndefined();
    expect(mock.updates[0]?.statusAcesso).toBe("erro");
    expect(fs.existsSync(pastaJob)).toBe(false);
  });

  it("exige codigoPrestadorOperadora no Bradesco antes de acionar worker e sanitiza erros salvos", async () => {
    const pastaJob = fs.mkdtempSync(path.join(os.tmpdir(), "rpa_ret_sem_cod_"));
    const mock = criarDbRetornoMock({
      convenio: {
        id: 3,
        nome: "Bradesco Saúde",
        codigo: "BRADESCO",
        registroAns: "005711",
        estabelecimentoId: 10,
        ativo: "sim",
      },
      credencial: {
        id: 50,
        convenioId: 3,
        estabelecimentoId: 10,
        codigoPrestadorOperadora: null,
        registroAns: "005711",
        login: "12345678000199",
        senha: "enc",
        urlLogin: null,
        parametrosExtras: { cpf: "11122233344" },
      },
    });
    const executarWorkerMock = vi.fn();

    await expect(
      executarBuscaRetornoRecursoRpa(
        { estabelecimentoId: 10, convenioId: 3, competencia: "10/2026" },
        7,
        {
          getDb: async () => mock.db as any,
          executarWorkerPythonRpa: executarWorkerMock,
          criarDiretorioTemporarioPythonRpa: () => pastaJob,
          limparDiretorioJobPythonRpa: (dir) => {
            if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
          },
          retornosPrever: vi.fn(),
          retornosImportar: vi.fn(),
          obterSenhaParaRobo: () => "senha-plana",
        }
      )
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(executarWorkerMock).not.toHaveBeenCalled();
    if (fs.existsSync(pastaJob)) fs.rmSync(pastaJob, { recursive: true, force: true });
  });

  it("recusa XML CASSI fora da correlacao antes da prévia, propaga AbortSignal/deadline e sanitiza erro", async () => {
    const pastaJob = fs.mkdtempSync(path.join(os.tmpdir(), "rpa_ret_cassi_corr_"));
    const xmlIntruso = path.join(pastaJob, "999999__recurso_1.xml");
    const bytesIntruso = xmlSintetico("1");
    fs.writeFileSync(xmlIntruso, bytesIntruso);

    const mock = criarDbRetornoMock({
      convenio: {
        id: 2,
        nome: "CASSI",
        codigo: "CASSI",
        registroAns: "346659",
        estabelecimentoId: 10,
        ativo: "sim",
      },
      credencial: {
        id: 40,
        convenioId: 2,
        estabelecimentoId: 10,
        codigoPrestadorOperadora: "111",
        registroAns: "346659",
        login: "12345678000199",
        senha: "enc",
        urlLogin: null,
        parametrosExtras: {},
      },
    });

    const controller = new AbortController();
    const deadlineAt = Date.now() + 60_000;
    const executarWorkerMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: "sucesso",
      mensagem: "OK",
      arquivos: ["999999__recurso_1.xml"],
      arquivosCaminhos: [xmlIntruso],
      evidencias: [],
      evidenciasCaminhos: [],
      itens: [manifestoSintetico("999999__recurso_1.xml", "999999", "1", bytesIntruso)],
      metricas: {},
      outputDir: pastaJob,
    });
    const retornosPrever = vi.fn();
    const retornosImportar = vi.fn();
    forbiddenEffects.ia.mockClear();
    forbiddenEffects.storage.mockClear();

    const res = await executarBuscaRetornoRecursoRpa(
      { estabelecimentoId: 10, convenioId: 2, protocolos: ["777"], limite: 20 },
      7,
      {
        getDb: async () => mock.db as any,
        executarWorkerPythonRpa: executarWorkerMock,
        criarDiretorioTemporarioPythonRpa: () => pastaJob,
        limparDiretorioJobPythonRpa: (dir) => {
          if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
        },
        retornosPrever: retornosPrever as any,
        retornosImportar: retornosImportar as any,
        obterSenhaParaRobo: () => "senha-super-secreta",
      },
      controller.signal,
      deadlineAt
    );

    expect(executarWorkerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        signal: controller.signal,
        payload: expect.objectContaining({
          correlationId: expect.any(String),
        }),
      })
    );
    const workerOptions = (executarWorkerMock.mock.calls as unknown as Array<[{
      timeoutMs: number; payload: { parametros: unknown };
    }]>)[0][0];
    expect(workerOptions.timeoutMs).toBeGreaterThan(0);
    expect(workerOptions.timeoutMs).toBeLessThanOrEqual(60_000);
    expect(workerOptions.payload.parametros).toEqual({ protocolos: ["777"], limite: 20 });
    expect(retornosPrever).not.toHaveBeenCalled();
    expect(retornosImportar).not.toHaveBeenCalled();
    expect(forbiddenEffects.ia).not.toHaveBeenCalled();
    expect(forbiddenEffects.storage).not.toHaveBeenCalled();
    expect(res.errosImportacao).toBe(1);
    expect(res.arquivosBaixados).toBe(1);
    expect(res.importados).toBe(0);
    expect(res.jaImportados).toBe(0);
    expect(res.resultadosArquivo).toEqual([]);
    expect(res.itensPortal).toEqual([]);
    expect(res.status).toBe("erro");
    expect(fs.existsSync(pastaJob)).toBe(false);

    const pastaErr = fs.mkdtempSync(path.join(os.tmpdir(), "rpa_ret_san_err_"));
    const executarErroMock = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: "erro",
      mensagem:
        "Erro C:\\Users\\app\\worker.py https://servicosonline.cassi.com.br/x?tok=secret senha-super-secreta",
      arquivos: [],
      arquivosCaminhos: [],
      evidencias: [],
      evidenciasCaminhos: [],
      itens: [],
      metricas: {},
      outputDir: pastaErr,
    });
    const mockErr = criarDbRetornoMock({
      convenio: {
        id: 2,
        nome: "CASSI",
        codigo: "CASSI",
        registroAns: "346659",
        estabelecimentoId: 10,
        ativo: "sim",
      },
      credencial: {
        id: 40,
        convenioId: 2,
        estabelecimentoId: 10,
        codigoPrestadorOperadora: "111",
        registroAns: "346659",
        login: "12345678000199",
        senha: "enc",
        urlLogin: null,
        parametrosExtras: {},
      },
    });
    const resErr = await executarBuscaRetornoRecursoRpa(
      { estabelecimentoId: 10, convenioId: 2, protocolos: ["777"] },
      7,
      {
        getDb: async () => mockErr.db as any,
        executarWorkerPythonRpa: executarErroMock,
        criarDiretorioTemporarioPythonRpa: () => pastaErr,
        limparDiretorioJobPythonRpa: (dir) => {
          if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
        },
        retornosPrever: vi.fn(),
        retornosImportar: vi.fn(),
        obterSenhaParaRobo: () => "senha-super-secreta",
      }
    );
    expect(resErr.mensagem).not.toContain("tok=secret");
    expect(resErr.mensagem).not.toContain("senha-super-secreta");
    expect(mockErr.updates.at(-1)?.mensagemErro).not.toContain("tok=secret");
    expect(mockErr.updates.at(-1)?.mensagemErro).not.toContain("senha-super-secreta");
    expect(resErr.mensagem).not.toContain("C:\\Users");
    expect(resErr.mensagem).not.toContain("https://");
    expect(fs.existsSync(pastaErr)).toBe(false);
  });
});
