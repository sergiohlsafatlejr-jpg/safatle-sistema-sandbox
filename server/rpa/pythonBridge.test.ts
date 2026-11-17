import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { validarUrlPortalConvenio } from "./cofreCredenciais";
import {
  ErroPythonBridgeRpa,
  criarDiretorioTemporarioPythonRpa,
  executarWorkerPythonRpa,
  extrairResultadoStdoutPython,
  limparDiretorioJobPythonRpa,
  montarAmbienteSeguroPython,
  resolverDiretorioScriptsPythonRpa,
  resolverExecutavelPythonRpa,
  resolverScriptPythonRpa,
  validarDiretorioTemporarioRpa,
} from "./pythonBridge";
import { RoboBase } from "./RoboBase";

vi.mock("../_core/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

class RoboModoHeadlessTeste extends RoboBase {
  constructor() {
    super("TesteHeadless");
  }
  async executar() {
    return {};
  }
  modo(override?: boolean) {
    return this.resolverModoHeadless(override);
  }
}

const dirsTemp: string[] = [];
const arquivosTempScripts: string[] = [];

afterEach(() => {
  for (const dir of dirsTemp.splice(0)) {
    limparDiretorioJobPythonRpa(dir);
  }
  for (const file of arquivosTempScripts.splice(0)) {
    try {
      fs.rmSync(file, { force: true });
    } catch {
      // ignora limpeza de teste
    }
  }
  vi.unstubAllEnvs();
});

describe("Cofre de domínios e ANS expandidos (Abordagem B)", () => {
  it("aceita domínios oficiais dos robôs Python (IPASGO, Bradesco/Orizon, SulAmérica e Saúde Caixa)", () => {
    expect(
      validarUrlPortalConvenio(
        "https://novowebplanipasgo.facilinformatica.com.br/GuiasTISS/Home",
        "IPASGO",
        "417548"
      )
    ).toContain("facilinformatica.com.br");

    expect(
      validarUrlPortalConvenio("https://www.ipasgosaude.com.br/", "IPASGO")
    ).toContain("ipasgosaude.com.br");

    expect(
      validarUrlPortalConvenio(
        "https://saude.sulamericaseguros.com.br/prestador/login/?accessError=2",
        "SULAMERICA",
        "000043"
      )
    ).toContain("sulamericaseguros.com.br");

    expect(
      validarUrlPortalConvenio(
        "https://rge-saude.appspot.com/rge/cockpit/cockpit.jsf",
        "SUL AMERICA",
        "006246"
      )
    ).toContain("rge-saude.appspot.com");

    expect(
      validarUrlPortalConvenio(
        "https://portalservicos.orizonbrasil.com.br/Orizon.RRG/Prestador/frmListaRecursoGlosaPrestadorRRG.aspx",
        "BRADESCO",
        "005711"
      )
    ).toContain("orizonbrasil.com.br");
  });

  it("rejeita domínios externos similares mesmo após expansão", () => {
    expect(() =>
      validarUrlPortalConvenio("https://evil.appspot.com/cockpit", "SULAMERICA")
    ).toThrow(/allowlist/i);
    expect(() =>
      validarUrlPortalConvenio("https://bradesco-phish.com.br/login", "BRADESCO")
    ).toThrow(/allowlist/i);
  });
});

describe("RoboBase.resolverModoHeadless", () => {
  it("exibe browser em desenvolvimento local e força headless em produção ou via RPA_HEADLESS", () => {
    const robo = new RoboModoHeadlessTeste();
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("RPA_HEADLESS", "");
    expect(robo.modo()).toBe(false);

    vi.stubEnv("NODE_ENV", "production");
    expect(robo.modo()).toBe(true);

    vi.stubEnv("RPA_HEADLESS", "false");
    expect(robo.modo()).toBe(false);

    vi.stubEnv("RPA_HEADLESS", "true");
    vi.stubEnv("NODE_ENV", "development");
    expect(robo.modo()).toBe(true);

    expect(robo.modo(false)).toBe(false);
    expect(robo.modo(true)).toBe(true);
  });
});

describe("pythonBridge segurança e isolamento", () => {
  it("bloqueia path traversal ou extensão inválida no scriptName", () => {
    expect(() => resolverScriptPythonRpa("../secrets.py")).toThrow(ErroPythonBridgeRpa);
    expect(() => resolverScriptPythonRpa("cmd;whoami.py")).toThrow(ErroPythonBridgeRpa);
    expect(() => resolverScriptPythonRpa("inexistente_nao_existe_123.py")).toThrow(ErroPythonBridgeRpa);
  });

  it("falha fechada se RPA_PYTHON_PATH explícito apontar para caminho inexistente", () => {
    expect(() =>
      resolverExecutavelPythonRpa(path.join(os.tmpdir(), "nao_existe_python_xyz.exe"))
    ).toThrow(/RPA_PYTHON_PATH/);
  });

  it("bloqueia outputDir fora de os.tmpdir() e rejeita arquivos escapando do namespace", () => {
    const foraTmp = path.resolve(process.cwd(), "uploads");
    expect(() => validarDiretorioTemporarioRpa(foraTmp)).toThrow(ErroPythonBridgeRpa);

    const outDir = criarDiretorioTemporarioPythonRpa("teste_bridge");
    dirsTemp.push(outDir);
    expect(() =>
      extrairResultadoStdoutPython(
        '__RPA_RESULT_BEGIN__\n{"ok":true,"status":"sucesso","arquivos":["../../etc/passwd"],"mensagem":"synthetic","evidencias":[],"itens":[],"metricas":{}}\n__RPA_RESULT_END__',
        outDir
      )
    ).toThrow(/inválido|namespace/i);
  });

  it("filtra segredos sensíveis do ambiente entregue ao processo Python", () => {
    const envSeguro = montarAmbienteSeguroPython({
      PATH: process.env.PATH,
      DATABASE_URL: "mysql://user:pass@localhost/db",
      RPA_COFRE_SECRET_KEY: "super-secret-cofre-key-123456789012",
      JWT_SECRET: "jwt-secret-value",
      PLAYWRIGHT_BROWSERS_PATH: "ms-playwright",
    } as NodeJS.ProcessEnv);

    expect(envSeguro.DATABASE_URL).toBeUndefined();
    expect(envSeguro.RPA_COFRE_SECRET_KEY).toBeUndefined();
    expect(envSeguro.JWT_SECRET).toBeUndefined();
    expect(envSeguro.PLAYWRIGHT_BROWSERS_PATH).toBe("ms-playwright");
    expect(envSeguro.PYTHONUTF8).toBe("1");
  });

  it("executa worker Python real via STDIN/STDOUT sem expor senha em argv/env e valida arquivo de saída", async () => {
    const scriptsDir = resolverDiretorioScriptsPythonRpa();
    const scriptTeste = `_tmp_bridge_test_${Date.now()}.py`;
    const scriptPath = path.join(scriptsDir, scriptTeste);
    arquivosTempScripts.push(scriptPath);

    fs.writeFileSync(
      scriptPath,
      [
        "import os, sys, rpa_runtime",
        "from pathlib import Path",
        "log = rpa_runtime.configurar_logger('test_bridge')",
        "payload = rpa_runtime.ler_payload_stdin()",
        "out = rpa_runtime.garantir_diretorio_seguro(payload['outputDir'])",
        "arq = rpa_runtime.resolver_caminho_seguro(out, 'retorno_teste.xml')",
        "arq.write_text('<ok/>', encoding='utf-8')",
        "log.info('processado com segredo mascarado')",
        "assert 'RPA_COFRE_SECRET_KEY' not in os.environ and len(sys.argv) == 1",
        "assert payload['credenciais']['login'] == 'usuario_teste'",
        "rpa_runtime.emitir_resultado({",
        "  'ok': True,",
        "  'status': 'sucesso',",
        "  'mensagem': 'Worker sintético OK',",
        "  'arquivos': [arq.name],",
        "  'evidencias': [],",
        "  'itens': [{'temCofreEnv': 'RPA_COFRE_SECRET_KEY' in os.environ, 'argvLen': len(sys.argv)}],",
        "  'metricas': {'loginRecebido': payload['credenciais']['login']}",
        "})",
      ].join("\n"),
      "utf8"
    );

    vi.stubEnv("RPA_COFRE_SECRET_KEY", "12345678901234567890123456789012");

    const res = await executarWorkerPythonRpa({
      scriptName: scriptTeste,
      timeoutMs: 15_000,
      payload: {
        operacao: "TESTE_BRIDGE",
        credenciais: {
          url: "https://wwws.bradescosaude.com.br/",
          login: "usuario_teste",
          senha: "senha_super_secreta_nao_vazar",
        },
        parametros: { competencia: "10/2026" },
      },
    });
    dirsTemp.push(res.outputDir);

    expect(res.ok).toBe(true);
    expect(res.status).toBe("sucesso");
    expect(res.arquivos).toEqual(["retorno_teste.xml"]);
    expect(fs.readFileSync(res.arquivosCaminhos[0], "utf8")).toBe("<ok/>");
    expect(res.itens).toEqual([]);
    expect(res.metricas).toEqual({});
    expect(JSON.stringify(res)).not.toContain("usuario_teste");
  });

  it("rejeita correlationId divergente, cancela via AbortSignal e sanitiza mensagens de erro", async () => {
    const scriptsDir = resolverDiretorioScriptsPythonRpa();
    const scriptCorr = `_tmp_corr_${Date.now()}.py`;
    const scriptAbort = `_tmp_abort_${Date.now()}.py`;
    arquivosTempScripts.push(path.join(scriptsDir, scriptCorr), path.join(scriptsDir, scriptAbort));

    fs.writeFileSync(
      path.join(scriptsDir, scriptCorr),
      [
        "import rpa_runtime",
        "payload = rpa_runtime.ler_payload_stdin()",
        "rpa_runtime.emitir_resultado({",
        "  'correlationId': 'correlacao-errada',",
        "  'ok': False,",
        "  'status': 'erro',",
        "  'mensagem': 'Falha em C:\\segredo\\arquivo.py?token=abc',",
        "  'arquivos': [], 'evidencias': [], 'itens': [], 'metricas': {}",
        "})",
      ].join("\n"),
      "utf8"
    );

    await expect(
      executarWorkerPythonRpa({
        scriptName: scriptCorr,
        timeoutMs: 15_000,
        payload: {
          correlationId: "cid-esperado-123",
          operacao: "TESTE_CORR",
          credenciais: {
            url: "https://wwws.bradescosaude.com.br/",
            login: "12345678000199",
            senha: "segredo-login-123",
          },
        },
      })
    ).rejects.toThrow(/Correlação/i);

    fs.writeFileSync(
      path.join(scriptsDir, scriptAbort),
      [
        "import time, rpa_runtime",
        "rpa_runtime.ler_payload_stdin()",
        "time.sleep(10)",
      ].join("\n"),
      "utf8"
    );

    const ac = new AbortController();
    setTimeout(() => ac.abort(), 150);
    await expect(
      executarWorkerPythonRpa({
        scriptName: scriptAbort,
        timeoutMs: 15_000,
        signal: ac.signal,
        payload: {
          operacao: "TESTE_ABORT",
          credenciais: {
            url: "https://wwws.bradescosaude.com.br/",
            login: "usuario",
            senha: "senha",
          },
        },
      })
    ).rejects.toThrow(/cancelada|esgotado/i);

    const outDir = criarDiretorioTemporarioPythonRpa("teste_sanit");
    dirsTemp.push(outDir);
    const parsedErr = extrairResultadoStdoutPython(
      '__RPA_RESULT_BEGIN__\n{"correlationId":"cid-1","ok":false,"status":"erro","mensagem":"Erro Traceback em C:\\\\Users\\\\app\\\\secret.txt https://portal.bradescosaude.com.br/dl?token=xyz CPF 11122233344 senha123","arquivos":[],"evidencias":[],"itens":[],"metricas":{}}\n__RPA_RESULT_END__',
      outDir,
      "cid-1",
      ["senha123", "11122233344"]
    );
    expect(parsedErr.mensagem).not.toContain("token=xyz");
    expect(parsedErr.mensagem).not.toContain("11122233344");
    expect(parsedErr.mensagem).not.toContain("senha123");
    expect(parsedErr.mensagem).toBe("Falha na execução do worker RPA.");
  });

  it("rpa_runtime.py bloqueia ZipSlip, symlinks, extensao invalida, ZipBomb, SSRF e frames externos antes de credenciais", async () => {
    const scriptsDir = resolverDiretorioScriptsPythonRpa();
    const scriptSec = `_tmp_py_sec_${Date.now()}.py`;
    arquivosTempScripts.push(path.join(scriptsDir, scriptSec));

    fs.writeFileSync(
      path.join(scriptsDir, scriptSec),
      [
        "import io, stat, zipfile",
        "from pathlib import Path",
        "import rpa_runtime",
        "payload = rpa_runtime.ler_payload_stdin()",
        "out = rpa_runtime.garantir_diretorio_seguro(payload['outputDir'])",
        "hosts = rpa_runtime.resolver_hosts_permitidos('BRADESCO')",
        "# 1. SSRF / Allowlist",
        "def chk_err(fn):",
        "    try:",
        "        fn()",
        "        raise AssertionError('Esperava ValueError')",
        "    except ValueError:",
        "        pass",
        "chk_err(lambda: rpa_runtime.validar_url_destino_portal('http://wwws.bradescosaude.com.br/a', hosts, verificar_dns=False))",
        "chk_err(lambda: rpa_runtime.validar_url_destino_portal('https://user:pass@wwws.bradescosaude.com.br/', hosts, verificar_dns=False))",
        "chk_err(lambda: rpa_runtime.validar_url_destino_portal('https://127.0.0.1/', hosts, verificar_dns=False))",
        "chk_err(lambda: rpa_runtime.validar_url_destino_portal('https://evil.example.com/', hosts, verificar_dns=False))",
        "chk_err(lambda: rpa_runtime.validar_url_destino_portal('https://wwws.bradescosaude.com.br/', hosts, verificar_dns=True, resolver_dns=lambda _h: ['10.0.0.1']))",
        "chk_err(lambda: rpa_runtime.validar_url_destino_portal('https://wwws.bradescosaude.com.br/', hosts, verificar_dns=True, resolver_dns=lambda _h: ['100.64.0.5']))",
        "assert rpa_runtime.validar_url_destino_portal('https://wwws.bradescosaude.com.br/login', hosts, verificar_dns=True, resolver_dns=lambda _h: ['200.155.80.1'])",
        "# 2. Validacao de frames e form action antes de credenciais",
        "class FakeFrame:",
        "    def __init__(self, url): self.url = url",
        "class FakePage:",
        "    def __init__(self, url, frames): self.url, self.frames = url, frames",
        "chk_err(lambda: rpa_runtime.validar_contexto_antes_de_credenciais(FakePage('https://wwws.bradescosaude.com.br/', [FakeFrame('https://evil.com/phish')]), hosts, verificar_dns=False))",
        "chk_err(lambda: rpa_runtime.validar_contexto_antes_de_credenciais(FakePage('https://wwws.bradescosaude.com.br/', [FakeFrame('about:blank')]), hosts, form_action='https://evil.com/post', verificar_dns=False))",
        "rpa_runtime.validar_contexto_antes_de_credenciais(FakePage('https://wwws.bradescosaude.com.br/', [FakeFrame('chrome-error://chromewebdata/')]), hosts, form_action='/PCBS/login.do', verificar_dns=False)",
        "# 3. ZipSlip",
        "z_slip = out / 'slip.zip'",
        "with zipfile.ZipFile(z_slip, 'w') as zf:",
        "    zf.writestr('../escape.xml', '<ok/>')",
        "chk_err(lambda: rpa_runtime.extrair_zip_seguro(z_slip, out, 'p'))",
        "# 4. Symlink",
        "z_sym = out / 'sym.zip'",
        "with zipfile.ZipFile(z_sym, 'w') as zf:",
        "    zi = zipfile.ZipInfo('link.xml')",
        "    zi.create_system = 3",
        "    zi.external_attr = (stat.S_IFLNK | 0o777) << 16",
        "    zf.writestr(zi, '/etc/passwd')",
        "chk_err(lambda: rpa_runtime.extrair_zip_seguro(z_sym, out, 'p'))",
        "# 5. Extensao nao permitida",
        "z_ext = out / 'badext.zip'",
        "with zipfile.ZipFile(z_ext, 'w') as zf:",
        "    zf.writestr('payload.html', '<html></html>')",
        "chk_err(lambda: rpa_runtime.extrair_zip_seguro(z_ext, out, 'p'))",
        "# 6. ZipBomb (ratio / total)",
        "z_bomb = out / 'bomb.zip'",
        "with zipfile.ZipFile(z_bomb, 'w', compression=zipfile.ZIP_DEFLATED) as zf:",
        "    zf.writestr('huge.xml', b'A' * (3 * 1024 * 1024))",
        "chk_err(lambda: rpa_runtime.extrair_zip_seguro(z_bomb, out, 'p', max_ratio=50))",
        "assert list(out.iterdir()) == [], f'Arquivos residuais encontrados: {list(out.iterdir())}'",
        "rpa_runtime.emitir_resultado({",
        "  'correlationId': payload.get('correlationId'),",
        "  'ok': True, 'status': 'sucesso', 'mensagem': 'Python security OK',",
        "  'arquivos': [], 'evidencias': [], 'itens': [], 'metricas': {'verificacoes': 6}",
        "})",
      ].join("\n"),
      "utf8"
    );

    const res = await executarWorkerPythonRpa({
      scriptName: scriptSec,
      timeoutMs: 15_000,
      payload: {
        correlationId: "cid-sec-01",
        operacao: "TESTE_PY_SEC",
        credenciais: {
          url: "https://wwws.bradescosaude.com.br/",
          login: "u",
          senha: "s",
        },
      },
    });
    dirsTemp.push(res.outputDir);
    expect(res.ok).toBe(true);
    expect(res.metricas).toEqual({});
  });
});
