export type IdentidadeRecepcao = {
  hospitalId: string;
  numeroContaHospital: string;
  numeroGuia: string;
  numeroAtendimento: string;
  nomePaciente: string;
  convenioId: string;
  convenioNome: string;
  tipoAtendimento: string;
  dataEntrada: string;
  dataAlta: string;
  dataRecebimento: string;
};

/** Identidade volátil do formulário; nunca persiste dados no navegador. */
export function identidadeBuscaRecepcao(dados: IdentidadeRecepcao): string {
  return JSON.stringify([
    dados.hospitalId, dados.numeroContaHospital, dados.numeroGuia,
    dados.numeroAtendimento, dados.nomePaciente, dados.convenioId,
    dados.convenioNome, dados.tipoAtendimento, dados.dataEntrada,
    dados.dataAlta, dados.dataRecebimento,
  ]);
}

type PreviewRecepcao = {
  encontrada?: boolean;
  cabecalho?: { numeroContaHospital?: string | null } | null;
  itensInfo?: { possuiItensBaixados?: boolean } | null;
};

/** Número/guia por si só nunca autoriza acesso remoto no cadastro manual. */
export function podeImportarItensBuscaRecepcao(
  autorizado: boolean,
  preview: PreviewRecepcao | null,
  identidadePreview: string | null,
  identidadeAtual: string,
): boolean {
  return autorizado === true && preview?.encontrada === true &&
    Boolean(preview.cabecalho?.numeroContaHospital?.trim()) &&
    preview.itensInfo?.possuiItensBaixados === true &&
    identidadePreview !== null && identidadePreview === identidadeAtual;
}
