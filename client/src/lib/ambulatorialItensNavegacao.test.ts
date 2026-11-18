import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { montarLinkItensAmbulatoriais, type GuiaAmbulatorialParaItens } from "./ambulatorialItensNavegacao";

const linha: GuiaAmbulatorialParaItens = {
  numeroGuia: "000123-FICTICIA",
  hospitalEstabelecimentoId: 41,
  numeroLote: "LOTE-FICTICIO-01",
  arquivoXmlFinalId: 401,
  arquivoXmlFaturamentoId: 301,
  contaConvenioResumoId: 501,
  id: 601,
};
const url = (g: GuiaAmbulatorialParaItens) => new URL(montarLinkItensAmbulatoriais(g)!, "https://offline.example.invalid");

describe("Itens da Ambulatorial — navegação pela identidade da linha", () => {
  it("usa a rota já registrada no App, e não a rota inexistente com guia no path", () => {
    const destino = url(linha);
    const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
    expect(destino.pathname).toBe("/conta-convenio-detalhes");
    expect(app).toContain('<Route path={"/conta-convenio-detalhes"} component={ContaConvenioDetalhes}');
    expect(destino.pathname).not.toContain(linha.numeroGuia);
  });

  it("envia os nomes de parâmetros lidos pela página real, mantendo o hospital e o XML selecionados", () => {
    const destino = url(linha);
    expect(Object.fromEntries(destino.searchParams)).toEqual({
      numeroConta: "000123-FICTICIA", estabelecimentoId: "41", sourceHospitalId: "41", origem: "XML",
      numeroLote: "LOTE-FICTICIO-01", arquivoId: "401",
    });
    const pagina = readFileSync(new URL("../pages/ContaConvenioDetalhes.tsx", import.meta.url), "utf8");
    for (const parametro of destino.searchParams.keys()) expect(pagina).toContain(`params.get("${parametro}")`);
  });

  it("distingue a mesma guia em dois hospitais e arquivos sem usar o filtro global", () => {
    const primeira = url(linha);
    const segunda = url({ ...linha, hospitalEstabelecimentoId: 42, arquivoXmlFinalId: 402, id: 602 });
    expect(primeira.searchParams.get("numeroConta")).toBe(segunda.searchParams.get("numeroConta"));
    expect(primeira.searchParams.get("estabelecimentoId")).toBe("41");
    expect(segunda.searchParams.get("estabelecimentoId")).toBe("42");
    expect(primeira.searchParams.get("arquivoId")).toBe("401");
    expect(segunda.searchParams.get("arquivoId")).toBe("402");
    expect(primeira.href).not.toBe(segunda.href);
  });

  it("preserva zeros iniciais e caracteres especiais sem permitir parâmetros injetados", () => {
    const numeroGuia = "00000 / ? &origem=BANCO_CLIENTE#ç+%";
    const destino = url({ ...linha, numeroGuia, numeroLote: "00/Lote &?+%" });
    expect(destino.searchParams.get("numeroConta")).toBe(numeroGuia);
    expect(destino.searchParams.get("numeroLote")).toBe("00/Lote &?+%");
    expect(destino.searchParams.getAll("origem")).toEqual(["XML"]);
    expect(destino.hash).toBe("");
  });

  it("preserva competência quando disponível na própria linha", () => {
    expect(url({ ...linha, competencia: "2026-11" }).searchParams.get("competencia")).toBe("2026-11");
    expect(url(linha).searchParams.has("competencia")).toBe(false);
  });

  it.each([undefined, null, ""])("usa o arquivo de faturamento somente quando o final está ausente (%s)", arquivoXmlFinalId => {
    expect(url({ ...linha, arquivoXmlFinalId }).searchParams.get("arquivoId")).toBe("301");
  });

  it("prioriza o arquivo final sobre a versão anterior de faturamento", () => {
    expect(url(linha).searchParams.get("arquivoId")).toBe("401");
  });

  it("mantém compatibilidade com linhas legadas sem metadados opcionais, sempre com hospital e guia explícitos", () => {
    expect(Object.fromEntries(url({ numeroGuia: "GUIA-LEGADA-FICTICIA", hospitalEstabelecimentoId: 43 }).searchParams))
      .toEqual({ numeroConta: "GUIA-LEGADA-FICTICIA", estabelecimentoId: "43", sourceHospitalId: "43", origem: "XML" });
  });

  it.each([undefined, null, "", "   ", 0])("não monta navegação sem guia textual válida (%s)", numeroGuia => {
    expect(montarLinkItensAmbulatoriais({ ...linha, numeroGuia } as GuiaAmbulatorialParaItens)).toBeNull();
  });

  it.each([undefined, null, "", 0, -1, 4.2, NaN, Infinity, "41abc", "1e2", "0x29", " 41 ", true, 9007199254740992])
    ("não recorre ao contexto global quando o hospital é inválido (%s)", hospitalEstabelecimentoId => {
      expect(montarLinkItensAmbulatoriais({ ...linha, hospitalEstabelecimentoId } as GuiaAmbulatorialParaItens)).toBeNull();
    });

  it("aceita identificadores inteiros decimais vindos do driver sem alterar a guia", () => {
    const destino = url({ ...linha, hospitalEstabelecimentoId: "0041", arquivoXmlFinalId: "401" });
    expect(destino.searchParams.get("estabelecimentoId")).toBe("41");
    expect(destino.searchParams.get("numeroConta")).toBe("000123-FICTICIA");
  });

  it.each([0, "inválido", null])
    ("não injeta IDs operacionais que ocultariam o aviso contratual (%s)", identificador => {
      const destino = url({ ...linha, id: identificador, contaConvenioResumoId: identificador });
      expect(destino.searchParams.has("fabricaContaId")).toBe(false);
      expect(destino.searchParams.has("resumoId")).toBe(false);
      expect(destino.searchParams.get("arquivoId")).toBe("401");
    });

  it("não remove silenciosamente um identificador XML presente inválido", () => {
    expect(montarLinkItensAmbulatoriais({ ...linha, arquivoXmlFinalId: "inválido" })).toBeNull();
  });

  it("não troca um arquivo final inválido pelo arquivo antigo para habilitar a navegação", () => {
    expect(montarLinkItensAmbulatoriais({ ...linha, arquivoXmlFinalId: 0 })).toBeNull();
  });

  it("não altera o objeto original da linha nem seus estados operacionais", () => {
    const guia = Object.freeze({ ...linha, statusAuditoriaRegras: "pendente", setorAtual: "faturamento", statusSetor: "fila" });
    const antes = JSON.stringify(guia);
    expect(montarLinkItensAmbulatoriais(guia)).not.toBeNull();
    expect(JSON.stringify(guia)).toBe(antes);
  });
});
