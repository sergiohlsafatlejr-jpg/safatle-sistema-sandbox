import { useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { regrasContrato220Schema, type RegrasContrato220Input } from "../../../shared/contratoRegras220";
import { toast } from "sonner";

type ContratoAnteriorOpcao = { id: number; numeroContrato?: string | null };
type Props = {
  contratoId: number;
  estabelecimentoId: number;
  convenioId?: number;
  contratosMesmoConvenio?: ContratoAnteriorOpcao[];
  open: boolean;
  onClose: () => void;
};

/** Não executa IA, não envia XML e não altera modo do convênio; clonagem entre vigências exige confirmação explícita no mesmo hospital/convênio. */
export function RegrasPrecoContrato220({
  contratoId,
  estabelecimentoId,
  convenioId,
  contratosMesmoConvenio = [],
  open,
  onClose,
}: Props) {
  const [form, setForm] = useState<RegrasContrato220Input | null>(null);
  const [confirmado, setConfirmado] = useState(false);
  const [contratoOrigemId, setContratoOrigemId] = useState<number>(0);
  const [erro, setErro] = useState("");
  const escopoAtual = useRef({ contratoId, estabelecimentoId, convenioId, open });
  escopoAtual.current = { contratoId, estabelecimentoId, convenioId, open };
  const mesmoEscopo = (input: { contratoId: number; estabelecimentoId: number }) =>
    escopoAtual.current.open &&
    input.contratoId === escopoAtual.current.contratoId &&
    input.estabelecimentoId === escopoAtual.current.estabelecimentoId;
  const utils = trpc.useUtils();
  const consulta = trpc.contratosConvenios.obterRegrasPreco.useQuery(
    { contratoId, estabelecimentoId },
    { enabled: open && contratoId > 0 && estabelecimentoId > 0, retry: false },
  );
  const salvar = trpc.contratosConvenios.salvarRegrasPreco.useMutation({
    onSuccess: (data, input) => {
      if (!mesmoEscopo(input)) return;
      if (
        !data ||
        data.contratoId !== input.contratoId ||
        data.estabelecimentoId !== input.estabelecimentoId ||
        !data.salvaNoBanco ||
        data.origemConfiguracao !== "manual"
      ) {
        setErro("Persistência do escopo não confirmada");
        return;
      }
      toast.success("Regra contratual persistida e confirmada");
      utils.contratosConvenios.obterRegrasPreco.invalidate({
        contratoId: input.contratoId,
        estabelecimentoId: input.estabelecimentoId,
      });
      onClose();
    },
    onError: (e, input) => {
      if (mesmoEscopo(input)) setErro(e.message);
    },
  });
  const clonar = trpc.contratosConvenios.clonarRegrasPreco.useMutation({
    onSuccess: (res, input) => {
      if (
        !escopoAtual.current.open ||
        input.contratoDestinoId !== escopoAtual.current.contratoId ||
        input.estabelecimentoId !== escopoAtual.current.estabelecimentoId
      ) {
        return;
      }
      if (!res.copiadas || !res.regra) {
        setErro("Contrato de origem não possui regra manual confirmada para clonar.");
        return;
      }
      toast.success("Regras da vigência anterior clonadas com auditoria");
      utils.contratosConvenios.obterRegrasPreco.invalidate({
        contratoId: input.contratoDestinoId,
        estabelecimentoId: input.estabelecimentoId,
      });
    },
    onError: (e) => setErro(e.message),
  });
  useEffect(() => {
    setForm(null);
    setConfirmado(false);
    setContratoOrigemId(0);
    setErro("");
  }, [contratoId, estabelecimentoId, convenioId, open]);
  useEffect(() => {
    if (!consulta.data || !open || consulta.error || consulta.isFetching) return;
    const r = consulta.data;
    if (r.contratoId !== contratoId || r.estabelecimentoId !== estabelecimentoId) {
      setForm(null);
      setConfirmado(false);
      setErro("Resposta de parâmetros fora do escopo");
      return;
    }
    const parsed = regrasContrato220Schema.safeParse({
      contratoId,
      estabelecimentoId,
      matMedBasePreco: r.matMedBasePreco,
      brasindiceMargemDeflator: r.brasindiceMargemDeflator,
      simproMargemDeflator: r.simproMargemDeflator,
      tnummMargemDeflator: r.tnummMargemDeflator,
      priorizarTabelaFixaSobreCatalogo: r.priorizarTabelaFixaSobreCatalogo,
      prazoEnvioDias: r.prazoEnvioDias,
      alertaPreventivoPercentual: r.alertaPreventivoPercentual,
      permiteAcrescimoUrgencia: r.permiteAcrescimoUrgencia,
      percentualAcrescimoUrgencia: r.percentualAcrescimoUrgencia,
      horaInicioNoturno: r.horaInicioNoturno,
      horaFimNoturno: r.horaFimNoturno,
      horarioEspecialFds: r.horarioEspecialFds,
      aplicaAcrescimoEm: r.aplicaAcrescimoEm,
      observacoesRegra: r.observacoesRegra,
    });
    if (parsed.success) setForm(parsed.data);
    else setErro("Configuração existente inválida; não foi preenchida automaticamente");
  }, [consulta.data, consulta.error, consulta.isFetching, contratoId, estabelecimentoId, open]);
  useEffect(() => {
    if (consulta.error || consulta.isFetching) setConfirmado(false);
  }, [consulta.error, consulta.isFetching]);
  const alterar = (key: keyof RegrasContrato220Input, value: unknown) => {
    setForm((f) => (f ? { ...f, [key]: value } : f));
    setConfirmado(false);
    setErro("");
  };
  const convenioEfetivo = convenioId ?? consulta.data?.convenioId;
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v && !salvar.isPending && !clonar.isPending) onClose(); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Parâmetros de preço do contrato</DialogTitle></DialogHeader>
        <p className="text-sm">Hospital {estabelecimentoId} · Contrato {contratoId}. Esta regra vale somente para esta vigência contratual. O modo Mat/Med é o cadastro do convênio.</p>
        {consulta.isLoading && <p>Carregando parâmetros…</p>}
        {consulta.error && <p role="alert">{consulta.error.message}</p>}
        {consulta.data && (!consulta.data.salvaNoBanco || consulta.data.origemConfiguracao !== "manual") && (
          <p role="alert" className="text-amber-800">Valores inferidos ou padrão não são parâmetros confirmados. Revise todos os campos e confirme explicitamente antes de salvar.</p>
        )}
        {erro && <p role="alert" className="text-red-700">{erro}</p>}
        {convenioEfetivo && contratosMesmoConvenio.length > 0 && (
          <div className="border rounded p-3 bg-slate-50 space-y-2">
            <Label htmlFor="cloneOrigem220">Clonar regra manual confirmada de vigência anterior (mesmo hospital e convênio)</Label>
            <div className="flex gap-2">
              <select
                id="cloneOrigem220"
                value={contratoOrigemId}
                onChange={(e) => { setContratoOrigemId(Number(e.target.value)); setErro(""); }}
                className="border rounded p-2 flex-1"
              >
                <option value={0}>Selecione o contrato de origem…</option>
                {contratosMesmoConvenio.map((c) => (
                  <option key={c.id} value={c.id}>
                    Contrato #{c.id}{c.numeroContrato ? ` (${c.numeroContrato})` : ""}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                variant="outline"
                disabled={!contratoOrigemId || clonar.isPending || salvar.isPending}
                onClick={() => {
                  if (!contratoOrigemId || !convenioEfetivo) return;
                  clonar.mutate({
                    contratoOrigemId,
                    contratoDestinoId: contratoId,
                    estabelecimentoId,
                    convenioId: convenioEfetivo,
                  });
                }}
              >
                Clonar vigência
              </Button>
            </div>
          </div>
        )}
        {form && form.contratoId === contratoId && form.estabelecimentoId === estabelecimentoId && !consulta.error && !consulta.isFetching && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!mesmoEscopo(form) || salvar.isPending || consulta.error || consulta.isFetching) return;
              const parsed = regrasContrato220Schema.safeParse(form);
              if (!parsed.success) {
                setErro(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
                return;
              }
              if (!confirmado) {
                setErro("Confirme os parâmetros e o escopo do contrato");
                return;
              }
              salvar.mutate(parsed.data);
            }}
            className="space-y-3"
          >
            <Label htmlFor="base220">Base Mat/Med</Label>
            <select id="base220" value={form.matMedBasePreco} onChange={(e) => alterar("matMedBasePreco", e.target.value)} className="border rounded p-2 w-full">
              <option value="pf">PF</option><option value="pmc">PMC</option><option value="pmvg">PMVG</option><option value="auto">Automática (confirmada pelo operador)</option>
            </select>
            <div className="grid grid-cols-3 gap-3">
              {([
                ["brasindiceMargemDeflator", "Brasíndice %"],
                ["simproMargemDeflator", "Simpro %"],
                ["tnummMargemDeflator", "TNUMM %"],
              ] as const).map(([k, label]) => (
                <div key={k}>
                  <Label htmlFor={k}>{label}</Label>
                  <Input
                    id={k}
                    type="number"
                    min={-100}
                    max={1000}
                    step="0.01"
                    required
                    value={form[k]}
                    onChange={(e) => alterar(k, e.target.value === "" ? Number.NaN : Number(e.target.value))}
                  />
                </div>
              ))}
            </div>
            <Label htmlFor="prioridade220">Priorizar tabela própria no modo híbrido</Label>
            <select id="prioridade220" value={form.priorizarTabelaFixaSobreCatalogo} onChange={(e) => alterar("priorizarTabelaFixaSobreCatalogo", e.target.value)} className="border rounded p-2 w-full">
              <option value="sim">Sim</option><option value="nao">Não</option>
            </select>
            <div className="grid grid-cols-2 gap-3">
              <div><Label htmlFor="prazo220">Prazo de envio (dias; vazio = não definido)</Label><Input id="prazo220" type="number" min={1} max={3650} value={form.prazoEnvioDias ?? ""} onChange={(e) => alterar("prazoEnvioDias", e.target.value === "" ? null : Number(e.target.value))} /></div>
              <div><Label htmlFor="alerta220">Alerta preventivo %</Label><Input id="alerta220" type="number" min={10} max={99} required value={form.alertaPreventivoPercentual} onChange={(e) => alterar("alertaPreventivoPercentual", e.target.value === "" ? Number.NaN : Number(e.target.value))} /></div>
            </div>
            <Label htmlFor="urgencia220">Permitir acréscimo de urgência</Label>
            <select id="urgencia220" value={form.permiteAcrescimoUrgencia} onChange={(e) => alterar("permiteAcrescimoUrgencia", e.target.value)} className="border rounded p-2 w-full"><option value="nao">Não</option><option value="sim">Sim</option></select>
            <Label htmlFor="percentualUrgencia220">Acréscimo de urgência %</Label><Input id="percentualUrgencia220" type="number" min={0} max={100} step="0.01" value={form.percentualAcrescimoUrgencia} required onChange={(e) => alterar("percentualAcrescimoUrgencia", e.target.value === "" ? Number.NaN : Number(e.target.value))} />
            <div className="grid grid-cols-2 gap-3"><div><Label htmlFor="inicio220">Início noturno</Label><Input id="inicio220" type="time" value={form.horaInicioNoturno} onChange={(e) => alterar("horaInicioNoturno", e.target.value)} required /></div><div><Label htmlFor="fim220">Fim noturno</Label><Input id="fim220" type="time" value={form.horaFimNoturno} onChange={(e) => alterar("horaFimNoturno", e.target.value)} required /></div></div>
            <Label htmlFor="fds220">Horário especial no fim de semana</Label><select id="fds220" value={form.horarioEspecialFds} onChange={(e) => alterar("horarioEspecialFds", e.target.value)} className="border rounded p-2 w-full"><option value="nao">Não</option><option value="sim">Sim</option></select>
            <Label htmlFor="scope220">Tipos com acréscimo</Label><select id="scope220" value={form.aplicaAcrescimoEm} onChange={(e) => alterar("aplicaAcrescimoEm", e.target.value)} className="border rounded p-2 w-full"><option value="todos_procedimentos">Todos os procedimentos</option><option value="honorarios_e_sadt">Honorários e SADT</option><option value="consultas_ps">Consultas PS</option></select>
            <Label htmlFor="obs220">Observações da regra</Label><Input id="obs220" maxLength={1000} value={form.observacoesRegra ?? ""} onChange={(e) => alterar("observacoesRegra", e.target.value)} />
            <label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmado} onChange={(e) => setConfirmado(e.target.checked)} />Confirmo os percentuais, base, tipos e prazos deste hospital e desta vigência.</label>
            <Button type="submit" disabled={!confirmado || salvar.isPending}>Salvar parâmetros confirmados</Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
