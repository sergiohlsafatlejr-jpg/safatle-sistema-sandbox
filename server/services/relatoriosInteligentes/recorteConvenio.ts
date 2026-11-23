/** Recorte textual legado, uniforme em âncora/KPIs/drivers. Não é RBAC contratual. */
export function recorteConvenioDemonstrativo(convenio?: string): string {
  return convenio
    ? " AND EXISTS (SELECT 1 FROM convenios rc WHERE rc.id = d.convenio_id AND TRIM(COALESCE(rc.nome, '')) = TRIM(?))"
    : "";
}

export function recorteConvenioExcel(convenio?: string): string {
  return convenio ? " AND TRIM(COALESCE(re.convenio, '')) = TRIM(?)" : "";
}
