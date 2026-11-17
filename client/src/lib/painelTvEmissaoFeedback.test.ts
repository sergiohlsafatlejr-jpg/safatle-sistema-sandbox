import { describe, expect, it } from "vitest";
import { MENSAGENS_EMISSAO_TV, MENSAGEM_EMISSAO_TV_GENERICA, codigoMensagemEmissaoTv, feedbackErroEmissaoTv } from "@shared/painelTvEmissaoFeedback";

describe("feedback emissão TV: whitelist sem dados internos", () => {
  it.each(Object.entries(MENSAGENS_EMISSAO_TV))("mensagem %s é aceita apenas no envelope FORBIDDEN", (code, message) => {
    expect(codigoMensagemEmissaoTv(message)).toBe(code);
    expect(feedbackErroEmissaoTv({ message, data: { code: "FORBIDDEN" } })).toBe(message);
    expect(feedbackErroEmissaoTv({ message, data: { code: "INTERNAL_SERVER_ERROR" } })).not.toBe(message);
  });
  it.each([null, undefined, "raw SQL", 123, new Error("internal-sensitive-marker"), { message: "internal-sensitive-marker", data: { code: "INTERNAL_SERVER_ERROR" } }, { message: "internal-sensitive-marker", data: { code: "PARSE_ERROR" } }])("desconhecido %s não exibe exceção", error => {
    const result = feedbackErroEmissaoTv(error);
    expect(result).toContain("TV_FALHA_NAO_IDENTIFICADA"); expect(result).not.toContain("internal-sensitive-marker"); expect(result).not.toContain("raw SQL");
  });
  it("resposta legada genérica não vira culpa de sessão ou configuração", () => {
    expect(feedbackErroEmissaoTv({ message: MENSAGEM_EMISSAO_TV_GENERICA, data: { code: "FORBIDDEN" } })).toContain("TV_FALHA_NAO_IDENTIFICADA");
  });
  it.each(["UNAUTHORIZED", "FORBIDDEN"])("rejeição de autenticação/middleware %s tem aviso limitado", code => {
    const result = feedbackErroEmissaoTv({ message: "internal-sensitive-marker", data: { code } });
    expect(result).toContain("TV_SESSAO_OU_ACESSO"); expect(result).not.toContain("internal-sensitive-marker");
  });
  it("parser de entrada mostra orientação fixa sem input original", () => {
    expect(feedbackErroEmissaoTv({ message: "internal-sensitive-marker", data: { code: "BAD_REQUEST" } })).toBe(MENSAGENS_EMISSAO_TV.TV_ENTRADA_INVALIDA);
  });
  it("mensagem com prefixo/sufixo ou código isolado não é whitelist", () => {
    for (const message of ["TV_CONFIGURACAO_INVALIDA", `${MENSAGENS_EMISSAO_TV.TV_CONFIGURACAO_INVALIDA} internal-sensitive-marker`, `internal-sensitive-marker ${MENSAGENS_EMISSAO_TV.TV_CONFIGURACAO_INVALIDA}`]) {
      expect(codigoMensagemEmissaoTv(message)).toBeNull(); expect(feedbackErroEmissaoTv({ message, data: { code: "FORBIDDEN" } })).not.toContain("internal-sensitive-marker");
    }
  });
});
