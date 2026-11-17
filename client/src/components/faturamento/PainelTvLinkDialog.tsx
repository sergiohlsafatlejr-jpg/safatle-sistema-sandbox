import { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { criarLinkPainelTv, escopoEmissaoPainelTv, PainelTvOperacaoAtual } from "@/lib/painelTvPublico";
import { feedbackErroEmissaoTv } from "@shared/painelTvEmissaoFeedback";
import { AlertTriangle, CheckCircle2, Copy, Link2 } from "lucide-react";

interface Props {
  open: boolean;
  onClose: () => void;
  isAdmin: boolean;
  hospitalEstabelecimentoId?: number;
  hospitalNome: string;
  competencia: string;
}

function EmissaoNoEscopo({ hospitalEstabelecimentoId, hospitalNome, competencia, onClose }: Omit<Props, "open" | "isAdmin">) {
  const emitir = trpc.fabricaPainelTvPublico.emitirLink.useMutation({ retry: false, gcTime: 0 });
  const operacao = useRef(new PainelTvOperacaoAtual());
  const [link, setLink] = useState<{ url: string; expiresAt: number } | null>(null);
  const [pendente, setPendente] = useState(false);
  const [copiando, setCopiando] = useState(false);
  const [mensagem, setMensagem] = useState("");
  const [feedbackTipo, setFeedbackTipo] = useState<"sucesso" | "erro">("erro");
  const escopo = escopoEmissaoPainelTv(hospitalEstabelecimentoId, competencia);
  useEffect(() => () => { operacao.current.invalidar(); }, []);
  const fechar = () => {
    operacao.current.invalidar();
    setLink(null);
    setMensagem("");
    onClose();
  };
  const gerar = async () => {
    if (!escopo || pendente) return;
    const ticket = operacao.current.iniciar();
    setLink(null);
    setMensagem("");
    setPendente(true);
    try {
      const resultado = await emitir.mutateAsync(escopo);
      if (!operacao.current.vigente(ticket)) return;
      if (!resultado || typeof resultado.token !== "string" || !/^[A-Za-z0-9_-]{16,1200}$/.test(resultado.token)
        || !Number.isSafeInteger(resultado.expiresAt) || resultado.expiresAt <= Date.now()) {
        throw new Error("invalid-emission-response");
      }
      setLink({ url: criarLinkPainelTv(window.location.origin, resultado.token), expiresAt: resultado.expiresAt });
      setFeedbackTipo("sucesso");
      setMensagem("Link da TV gerado com sucesso. Copie o link abaixo para a televisão.");
    } catch (error) {
      if (operacao.current.vigente(ticket)) {
        setFeedbackTipo("erro");
        setMensagem(feedbackErroEmissaoTv(error));
      }
    } finally {
      if (operacao.current.vigente(ticket)) setPendente(false);
    }
  };
  const copiar = async () => {
    if (!link || copiando) return;
    const ticket = operacao.current.iniciar();
    setMensagem("");
    setCopiando(true);
    try {
      await navigator.clipboard.writeText(link.url);
      if (operacao.current.vigente(ticket)) {
        setFeedbackTipo("sucesso");
        setMensagem("Link copiado com sucesso.");
      }
    } catch {
      if (operacao.current.vigente(ticket)) {
        setFeedbackTipo("erro");
        setMensagem("Não foi possível copiar. Selecione e copie o link manualmente.");
      }
    } finally {
      if (operacao.current.vigente(ticket)) setCopiando(false);
    }
  };
  return <Dialog open onOpenChange={open => { if (!open) fechar(); }}>
    <DialogContent className="z-[60] sm:max-w-xl border-slate-700 bg-slate-900 text-slate-50">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 text-xl"><Link2 className="h-5 w-5 text-blue-400" />Link TV sem login</DialogTitle>
        <DialogDescription className="text-slate-300">{hospitalEstabelecimentoId === undefined
          ? "Qualquer pessoa com este link verá os indicadores consolidados de todos os hospitais autorizados."
          : "Qualquer pessoa com este link verá os indicadores agregados deste hospital."} Não inclui pacientes, contas individuais, cadastros ou nomes da equipe. Validade: 30 dias.</DialogDescription>
      </DialogHeader>
      <p className="text-sm text-slate-300"><strong>{hospitalEstabelecimentoId === undefined ? "Todos os Hospitais" : hospitalNome}</strong> · Competência {competencia}</p>
      {!escopo && <p role="status" className="rounded-lg bg-amber-950/50 border border-amber-700 px-4 py-3 text-amber-200">Selecione um escopo e uma competência válidos para gerar o link.</p>}
      {link && <div className="space-y-3">
        <label className="block text-sm text-slate-300" htmlFor="painel-tv-link">Link de acesso público</label>
        <textarea id="painel-tv-link" readOnly rows={3} value={link.url} className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 break-all" />
        <p className="text-sm text-slate-400">Válido até {new Date(link.expiresAt).toLocaleString("pt-BR")}. Compartilhe apenas com quem deve visualizar os indicadores deste escopo.</p>
        <Button type="button" variant="outline" onClick={() => { void copiar(); }} disabled={copiando || pendente} className="border-blue-700 bg-blue-950 text-blue-200 hover:bg-blue-900"><Copy className="h-4 w-4 mr-2" />{copiando ? "Copiando..." : "Copiar link"}</Button>
      </div>}
      {mensagem && <div role={feedbackTipo === "erro" ? "alert" : "status"} aria-live={feedbackTipo === "erro" ? "assertive" : "polite"}
        className={`flex gap-3 rounded-lg border px-4 py-3 text-sm ${feedbackTipo === "erro" ? "border-red-700 bg-red-950/50 text-red-100" : "border-emerald-700 bg-emerald-950/50 text-emerald-100"}`}>
        {feedbackTipo === "erro" ? <AlertTriangle aria-hidden="true" className="h-5 w-5 shrink-0" /> : <CheckCircle2 aria-hidden="true" className="h-5 w-5 shrink-0" />}
        <span>{mensagem}</span>
      </div>}
      <DialogFooter>
        <Button type="button" variant="outline" className="border-slate-700 bg-slate-950 text-slate-200 hover:bg-slate-800" onClick={fechar}>Fechar</Button>
        <Button type="button" disabled={!escopo || pendente || copiando} onClick={() => { void gerar(); }} className="bg-blue-600 text-white hover:bg-blue-700">{pendente ? "Gerando..." : link ? "Gerar novo link" : "Gerar link TV"}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

export default function PainelTvLinkDialog(props: Props) {
  if (!props.open || !props.isAdmin) return null;
  // Troca de escopo/fechamento desmonta toda memória, inclusive estado da mutation.
  const identidade = props.hospitalEstabelecimentoId === undefined ? "todos" : `hospital:${String(props.hospitalEstabelecimentoId)}`;
  return <EmissaoNoEscopo key={`${identidade}:${props.competencia}`} {...props} />;
}
