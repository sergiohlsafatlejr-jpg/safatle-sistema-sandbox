import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ERRO_COMMIT_INCERTO_ENVIAR_LOTES,
  lerParametrosIniciaisLotesUrl,
  montarUrlLotesPosEnvio,
  resumirMensagemIgnoradosEnvioLotes,
} from "./enviarDemonstrativoParaLotesUi";

describe("enviarDemonstrativoParaLotesUi", () => {
  it("lê parâmetros válidos de URL e descarta entradas inválidas (fail-closed)", () => {
    expect(lerParametrosIniciaisLotesUrl("?convenioId=42&dataPagamento=2026-10-30")).toEqual({
      convenioId: 42,
      dataPagamento: "2026-10-30",
    });
    expect(lerParametrosIniciaisLotesUrl("convenioId=0&dataPagamento=30/10/2026")).toEqual({
      convenioId: null,
      dataPagamento: "",
    });
    expect(lerParametrosIniciaisLotesUrl("?convenioId=12abc&dataPagamento=2026-10-30' OR 1=1")).toEqual({
      convenioId: null,
      dataPagamento: "",
    });
  });

  it("monta URL para Etapa 3 pré-filtrada somente quando convênio/data são únicos", () => {
    expect(
      montarUrlLotesPosEnvio({
        convenioIds: [8],
        datasPagamento: ["2026-10-30"],
      }),
    ).toBe("/envio-recursos-lote?convenioId=8&dataPagamento=2026-10-30");

    expect(
      montarUrlLotesPosEnvio({
        convenioIds: [8, 9],
        datasPagamento: ["2026-10-30", "2026-11-10"],
      }),
    ).toBe("/envio-recursos-lote");

    expect(
      montarUrlLotesPosEnvio({
        convenioIds: [],
        datasPagamento: [],
        convenioFiltroId: 8,
        datasFiltro: ["2026-10-30"],
      }),
    ).toBe("/envio-recursos-lote?convenioId=8&dataPagamento=2026-10-30");
  });

  it("formata resumo de itens ignorados apenas quando há contagens positivas (incluindo semDecisaoRecursar)", () => {
    expect(
      resumirMensagemIgnoradosEnvioLotes({
        foraDoRecorte: 0,
        aceitos: 0,
        semDecisaoRecursar: 0,
        semJustificativa: 0,
        jaEmLoteOuEnviado: 0,
        pagosOuConflito: 0,
      }),
    ).toBeNull();

    expect(
      resumirMensagemIgnoradosEnvioLotes({
        foraDoRecorte: 0,
        aceitos: 11,
        semDecisaoRecursar: 3,
        semJustificativa: 2,
        jaEmLoteOuEnviado: 1,
        pagosOuConflito: 0,
      }),
    ).toBe('3 sem decisão "A recursar" · 2 sem justificativa · 11 aceito(s) · 1 já em lote/enviado(s)');
  });

  it("P1·3 + P2·6: garante geração monotônica/usuário/refresh/A-B-A no modal e mensagem explícita de COMMIT incerto", () => {
    expect(ERRO_COMMIT_INCERTO_ENVIAR_LOTES).toMatch(/resultado pode ser incerto/i);
    expect(ERRO_COMMIT_INCERTO_ENVIAR_LOTES).toMatch(/releitura independente/i);
    expect(ERRO_COMMIT_INCERTO_ENVIAR_LOTES).toMatch(/Não houve repetição automática/i);

    const pageSource = readFileSync(
      resolve(import.meta.dirname, "../pages/RecursoGlosaDemonstrativo.tsx"),
      "utf8",
    );
    expect(pageSource).not.toMatch(/salvarJustificativaMutation\.mutate\(\{[^}]*guia:/s);
    expect(pageSource).not.toMatch(/aceitarEmLoteMutation\.mutate\(\{[^}]*guia:/s);
    expect(pageSource).not.toMatch(/colocarEmAceiteAutomaticoMutation\.mutate\(\{[^}]*guia:/s);
    expect(pageSource).not.toMatch(/marcarGlosaAceitaMutation\.mutate\(\{[^}]*guia:/s);

    // Geração monotônica vinculada a usuário, escopo, revisões e estados de fetching/erro/placeholder
    expect(pageSource).toContain("assinaturaEnviarLotes = useRevisaoDemonstrativo");
    expect(pageSource).toContain("cicloEnviarLotes");
    expect(pageSource).toContain("tokenEnviarLotesVigente");
    expect(pageSource).toContain("enviarLotesEmCurso");
    expect(pageSource).toContain("enviarLotesModalValido");
    expect(pageSource).toContain("enviarLotesConfirmacao.userId !== user.id");
    expect(pageSource).toContain("ERRO_COMMIT_INCERTO_ENVIAR_LOTES");
    // O modal não depende mais apenas de scopeKey; usa tokenEnviarLotes + enviarLotesModalValido
    expect(pageSource).not.toContain("enviarLotesConfirmacao.token === scopeKey");
    expect(pageSource).not.toContain("enviarLotesConfirmacao.token !== scopeKey");
  });
});
