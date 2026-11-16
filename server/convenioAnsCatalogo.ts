/**
 * Catálogo canônico de Registro ANS -> nomes/aliases normalizados das principais operadoras.
 * Utilizado exclusivamente como fallback quando o cadastro do convênio ou credencial ainda
 * não possui `registro_ans` preenchido no banco.
 */
export const MAPA_REGISTRO_ANS_OPERADORAS: Readonly<Record<string, readonly string[]>> = {
  "382876": ["UNIMED GOIANIA", "UNIMED"],
  "005711": ["BRADESCO SAUDE", "BRADESCO"],
  "006246": ["SULAMERICA SAUDE", "SUL AMERICA SAUDE", "SULAMERICA", "SUL AMERICA"],
  "000043": ["SULAMERICA SAUDE", "SUL AMERICA SAUDE", "SULAMERICA", "SUL AMERICA"],
  "326305": ["AMIL", "AMIL SAUDE", "AMIL ASSISTENCIA MEDICA"],
  "346659": ["CASSI"],
  "312924": ["SAUDE CAIXA", "CAIXA ECONOMICA", "CAIXA"],
  "417548": ["IPASGO SAUDE", "IPASGO"],
  "000000": ["IPASGO SAUDE", "IPASGO"],
  "323080": ["GEAP SAUDE", "GEAP"],
};

export function normalizarTextoConvenio(valor?: string | null): string {
  return String(valor || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function registrosAnsEquivalentes(ansA?: string | null, ansB?: string | null): boolean {
  const a = String(ansA || "").trim();
  const b = String(ansB || "").trim();
  if (!a || !b) return false;
  if (a === b) return true;
  const aDig = a.replace(/\D/g, "");
  const bDig = b.replace(/\D/g, "");
  if (!aDig || !bDig) return false;
  if (aDig === bDig) return true;
  const aSemZeros = aDig.replace(/^0+/, "");
  const bSemZeros = bDig.replace(/^0+/, "");
  return Boolean(aSemZeros && bSemZeros && aSemZeros === bSemZeros);
}

export function buscarAliasesOperadoraPorRegistroAns(registroAns?: string | null): readonly string[] {
  const digitos = String(registroAns || "").replace(/\D/g, "");
  if (!digitos) return [];
  const candidatosChave = [
    digitos,
    digitos.length <= 6 ? digitos.padStart(6, "0") : digitos,
    digitos.replace(/^0+/, ""),
  ].filter(Boolean);

  for (const chave of candidatosChave) {
    const aliases = MAPA_REGISTRO_ANS_OPERADORAS[chave];
    if (aliases) return aliases;
  }
  return [];
}

export function nomeContemExpressaoExata(nomeNormalizado: string, expressao: string): boolean {
  if (!nomeNormalizado || !expressao) return false;
  return nomeNormalizado === expressao || ` ${nomeNormalizado} `.includes(` ${expressao} `);
}
