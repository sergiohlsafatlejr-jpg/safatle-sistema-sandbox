import { describe, expect, it } from "vitest";
import {
  UniversalVaultError,
  decryptUniversalPayload,
  encryptUniversalPayload,
  universalVaultKeyAvailable,
} from "./integradorUniversalVault";
import {
  compilarQueryUniversal,
  extrairParametrosNomeados,
  validarConfigRedeUniversal,
} from "./integradorUniversalConnector";
import {
  TEMPLATES_SQL_ERP,
  montarCronUtcUniversal,
  nomeTabelaBiFisica,
} from "../shared/integradorUniversal";

const TEST_KEY = "a".repeat(64);
const TEST_ENV = { EASYLOCAL_CONNECTION_ENCRYPTION_KEY: TEST_KEY } as NodeJS.ProcessEnv;

describe("Integrador Universal — Cofre AES-256-GCM", () => {
  it("cifra e decifra credenciais com integridade autenticada", () => {
    expect(universalVaultKeyAvailable(TEST_ENV)).toBe(true);
    expect(universalVaultKeyAvailable({} as NodeJS.ProcessEnv)).toBe(false);

    const original = {
      host: "10.20.30.40",
      porta: 5432,
      banco: "warleine_hup",
      usuario: "leitura",
      password: "segredo-super-forte",
    };
    const envelope = encryptUniversalPayload(original, TEST_ENV);
    expect(envelope).not.toContain("segredo-super-forte");
    expect(envelope).not.toContain("10.20.30.40");

    const decoded = decryptUniversalPayload<typeof original>(envelope, TEST_ENV);
    expect(decoded).toEqual(original);
  });

  it("rejeita envelope adulterado ou chave ausente", () => {
    const envelope = encryptUniversalPayload({ ok: true }, TEST_ENV);
    const parsed = JSON.parse(envelope);
    parsed.ciphertext = parsed.ciphertext.slice(0, -2) + "AA";
    expect(() =>
      decryptUniversalPayload(JSON.stringify(parsed), TEST_ENV)
    ).toThrow(UniversalVaultError);
    expect(() =>
      decryptUniversalPayload(envelope, {} as NodeJS.ProcessEnv)
    ).toThrow(UniversalVaultError);
  });
});

describe("Integrador Universal — Validação de Rede e Perfis TLS", () => {
  const base = {
    tipo: "postgresql" as const,
    host: "192.168.10.50",
    port: 5432,
    database: "hup",
    user: "ro",
    password: "123",
    perfilTls: "rede_privada" as const,
  };

  it("permite IP literal no perfil rede_privada (allowlist/VPN)", () => {
    expect(() => validarConfigRedeUniversal(base)).not.toThrow();
  });

  it("bloqueia IP literal nos perfis TLS com verificação de certificado", () => {
    expect(() =>
      validarConfigRedeUniversal({ ...base, perfilTls: "sistema" })
    ).toThrow(/DNS/i);
    expect(() =>
      validarConfigRedeUniversal({
        ...base,
        perfilTls: "ca_privada",
        caCertPem: "-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----",
      })
    ).toThrow(/DNS/i);
  });

  it("permite DNS válido com TLS sistema e exige PEM válido em ca_privada", () => {
    expect(() =>
      validarConfigRedeUniversal({
        ...base,
        host: "db.hospitalurologico.com.br",
        perfilTls: "sistema",
      })
    ).not.toThrow();
    expect(() =>
      validarConfigRedeUniversal({
        ...base,
        host: "db.hospitalurologico.com.br",
        perfilTls: "ca_privada",
        caCertPem: "invalido",
      })
    ).toThrow(/PEM/i);
  });
});

describe("Integrador Universal — Compilação Segura de Queries Parametrizadas", () => {
  it("extrai parâmetros nomeados ignorando casts PostgreSQL (::text) e literais", () => {
    const sql = `
      SELECT numconta, ':nao_eh_param' AS literal
      FROM raw_geral.hup_faturado_recebido
      WHERE numconta::text = :numero_conta
        AND estabelecimentos_id = :estabelecimento_id
    `;
    expect(extrairParametrosNomeados(sql)).toEqual([
      "numero_conta",
      "estabelecimento_id",
    ]);
  });

  it("compila binds nativos por dialeto (PostgreSQL, MySQL, SQL Server, Oracle)", () => {
    const sql = "SELECT numconta FROM contas WHERE numconta = :numero_conta";
    const pg = compilarQueryUniversal(sql, { numero_conta: "12345" }, "postgresql");
    expect(pg.sqlDialeto).toContain("$1");
    expect(pg.values).toEqual(["12345"]);

    const my = compilarQueryUniversal(sql, { numero_conta: "12345" }, "mysql");
    expect(my.sqlDialeto).toContain("?");
    expect(my.values).toEqual(["12345"]);

    const ms = compilarQueryUniversal(sql, { numero_conta: "12345" }, "sqlserver");
    expect(ms.sqlDialeto).toContain("@p1");
    expect(ms.values).toEqual(["12345"]);

    const ora = compilarQueryUniversal(sql, { numero_conta: "12345" }, "oracle");
    expect(ora.sqlDialeto).toContain(":1");
    expect(ora.values).toEqual(["12345"]);
  });

  it("bloqueia DML, DDL e múltiplos statements", () => {
    expect(() =>
      compilarQueryUniversal("DELETE FROM contas WHERE id = :id", { id: "1" }, "postgresql")
    ).toThrow();
    expect(() =>
      compilarQueryUniversal("UPDATE contas SET x = 1", {}, "postgresql")
    ).toThrow();
    expect(() =>
      compilarQueryUniversal("SELECT 1; DROP TABLE contas", {}, "postgresql")
    ).toThrow();
  });

  it("valida todos os templates prontos de ERP", () => {
    for (const tpl of TEMPLATES_SQL_ERP) {
      const params: Record<string, string> = {};
      for (const p of extrairParametrosNomeados(tpl.querySql)) {
        params[p] = "123";
      }
      expect(() =>
        compilarQueryUniversal(tpl.querySql, params, tpl.tipoBanco)
      ).not.toThrow();
    }
  });
});

describe("Integrador Universal — Agendamento UTC e Tabelas BI", () => {
  it("converte horário de Brasília para cron UTC de 6 campos", () => {
    expect(montarCronUtcUniversal("diario", "07:00")).toBe("0 0 10 * * *");
    expect(montarCronUtcUniversal("diario", "22:30")).toBe("0 30 1 * * *");
    expect(montarCronUtcUniversal("15min")).toBe("0 */15 * * * *");
    expect(montarCronUtcUniversal("1hora")).toBe("0 0 * * * *");
  });

  it("gera nome físico seguro para tabela BI multiestabelecimento", () => {
    expect(nomeTabelaBiFisica(1260036, "Faturamento Mensal!")).toBe(
      "integ_bi_1260036_faturamento_mensal"
    );
  });
});
