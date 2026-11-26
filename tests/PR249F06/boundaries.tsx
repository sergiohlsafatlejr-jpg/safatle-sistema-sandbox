import React, { createContext, useContext, useEffect, forwardRef } from "react";
import { useMutation } from "@tanstack/react-query";

// Todas as fronteiras externas são sintéticas; React/ReactDOM/ReactQuery são reais.
export const hospitais = [
  { id: 7, nome: "Hospital sintético A" },
  { id: 8, nome: "Hospital sintético B" },
];
export const convenios = [
  { id: 70, nome: "IPASGO sintético", tipoTabelaMatMed: "tabela_propria" },
  { id: 71, nome: "Convênio sintético B", tipoTabelaMatMed: "tabela_propria" },
];
export const HospitalContext = createContext(hospitais[0]);
export const useEstabelecimento = () => ({ estabelecimentoAtual: useContext(HospitalContext), estabelecimentos: hospitais });
export const state = {
  previews: [] as any[], imports: [] as any[], toasts: [] as any[],
  reads: [] as any[], readCount: 0, holdReads: false,
};
const noop = () => undefined;
const list = { items: [], total: 0 };
const query = (data: any) => ({ data, isLoading: false, refetch: noop });
function mutation(name: string, opts: any = {}) {
  return useMutation({
    ...opts, retry: false,
    mutationFn: (input: any) => new Promise((resolve, reject) => {
      const pending = { input, resolve, reject };
      if (name === "preview") state.previews.push(pending);
      else if (name === "import") state.imports.push(pending);
      else reject(new Error(`Mutação fora do escopo F06: ${name}`));
    }),
  });
}
export const trpc = {
  useUtils: () => ({ convenios: { list: { invalidate: noop } } }),
  convenios: {
    list: { useQuery: () => query(convenios) },
    update: { useMutation: (opts: any) => mutation("convenio.update", opts) },
  },
  tabelasPreco: {
    list: { useQuery: () => query(list) },
    contarPorTipo: { useQuery: () => query({}) },
    getHistorico: { useQuery: () => query([]) },
    exportarUnimedOpcoes: { useQuery: () => query({ vigencias: [], tiposBeneficiarios: [] }) },
    previsualizarArquivo: { useMutation: (opts: any) => mutation("preview", opts) },
    importar: { useMutation: (opts: any) => mutation("import", opts) },
    importarLoteProcedimentos: { useMutation: (opts: any) => mutation("lote", opts) },
    create: { useMutation: (opts: any) => mutation("create", opts) },
    update: { useMutation: (opts: any) => mutation("update", opts) },
    delete: { useMutation: (opts: any) => mutation("delete", opts) },
    exportarUnimedDbf: { useMutation: (opts: any) => mutation("dbf", opts) },
  },
};
export const toast = Object.fromEntries(["success", "error", "warning"].map(kind => [kind, (text: string) => state.toasts.push({ kind, text })]));
export default function DashboardLayout({ children }: any) { return <main>{children}</main>; }
export const CatalogoBrasindiceSimproSection = () => <aside>Catálogo sintético</aside>;
// QA SOMENTE F06: fronteira irmã inerte; não homologa CRUD Bases nem backend.
export const CadastroBasesMatMedSection = () => <aside data-qa-boundary="CadastroBasesMatMedSection">Cadastro Bases Mat/Med sintético — placeholder inerte QA F06, sem hooks/queries/DB/ações</aside>;

export function installControlledFileReader() {
  const RealFileReader = window.FileReader;
  class ControlledFileReader extends RealFileReader {
    readAsDataURL(file: Blob) {
      state.readCount++;
      if (!state.holdReads) return super.readAsDataURL(file);
      state.reads.push({ file, finish: () => new Promise<void>((resolve, reject) => {
        this.addEventListener("loadend", () => resolve(), { once: true });
        this.addEventListener("error", () => reject(this.error), { once: true });
        super.readAsDataURL(file);
      }), fail: () => this.onerror?.(new Event("error") as any) });
    }
  }
  window.FileReader = ControlledFileReader;
}

// Primitivos UI explicitamente simulados; eventos nativos passam por handlers React reais.
const div = ({ children, variant, size, ...props }: any) => <div {...props}>{children}</div>;
export const Card = div, CardContent = div, CardDescription = div, CardHeader = div, CardTitle = div;
export const Badge = div;
export const Label = ({ children, ...props }: any) => <label {...props}>{children}</label>;
export const Button = forwardRef<HTMLButtonElement, any>(({ children, variant, size, ...props }, ref) => <button type="button" ref={ref} {...props}>{children}</button>);
export const Input = forwardRef<HTMLInputElement, any>((props, ref) => <input ref={ref} {...props} />);
export const Table = ({ children, ...props }: any) => <table {...props}>{children}</table>;
export const TableBody = ({ children }: any) => <tbody>{children}</tbody>;
export const TableCell = ({ children, ...props }: any) => <td {...props}>{children}</td>;
export const TableHead = ({ children, ...props }: any) => <th {...props}>{children}</th>;
export const TableHeader = ({ children }: any) => <thead>{children}</thead>;
export const TableRow = ({ children, ...props }: any) => <tr {...props}>{children}</tr>;
export const Select = ({ value, onValueChange, children }: any) => <select value={value} onChange={e => onValueChange(e.target.value)}><option value="" />{children}</select>;
export const SelectContent = ({ children }: any) => <>{children}</>;
export const SelectItem = ({ value, children }: any) => <option value={value}>{children}</option>;
export const SelectTrigger = () => null;
export const SelectValue = () => null;
const DialogContext = createContext<any>(null);
export function Dialog({ open, onOpenChange, children }: any) {
  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => { if (event.key === "Escape") onOpenChange(false); };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [open, onOpenChange]);
  return open ? <DialogContext.Provider value={onOpenChange}>{children}</DialogContext.Provider> : null;
}
export const DialogContent = ({ children, ...props }: any) => <section role="dialog" {...props}>{children}</section>;
export const DialogDescription = div, DialogFooter = div, DialogHeader = div, DialogTitle = div;
