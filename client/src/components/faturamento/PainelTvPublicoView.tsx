import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock, Expand, Factory, Layers, Send, Target, Timer, Tv } from "lucide-react";
import type { PainelTvPublicoIndicadores } from "@/lib/painelTvPublico";

interface Props { data: PainelTvPublicoIndicadores | null; mensagem?: string; }
const numero = (n: number) => n.toLocaleString("pt-BR");
const moeda = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const bordas = ["border-t-slate-500", "border-t-blue-500", "border-t-amber-500", "border-t-purple-500", "border-t-cyan-500", "border-t-emerald-500"];

function Meta({ titulo, realizado, meta, financeiro = false }: { titulo: string; realizado: number; meta: number; financeiro?: boolean }) {
  const percentual = meta > 0 ? Math.round(realizado / meta * 100) : null;
  const formatar = financeiro ? moeda : numero;
  return <div className="rounded-xl bg-slate-900 border border-slate-800 p-6 space-y-4">
    <h3 className="text-lg font-bold text-slate-200">{titulo}</h3>
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <p className="text-xl text-slate-300"><strong className="text-white">{formatar(realizado)}</strong> / {formatar(meta)}</p>
      <strong className="text-3xl text-emerald-400">{percentual === null ? "Sem meta" : `${percentual}%`}</strong>
    </div>
    {percentual !== null && <div role="progressbar" aria-label={titulo} aria-valuenow={Math.min(100, percentual)} aria-valuemin={0} aria-valuemax={100} className="h-3 rounded-full bg-slate-800 overflow-hidden">
      <div className="h-full rounded-full bg-blue-500" style={{ width: `${Math.min(100, Math.max(0, percentual))}%` }} />
    </div>}
  </div>;
}

export default function PainelTvPublicoView({ data, mensagem }: Props) {
  const [agora, setAgora] = useState(() => new Date());
  const [erroTelaCheia, setErroTelaCheia] = useState(false);
  useEffect(() => {
    const timer = setInterval(() => setAgora(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  const telaCheia = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
      setErroTelaCheia(false);
    } catch { setErroTelaCheia(true); }
  };
  const cards = data ? [
    { titulo: "TOTAL DE CONTAS", valor: numero(data.totalContas), subtitulo: "Total do escopo na competência", Icon: Factory, cor: "text-white" },
    { titulo: "VALOR TOTAL", valor: moeda(data.valorTotal), subtitulo: "Valor agregado das contas", Icon: Target, cor: "text-emerald-400" },
    { titulo: "FATURADAS", valor: numero(data.totalFaturadas), subtitulo: "Produção total da competência", Icon: CheckCircle2, cor: "text-blue-400" },
    { titulo: "ENVIADAS", valor: numero(data.totalEnviadas), subtitulo: "Entregues ao convênio", Icon: Send, cor: "text-emerald-400" },
    { titulo: "GUIAS VENCIDAS · >25d", valor: numero(data.vencidas25d), subtitulo: "Após alta, sem entrega ao convênio", Icon: Clock, cor: data.vencidas25d > 0 ? "text-red-400" : "text-blue-400" },
    { titulo: "SLA FATURAMENTO · >60h", valor: numero(data.sla60h), subtitulo: "Desde o recebimento Safatle", Icon: Timer, cor: data.sla60h > 0 ? "text-amber-400" : "text-emerald-400" },
  ] : [];
  return <div className="min-h-screen bg-slate-950 text-slate-50 flex flex-col">
    <header className="border-b border-slate-800 bg-slate-900 px-8 py-5 flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-4">
        <div className="p-3 rounded-xl bg-blue-600/20 border border-blue-500/40 text-blue-400"><Tv className="h-8 w-8" /></div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-white">PAINEL TV · GESTÃO À VISTA SAFATLE</h1>
          <p className="text-lg text-slate-300 mt-1">{data ? <><strong>{data.hospitalNome}</strong> · Competência {data.competencia} · Indicadores consolidados</> : "Indicadores consolidados"}</p>
        </div>
      </div>
      <div className="flex items-center gap-5">
        <div className="text-right">
          <p className="text-xl font-bold tabular-nums">{agora.toLocaleTimeString("pt-BR")}</p>
          <p className="text-sm text-slate-400">{agora.toLocaleDateString("pt-BR")}</p>
        </div>
        <button type="button" onClick={() => { void telaCheia(); }} className="flex items-center gap-2 rounded-lg border border-blue-700 bg-blue-950/60 px-4 py-2 text-blue-200 hover:bg-blue-900/60"><Expand className="h-5 w-5" />Tela cheia</button>
      </div>
    </header>
    {erroTelaCheia && <p role="status" className="px-8 py-2 text-amber-300">Tela cheia indisponível neste navegador. Você pode usar F11.</p>}
    {data ? <main className="flex-1 p-8 space-y-7">
      <div role="status" className="flex flex-wrap justify-between gap-2 text-base text-slate-300">
        <p className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />Atualização automática a cada 30 segundos</p>
        <p>Última atualização: <strong className="text-white">{new Date(data.updatedAt).toLocaleString("pt-BR")}</strong></p>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        {cards.map(({ titulo, valor, subtitulo, Icon, cor }) => <section key={titulo} className="rounded-xl bg-slate-900 border border-slate-800 p-5 space-y-3">
          <h2 className="flex items-center justify-between gap-2 text-sm font-semibold text-slate-300">{titulo}<Icon className="h-5 w-5 shrink-0 text-blue-400" /></h2>
          <p className={`${titulo === "VALOR TOTAL" ? "text-2xl 2xl:text-3xl" : "text-4xl"} font-black tabular-nums ${cor}`}>{valor}</p>
          <p className="text-sm text-slate-400">{subtitulo}</p>
        </section>)}
      </div>
      <section>
        <div className="flex flex-wrap justify-between gap-2 mb-4">
          <h2 className="flex items-center gap-2 text-lg font-bold uppercase tracking-wider text-slate-200"><Layers className="h-5 w-5 text-blue-400" />Contas por setor</h2>
          <p className="flex items-center gap-2 text-base text-red-300"><AlertTriangle className="h-5 w-5" />Devolvidas com erro: <strong>{numero(data.devolvidasErro)}</strong></p>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
          {data.setores.map((setor, index) => <article key={setor.id} className={`rounded-xl bg-slate-900 border border-slate-800 border-t-4 ${bordas[index % bordas.length]} p-5 space-y-5`}>
            <div><p className="text-sm text-slate-400 font-semibold">SETOR {index + 1}</p><h3 className="text-lg font-bold mt-1 text-white min-h-14">{setor.nome}</h3></div>
            <div><p className="text-4xl font-black tabular-nums">{numero(setor.totalContas)}</p><p className="mt-2 text-base text-emerald-400 font-semibold">{moeda(setor.valorTotal)}</p></div>
            <div className="border-t border-slate-800 pt-3 space-y-2 text-sm text-slate-300">
              <p className="flex justify-between">Na fila <strong>{numero(setor.emFila)}</strong></p>
              <p className="flex justify-between">Em andamento <strong className="text-blue-400">{numero(setor.emAndamento)}</strong></p>
              <p className="flex justify-between">Devolvidas <strong className={setor.devolvidasErro > 0 ? "text-red-400" : "text-slate-300"}>{numero(setor.devolvidasErro)}</strong></p>
            </div>
          </article>)}
        </div>
      </section>
      <section className="space-y-4">
        <h2 className="flex items-center gap-2 text-lg font-bold uppercase tracking-wider text-slate-200"><Target className="h-5 w-5 text-emerald-400" />Progresso das metas · {data.competencia}</h2>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Meta titulo="Meta de contas faturadas" realizado={data.totalFaturadas} meta={data.metaContas} />
          <Meta titulo="Meta de valor agregado" realizado={data.valorTotal} meta={data.metaValor} financeiro />
        </div>
      </section>
    </main> : <main className="flex-1 flex items-center justify-center p-8"><div role="status" className="max-w-2xl text-center rounded-2xl bg-slate-900 border border-slate-800 p-12 space-y-4"><Tv className="mx-auto h-12 w-12 text-blue-400" /><h2 className="text-2xl font-bold">{mensagem || "Carregando indicadores..."}</h2><p className="text-lg text-slate-400">Este painel exibe somente indicadores agregados. Não é necessário fazer login.</p></div></main>}
    <footer className="border-t border-slate-800 px-8 py-4 text-base text-slate-400 flex flex-wrap justify-between gap-2"><span>Totais do escopo e da competência · não é uma amostra</span><span>Sem pacientes, contas individuais ou nomes da equipe</span></footer>
  </div>;
}
