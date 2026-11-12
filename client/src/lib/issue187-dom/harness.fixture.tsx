// @ts-nocheck -- fixture exclusivamente sintética, sem substituir contrato no produto.
import React from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as XLSX from "xlsx";
import { Toaster, toast } from "sonner";
import { calls, waiting, queryCalls, refetches } from "./trpc-boundary.fixture";
import { ImportarDecisoesGlosaDialog } from "issue187:dialog";
import AnaliseGlosa from "issue187:page";
import { extrairDecisoesDeLinhas } from "issue187:extraction";
const root = createRoot(document.getElementById("root")!);
const toastHost = document.createElement("div");
document.body.appendChild(toastHost);
createRoot(toastHost).render(<Toaster />);
const client = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});
let state: any = {
  open: true,
  estabelecimentoId: 101,
  convenioInicial: "todos",
};
let mode = "dialog";
let key = 0;
let importedAction = "";
let imported = 0;
const openChanges: boolean[] = [];
const convenios = [
  { id: 11, nome: "Convênio Sintético A" },
  { id: 22, nome: "Convênio Sintético B" },
];
const onImportado = () => {
  imported++;
  if (importedAction === "unmount") api.unmount();
};
const onOpenChange = (open: boolean) => {
  openChanges.push(open);
  state.open = open;
  render();
};
function render() {
  flushSync(() =>
    root.render(
      <QueryClientProvider client={client}>
        {mode === "page" ? (
          <AnaliseGlosa key={key} />
        ) : mode === "empty" ? (
          <div>Unmount sintético</div>
        ) : (
          <ImportarDecisoesGlosaDialog
            key={key}
            {...state}
            convenios={convenios}
            onImportado={onImportado}
            onOpenChange={onOpenChange}
          />
        )}
      </QueryClientProvider>
    )
  );
}
function rows(tag: string, decision = "Não") {
  return [
    [
      "VAMOS RECURSAR? (Sim / Não / Avaliar)",
      "Sugestao da consultoria",
      "Código Procedimento",
      "Nº Guia Operadora",
      "Justificativa / Orientação para Recurso",
    ],
    [
      decision,
      `Motivo Sintético ${tag}`,
      `COD-${tag}`,
      `GUIA-${tag}`,
      `Justificativa Sintética ${tag}`,
    ],
  ];
}
function file(tag: string, decision = "Não") {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet(rows(tag, decision)),
    "8. Oportunidades"
  );
  return new File(
    [XLSX.write(wb, { type: "array", bookType: "xlsx" })],
    `sintetico-${tag}.xlsx`
  );
}
function result(overrides: any = {}) {
  const pending = waiting[0];
  const linhas = pending?.call.payload.linhas || [];
  return {
    totalLinhas: linhas.length,
    casados: linhas.length,
    naoEncontrados: 0,
    ignorados: 0,
    aRecursar: 0,
    aAceitar: linhas.length,
    aplicados: pending?.call.payload.aplicar ? linhas.length : 0,
    jaAplicados: 0,
    planoPrevio: "opaque:SYNTHETIC:not-decoded",
    planoExpiraEm: Date.now() + 60000,
    resultados: linhas.map((l: any, i: number) => ({
      linha: l.linha,
      status: "casado",
      decisao: "aceitar",
      demonstrativoId: 801 + i,
      pontuacao: 8,
      detalhe: "Sintético",
      guia: l.guiaOperadora,
      codigoItem: l.codigoItem,
      descricaoItem: "",
      classificacaoAtual: "pendente",
    })),
    ...overrides,
  };
}
let delayedRead: (() => void) | null = null;
let retained: any = {};
const reactProps = (node: any) =>
  node?.[Object.keys(node || {}).find(k => k.startsWith("__reactProps$"))!];
function capture() {
  const buttons = [...document.querySelectorAll("button")];
  retained = {
    apply: reactProps(buttons.find(b => b.textContent?.includes("Aplicar")))
      ?.onClick,
    cancel: reactProps(buttons.find(b => b.textContent?.includes("Cancelar")))
      ?.onClick,
    reanalisar: reactProps(
      buttons.find(b => b.textContent?.includes("Reanalisar"))
    )?.onClick,
    file: reactProps(document.querySelector("input[type=file]"))?.onChange,
  };
  const trigger = document.querySelector("[role=combobox]");
  let fiber =
    trigger?.[
      Object.keys(trigger || {}).find(k => k.startsWith("__reactFiber$"))!
    ];
  while (fiber) {
    if (fiber.memoizedProps?.onValueChange) {
      retained.convenio = fiber.memoizedProps.onValueChange;
      break;
    }
    fiber = fiber.return;
  }
  return Object.fromEntries(
    Object.entries(retained).map(([k, v]) => [k, typeof v])
  );
}
const api = {
  calls,
  waiting,
  queryCalls,
  refetches,
  openChanges,
  setProps(props: any) {
    state = { ...state, ...props };
    render();
  },
  fresh(props: any = {}) {
    toast.dismiss();
    key++;
    mode = "dialog";
    state = {
      open: true,
      estabelecimentoId: 101,
      convenioInicial: "todos",
      ...props,
    };
    calls.length = 0;
    waiting.length = 0;
    openChanges.length = 0;
    refetches.length = 0;
    imported = 0;
    importedAction = "";
    retained = {};
    render();
  },
  page() {
    toast.dismiss();
    mode = "page";
    key++;
    calls.length = 0;
    queryCalls.length = 0;
    render();
  },
  unmount() {
    mode = "empty";
    render();
  },
  remount(props: any) {
    key++;
    mode = "dialog";
    state = {
      open: true,
      estabelecimentoId: 202,
      convenioInicial: "todos",
      ...props,
    };
    render();
  },
  resolve(overrides: any = {}) {
    if (!waiting.length) throw new Error("No waiting mutation");
    const r = result(overrides);
    waiting.shift().resolve(r);
  },
  reject(message: string) {
    waiting.shift().reject(new Error(message));
  },
  async upload(tag: string, decision = "Não", delayed = false) {
    const f = file(tag, decision);
    if (delayed) {
      const buffer = await f.arrayBuffer();
      Object.defineProperty(f, "arrayBuffer", {
        value: () =>
          new Promise(resolve => (delayedRead = () => resolve(buffer))),
      });
    }
    const dt = new DataTransfer();
    dt.items.add(f);
    const input = document.querySelector(
      "input[type=file]"
    ) as HTMLInputElement;
    input.files = dt.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  },
  releaseRead() {
    delayedRead!();
  },
  capture,
  fire(kind: string, value: string) {
    if (!retained[kind]) throw new Error(`Missing retained ${kind}`);
    retained[kind](
      kind === "file" ? { target: { files: [file(value)] } } : value
    );
  },
  changeConvenio(value: string) {
    capture();
    retained.convenio(value);
  },
  importedUnmount() {
    importedAction = "unmount";
  },
  snapshot() {
    return {
      text: document.body.innerText,
      buttons: [...document.querySelectorAll("button")].map(b => ({
        text: b.textContent,
        disabled: b.disabled,
      })),
      file: (document.querySelector("input[type=file]") as HTMLInputElement)
        ?.value,
      calls: JSON.parse(JSON.stringify(calls)),
      waiting: waiting.length,
      imported,
      openChanges: [...openChanges],
      toasts: [...document.querySelectorAll("[data-sonner-toast]")].map(n => ({
        type: n.getAttribute("data-type"),
        text: n.textContent,
      })),
      refetches: [...refetches],
    };
  },
  extraction() {
    const r = rows("REORDER");
    r[0] = [...r[0]].reverse();
    r[1] = [...r[1]].reverse();
    const semantic = ["Sim", "Não", "Avaliar", "", "incorreto"].flatMap(d =>
      rows("SEMANTIC", d).slice(1)
    );
    return {
      reordered: extrairDecisoesDeLinhas(r),
      semantics: extrairDecisoesDeLinhas([rows("SEMANTIC")[0], ...semantic]),
    };
  },
};
(window as any).audit = api;
render();
