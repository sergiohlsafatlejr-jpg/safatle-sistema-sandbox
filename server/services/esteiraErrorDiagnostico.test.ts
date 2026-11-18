import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("../_core/logger", () => ({ logger: { error: mocks.error } }));
import { extrairDiagnosticoErroSeguro, logErroValidacaoAmbulatorialSeguro } from "./esteiraErrorDiagnostico";
import { logger } from "../_core/logger";

beforeEach(() => mocks.error.mockReset());

describe("PR200 — diagnóstico com categorias fixas", () => {
  it("classifica schema sem copiar SQL, nome de tabela, campo, code arbitrário ou nome do erro", () => {
    const err = Object.assign(new Error("Unknown column 'PRIVADO' SELECT_PRIVADO paciente=SINTETICO"), {
      name: "NOME_PRIVADO", code: "ER_BAD_FIELD_ERROR", errno: 1054, sqlState: "SEGREDO", sql: "SELECT_PRIVADO", host: "HOST_PRIVADO",
    });
    expect(extrairDiagnosticoErroSeguro(err)).toEqual({ erroClassificado: "schema_indisponivel" });
    logErroValidacaoAmbulatorialSeguro("carregar_contexto_tabela_precos", err, { hospitalEstabId: 3, convenioId: 55 });
    expect(mocks.error).toHaveBeenCalledOnce();
    expect(mocks.error).toHaveBeenCalledWith({ tipo: "erro_validacao_ambulatorial", etapa: "carregar_contexto_tabela_precos",
      hospitalEstabId: 3, convenioId: 55, erroClassificado: "schema_indisponivel" });
  });
  it("erro livre e contexto extra nunca entram no logger", () => {
    const err = { code: "SEGREDO", errno: -100, sqlState: "SEGREDO", name: "PACIENTE", message: "Unknown column 'PACIENTE' in 'SELECT_PRIVADO'" };
    logErroValidacaoAmbulatorialSeguro("SEGREDO" as any, err,
      { hospitalEstabId: NaN, convenioId: 1.5, sql: "SELECT_PRIVADO", paciente: "SINTETICO" } as any);
    expect(mocks.error).toHaveBeenCalledOnce();
    expect(mocks.error).toHaveBeenCalledWith({ tipo: "erro_validacao_ambulatorial", etapa: "etapa_desconhecida", erroClassificado: "erro_interno" });
  });
  it.each(["comparacao_incompleta", "data_execucao_ausente", "convenio_invalido"])("aceita apenas mensagem interna exata %s", mensagem => {
    expect(extrairDiagnosticoErroSeguro({ cause: new Error(mensagem) })).toEqual({ erroClassificado: mensagem });
    expect(extrairDiagnosticoErroSeguro(new Error(`${mensagem} PACIENTE`))).toEqual({ erroClassificado: "erro_interno" });
  });
  it("protótipo, ciclo e getters hostis não expõem erro nem geram categoria livre", () => {
    const ciclo: any = { code: "SEGREDO", message: "constructor" };
    ciclo.cause = ciclo;
    expect(extrairDiagnosticoErroSeguro(ciclo)).toEqual({ erroClassificado: "erro_interno" });
    expect(extrairDiagnosticoErroSeguro({ get code() { throw new Error("SEGREDO"); } })).toEqual({ erroClassificado: "erro_interno" });
    expect(extrairDiagnosticoErroSeguro(new SyntaxError("JSON_PRIVADO"))).toEqual({ erroClassificado: "json_invalido" });
  });
  it("falha do logger não substitui a falha fechada original", () => {
    const anterior = logger.error;
    let chamadas = 0;
    logger.error = () => { chamadas++; throw new Error("LOGGER_PRIVADO"); };
    let lancado: unknown;
    let retorno: unknown = "nao_executado";
    try { retorno = logErroValidacaoAmbulatorialSeguro("comparador_padroes", new Error("comparacao_incompleta")); }
    catch (err) { lancado = err; }
    finally { logger.error = anterior; }
    expect(lancado).toBeUndefined();
    expect(retorno).toBeUndefined();
    expect(chamadas).toBe(1);
  });
});
