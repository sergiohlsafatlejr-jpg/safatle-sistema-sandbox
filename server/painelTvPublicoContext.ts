const PROCEDURE_TV_PUBLICA = "fabricaPainelTvPublico.consultarIndicadores";

/** O contexto da TV é anônimo mesmo se o aparelho enviar um cookie de sessão.
 * Um batch misto também fica anônimo: operações protegidas não ganham identidade
 * e não há escrita incidental de lastSignedIn antes da validação do link. */
export function contemConsultaPublicaTv(path: unknown): boolean {
  if (typeof path !== "string") return false;
  try {
    const pathname = decodeURIComponent(path.split("?", 1)[0]);
    // O adaptador Express tRPC resolve o segmento após a última barra.
    // A exceção precisa cobrir a mesma operação, mesmo com prefixo adicional.
    const procedures = pathname.slice(pathname.lastIndexOf("/") + 1).split(",");
    return procedures.includes(PROCEDURE_TV_PUBLICA);
  } catch {
    return false;
  }
}
