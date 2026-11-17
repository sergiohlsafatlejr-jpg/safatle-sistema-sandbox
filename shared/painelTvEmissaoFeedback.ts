// Whitelist compartilhada: nunca inserir exceção, SQL, token, IDs ou segredo.
export const MENSAGENS_EMISSAO_TV = {
  TV_CONFIGURACAO_INVALIDA: "A configuração de segurança da TV neste ambiente está ausente ou abaixo do mínimo exigido. O responsável deve conferir o JWT_SECRET no painel seguro. Não envie nem altere a chave por este aviso. [TV_CONFIGURACAO_INVALIDA]",
  TV_ENTRADA_INVALIDA: "O escopo ou a competência não são válidos para emitir o link. Confira os filtros da TV. [TV_ENTRADA_INVALIDA]",
  TV_ACESSO_NEGADO: "Não foi possível autorizar a emissão para o escopo selecionado. Confirme o acesso administrativo à central e aos hospitais ativos. [TV_ACESSO_NEGADO]",
  TV_VALIDACAO_INDISPONIVEL: "Não foi possível validar a emissão neste momento. O responsável deve verificar a disponibilidade do serviço, sem alterar permissões ou chaves. [TV_VALIDACAO_INDISPONIVEL]",
  TV_EMISSAO_INDISPONIVEL: "O link não foi criado por uma falha no serviço de emissão. Informe este código ao responsável. [TV_EMISSAO_INDISPONIVEL]",
} as const;
export type CodigoEmissaoTv = keyof typeof MENSAGENS_EMISSAO_TV;
export const MENSAGEM_EMISSAO_TV_GENERICA = "Não foi possível emitir o link da TV para o hospital informado.";

export function codigoMensagemEmissaoTv(message: unknown): CodigoEmissaoTv | null {
  if (typeof message !== "string") return null;
  for (const codigo of Object.keys(MENSAGENS_EMISSAO_TV) as CodigoEmissaoTv[]) {
    if (message === MENSAGENS_EMISSAO_TV[codigo]) return codigo;
  }
  return null;
}

export function feedbackErroEmissaoTv(error: unknown): string {
  if (error && typeof error === "object") {
    const e = error as { message?: unknown; data?: { code?: unknown } };
    // Só mensagens exatas conhecidas do endpoint; nunca mostrar e.message bruto.
    const codigo = codigoMensagemEmissaoTv(e.message);
    if (e.data?.code === "FORBIDDEN" && codigo) return MENSAGENS_EMISSAO_TV[codigo];
    if (e.data?.code === "UNAUTHORIZED" || (e.data?.code === "FORBIDDEN" && e.message !== MENSAGEM_EMISSAO_TV_GENERICA)) {
      return "A sessão atual não permite emitir links da TV. Confirme que está conectado como administrador. [TV_SESSAO_OU_ACESSO]";
    }
    if (e.data?.code === "BAD_REQUEST") return MENSAGENS_EMISSAO_TV.TV_ENTRADA_INVALIDA;
  }
  return "Não foi possível gerar o link. Tente novamente. [TV_FALHA_NAO_IDENTIFICADA]";
}
