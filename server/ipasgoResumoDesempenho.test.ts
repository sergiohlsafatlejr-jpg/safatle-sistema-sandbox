import { describe, expect, it } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { ipasgoAcima800Sql } from "./fabricaAuditoriaExternaAmbulatorial";

const dialect = new MySqlDialect();
const render = (alias: string) => dialect.sqlToQuery(ipasgoAcima800Sql(alias)).sql;

describe("ipasgoAcima800Sql — desempenho do resumo de setores", () => {
  it("resolve identidade por joins agregados não correlacionados, sem EXISTS por conta", () => {
    const q = render("fabrica_contas");
    const inicioDerivada = q.indexOf("IN (\n      SELECT ipx.convenio_id");
    expect(inicioDerivada).toBeGreaterThan(0);
    const derivada = q.slice(inicioDerivada);
    expect(derivada).not.toContain("fabrica_contas.convenio_id");
    expect(derivada).not.toContain("fabrica_contas.hospital_estabelecimento_id");
    expect(derivada).not.toMatch(/\bEXISTS\b/);
    expect(derivada).toContain("ai.id = ipx.convenio_id");
    expect(derivada).toContain("loc.estabelecimentoId = ipx.hospital_estabelecimento_id");
  });
  it("preserva limite estrito, valor final zero, tipos e convênio nulo falso (inclusive NOT)", () => {
    const q = render("fc");
    expect(q).toContain("fc.tipo_atendimento IN ('ambulatorio_sadt', 'pronto_socorro')");
    expect(q).toContain("COALESCE(fc.valor_faturado_final, fc.valor_faturado_inicial) > 800");
    expect(q).toContain("AND fc.convenio_id IS NOT NULL");
    expect(q).toContain("(fc.convenio_id, fc.hospital_estabelecimento_id) IN (");
    expect(q).toContain("ai.estabelecimentoId IS NULL OR ai.estabelecimentoId = ipx.hospital_estabelecimento_id");
    expect(q).not.toMatch(/\bfc\.(?!tipo_atendimento|valor_faturado|convenio_id|hospital_estabelecimento_id)/);
  });
  it("local ativa mesmo vazia suprime global e conflitos efetivos bloqueiam identidade", () => {
    const q = render("fc");
    expect(q).toContain("WHERE ativo <> 'nao' AND estabelecimentoId IS NOT NULL GROUP BY convenioId, estabelecimentoId");
    expect(q).toContain("cr.estabelecimentoId IS NULL AND loc.quantidade IS NULL");
    expect(q).toContain("TRIM(COALESCE(cr.registroAns, '')) <> ''");
    expect(q).toContain("AND TRIM(LEADING '0' FROM TRIM(cr.registroAns)) <> '417548' THEN 1 ELSE 0 END) = 0");
  });
  it("não usa parâmetros dinâmicos (texto estável para cache de plano)", () => {
    expect(dialect.sqlToQuery(ipasgoAcima800Sql("fc")).params).toEqual([]);
  });
});
