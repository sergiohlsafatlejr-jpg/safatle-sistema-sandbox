import { useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import PainelTvPublicoView from "@/components/faturamento/PainelTvPublicoView";
import { iniciarPollingPainelTv, parsePainelTvHash, type EstadoPainelTvPublico, type PainelTvPublicoIndicadores } from "@/lib/painelTvPublico";

function IndicadoresPorChave({ token }: { token: string }) {
  const utils = trpc.useUtils();
  const client = useRef(utils.client);
  client.current = utils.client;
  const [resultado, setResultado] = useState<{ data: PainelTvPublicoIndicadores | null; estado: EstadoPainelTvPublico }>({ data: null, estado: "carregando" });
  useEffect(() => iniciarPollingPainelTv(
    signal => client.current.fabricaPainelTvPublico.consultarIndicadores.mutate({ token }, { signal }),
    (data, estado) => setResultado({ data, estado }),
  ), [token]);
  const mensagem = resultado.estado === "invalido" ? "Link inválido ou expirado. Solicite um novo link ao administrador."
    : resultado.estado === "indisponivel" ? "Dados indisponíveis, tentando novamente"
    : "Carregando indicadores...";
  return <PainelTvPublicoView data={resultado.data} mensagem={mensagem} />;
}

/** Intencionalmente fora de App/EstabelecimentoProvider/useAuth/DashboardLayout. */
export default function PainelTvPublico() {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const lerHash = () => setHash(window.location.hash);
    window.addEventListener("hashchange", lerHash);
    return () => window.removeEventListener("hashchange", lerHash);
  }, []);
  useEffect(() => {
    const tituloAnterior = document.title;
    document.title = "Painel TV · Safatle";
    const restaurar = ["referrer", "robots"].map(nome => {
      const existente = document.head.querySelector<HTMLMetaElement>(`meta[name="${nome}"]`);
      const elemento = existente || document.createElement("meta");
      const anterior = existente?.getAttribute("content") ?? null;
      elemento.name = nome;
      elemento.content = nome === "referrer" ? "no-referrer" : "noindex,nofollow";
      if (!existente) document.head.appendChild(elemento);
      return () => {
        if (!existente) elemento.remove();
        else if (anterior === null) elemento.removeAttribute("content");
        else elemento.setAttribute("content", anterior);
      };
    });
    return () => { restaurar.forEach(fn => fn()); document.title = tituloAnterior; };
  }, []);
  const chave = parsePainelTvHash(hash);
  if (!chave.token) return <PainelTvPublicoView data={null} mensagem={chave.estado === "ausente"
    ? "Abra o link completo fornecido pelo administrador do hospital."
    : "Link inválido ou incompleto. Solicite um novo link ao administrador."} />;
  // key desmonta antes de publicar dados de outra chave, inclusive erros tardios.
  return <IndicadoresPorChave key={chave.token} token={chave.token} />;
}
