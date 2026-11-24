import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";

// O runner usa JSX clássico; não altera a configuração de produto.
(globalThis as any).React = React;

const fixture = vi.hoisted(() => ({
  status: "success" as "pending" | "error" | "success",
  fetching: false,
  placeholder: false,
  hospital: "20",
  convenio: "40",
  competencia: "2026-11",
  todosIndex: 0,
  todasIndex: 0,
  permitido: true,
  data: undefined as any,
  calls: [] as { name: string; input: any; options: any }[],
  retry: vi.fn(),
}));

vi.mock("react", async (original) => {
  const real = await original<typeof import("react")>();
  return { ...real, useState: (initial: any) => {
    let value = typeof initial === "function" ? initial() : initial;
    if (value === "todos") {
      fixture.todosIndex++;
      if (fixture.todosIndex === 1) value = fixture.hospital;
      if (fixture.todosIndex === 2) value = fixture.convenio;
    }
    if (value === "todas" && ++fixture.todasIndex === 2) value = fixture.competencia;
    return real.useState(value);
  } };
});
vi.mock("wouter", () => ({ useLocation: () => ["/fabrica", vi.fn()], useSearch: () => "setor=limpeza_prontuario" }));
vi.mock("../_core/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 1, role: "user" } }) }));
vi.mock("../components/DashboardLayout", () => ({ default: ({ children }: any) => children }));
vi.mock("../components/faturamento/FabricaPainelTvModal", () => ({ default: () => null }));
vi.mock("../components/faturamento/FabricaReuniaoMatinalPanel", () => ({ default: () => null }));
vi.mock("../components/faturamento/PainelLotesSadtLimpeza", () => ({ default: () => null }));
vi.mock("./trpc", () => ({ trpc: { fabricaFaturamento: new Proxy({}, { get: (_, name: string) => ({
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQuery: (input: any, options: any) => {
    fixture.calls.push({ name, input, options });
    const base = { status: "success", isFetching: false, isPlaceholderData: false, refetch: vi.fn() };
    if (name === "dadosAuxiliares") return { ...base, data: {
      hospitais: [{ id: 20, nome: "Hospital sintético A" }, { id: 21, nome: "Hospital sintético B" }],
      convenios: [], colaboradores: [],
      meuPerfil: { isGestorFabrica: fixture.permitido, verRelatoriosGerenciais: false, setoresPermitidos: [] },
    } };
    if (name === "resumoSetores" && !Object.hasOwn(input, "dataInicio")) return {
      status: fixture.status,
      isFetching: fixture.fetching,
      isPlaceholderData: fixture.placeholder,
      isError: fixture.status === "error",
      // Conteúdo intencionalmente sensível e sintético: jamais renderizar o erro bruto.
      error: new Error("SELECT segredo_sintetico FROM paciente_sintetico WHERE token=NAO_EXIBIR"),
      refetch: fixture.retry,
      data: fixture.data,
    };
    if (name === "listarContas") return { ...base, data: { contas: [], total: 0 } };
    return { ...base, data: undefined };
  },
}) }) } }));

import Pagina from "../pages/FabricaFaturamento";

const setores = ["recepcao", "faturamento", "auditoria_interna", "auditoria_externa", "limpeza_prontuario", "enviado_convenio"];
function resumo(total = 0) {
  return {
    totalGeralContas: total,
    totalGeralValor: total ? 98765.43 : 0,
    porSetor: Object.fromEntries(setores.map((setor) => [setor, {
      totalContas: total,
      valorTotal: total ? 98765.43 : 0,
      emFila: total ? 11 : 0,
      emAndamento: total ? 13 : 0,
      devolvidasErro: total ? 2 : 0,
      mediaHorasNoSetor: 0,
    }])),
  };
}
function render() {
  fixture.todosIndex = 0;
  fixture.todasIndex = 0;
  return renderToStaticMarkup(createElement(Pagina));
}
function cards(html: string) {
  const start = html.indexOf('aria-label="Resumo hospitalar:');
  const end = html.indexOf('data-slot="card-header"', start);
  return start < 0 ? "" : html.slice(start, end < 0 ? undefined : end);
}
function nav(html: string) {
  return html.match(/Esteira de Setores \([^)]*\)/)?.[0];
}
function consultaResumo() {
  return fixture.calls.find(c => c.name === "resumoSetores" && !Object.hasOwn(c.input, "dataInicio"))!;
}

beforeEach(() => {
  Object.assign(fixture, { status: "success", fetching: false, placeholder: false, permitido: true, data: resumo(), hospital: "20", convenio: "40", competencia: "2026-11" });
  fixture.calls.length = 0;
  fixture.retry.mockReset();
});

describe("PR A — cards hospitalares: render SSR real, sem backend ou dados reais", () => {
  it("loading inicial não cria contagem, valor, fila ou em curso igual a zero", () => {
    fixture.status = "pending";
    fixture.fetching = true;
    fixture.data = undefined;
    const html = render();
    expect(cards(html).match(/Carregando\.\.\./g)).toHaveLength(6);
    expect(cards(html)).toContain('aria-busy="true"');
    expect(cards(html)).not.toMatch(/Fila:|Em curso:|R\$|>0</);
    expect(nav(html)).toBe("Esteira de Setores (Carregando...)");
    expect(html).toContain("Carregando o resumo hospitalar do recorte atual");
    expect(html).not.toContain('role="alert"');
  });

  it("sucesso com zero real preserva exatamente os totais, valores e filas zerados", () => {
    const html = render();
    expect(nav(html)).toBe("Esteira de Setores (0)");
    expect(cards(html).match(/>0<\/span>/g)).toHaveLength(6);
    expect(cards(html).match(/Fila: 0/g)).toHaveLength(6);
    expect(cards(html).match(/Em curso: 0/g)).toHaveLength(6);
    expect(cards(html).match(/0,00/g)).toHaveLength(6);
    expect(cards(html)).not.toMatch(/Carregando|Indisponível/);
  });

  it("sucesso preserva contagens, moeda, fila, em andamento e devoluções", () => {
    fixture.data = resumo(23);
    const html = render();
    expect(nav(html)).toBe("Esteira de Setores (23)");
    expect(cards(html).match(/>23<\/span>/g)).toHaveLength(6);
    expect(cards(html).match(/98\.765,43/g)).toHaveLength(6);
    expect(cards(html).match(/Fila: 11/g)).toHaveLength(6);
    expect(cards(html).match(/Em curso: 13/g)).toHaveLength(6);
    expect(cards(html).match(/2 devolvida\(s\) c\/ erro/g)).toHaveLength(6);
    expect(html).toContain("5. Limpeza de Prontuários");
  });

  it.each(["pending", "fetching", "placeholder"])("%s oculta cache antigo em cards e total", (state) => {
    fixture.data = resumo(876543);
    fixture.status = state === "pending" ? "pending" : "success";
    fixture.fetching = state === "fetching";
    fixture.placeholder = state === "placeholder";
    const html = render();
    expect(nav(html)).toBe("Esteira de Setores (Carregando...)");
    expect(cards(html)).not.toMatch(/876543|98\.765,43|Fila:|Em curso:|>0</);
  });

  it("erro com cache mostra alerta sanitizado, indisponibilidade e botão de retry", () => {
    fixture.status = "error";
    fixture.data = resumo(876543);
    const html = render();
    expect(nav(html)).toBe("Esteira de Setores (Indisponível)");
    expect(cards(html).match(/Indisponível/g)).toHaveLength(6);
    expect(html).toContain('role="alert"');
    expect(html).toContain("isso não significa zero contas");
    expect(html).toMatch(/<button[^>]*>[^]*?Tentar novamente<\/button>/);
    expect(html).not.toMatch(/SELECT|segredo_sintetico|paciente_sintetico|NAO_EXIBIR|876543|98\.765,43/);
  });

  it("erro durante retry não expõe cache e desabilita retry repetido", () => {
    fixture.status = "error";
    fixture.fetching = true;
    fixture.data = resumo(876543);
    const html = render();
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>[^]*?Tentando novamente\.\.\.<\/button>/);
    expect(cards(html)).not.toContain("876543");
    expect(nav(html)).toBe("Esteira de Setores (Indisponível)");
  });

  it("sucesso sem resposta não vira zero e permite nova tentativa", () => {
    fixture.data = undefined;
    const html = render();
    expect(nav(html)).toBe("Esteira de Setores (Indisponível)");
    expect(cards(html).match(/Indisponível/g)).toHaveLength(6);
    expect(cards(html)).not.toMatch(/R\$|Fila:|>0</);
    expect(html).toContain("Tentar novamente");
  });

  it("setor ausente no resumo não ganha zeros fabricados", () => {
    delete fixture.data.porSetor.limpeza_prontuario;
    const html = render();
    const limpeza = cards(html).split('aria-label="Resumo hospitalar: Limpeza / Envio"')[1].split('aria-label="Resumo hospitalar: Enviado / Recursos"')[0];
    expect(limpeza).toContain("Indisponível");
    expect(limpeza).not.toMatch(/R\$|Fila:|>0</);
  });

  it("recorte hospital/convênio/competência entra na query; placeholder anterior é desativado", () => {
    render();
    const first = consultaResumo();
    expect(first.input).toEqual({ escopoAtendimento: "hospitalar", hospitalEstabelecimentoId: 20, convenioId: 40, competenciaFaturamento: "2026-11" });
    expect(first.options.enabled).toBe(true);
    expect(first.options.placeholderData(fixture.data)).toBeUndefined();
    fixture.calls.length = 0;
    Object.assign(fixture, { hospital: "21", convenio: "41", competencia: "2026-10", status: "success", placeholder: true, data: resumo(876543) });
    const html = render();
    expect(consultaResumo().input).toEqual({ escopoAtendimento: "hospitalar", hospitalEstabelecimentoId: 21, convenioId: 41, competenciaFaturamento: "2026-10" });
    expect(cards(html)).not.toContain("876543");
    expect(nav(html)).toBe("Esteira de Setores (Carregando...)");
    const tv = fixture.calls.find(c => c.name === "resumoSetores" && Object.hasOwn(c.input, "dataInicio"))!;
    expect(tv.input.escopoAtendimento).toBe("hospitalar");
    expect(tv.input.hospitalEstabelecimentoId).toBeUndefined();
    expect(tv.options.enabled).toBe(false);
  });

  it("perfil válido sem setores não renderiza cache hospitalar nem concede consulta", () => {
    fixture.permitido = false;
    fixture.data = resumo(876543);
    const html = render();
    expect(consultaResumo().options.enabled).toBe(false);
    expect(cards(html)).toBe("");
    expect(nav(html)).toBe("Esteira de Setores (Indisponível)");
    expect(html).not.toContain("876543");
    expect(html).toContain("Nenhum setor liberado");
  });
});
