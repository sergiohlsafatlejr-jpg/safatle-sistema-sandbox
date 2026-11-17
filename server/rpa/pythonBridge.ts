import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { logger } from "../_core/logger";
import { parseRetornoRecursoTissXml } from "../retornosRecursosParser";
import { RETORNO_XML_MAX_BYTES } from "../../shared/retornosRecursos";

const RESULT_BEGIN = "__RPA_RESULT_BEGIN__";
const RESULT_END = "__RPA_RESULT_END__";
const PADRAO_NOME_SCRIPT = /^[a-z0-9_]+\.py$/;
const PADRAO_NOME_ARQUIVO_SEGURO = /^[A-Za-z0-9._-]+$/;

const TIMEOUT_PADRAO_MS = 5 * 60_000;
const MAX_STDOUT_BYTES = 2 * 1024 * 1024;
const MAX_STDERR_BYTES = 512 * 1024;

const ENV_ALLOWLIST_COMUM = [
  "PATH",
  "LANG",
  "LC_ALL",
  "PLAYWRIGHT_BROWSERS_PATH",
  "RPA_HEADLESS",
  "NODE_ENV",
] as const;

const ENV_ALLOWLIST_WINDOWS = [
  "SYSTEMROOT",
  "SystemRoot",
  "COMSPEC",
  "ComSpec",
  "WINDIR",
  "TEMP",
  "TMP",
  "LOCALAPPDATA",
  "USERPROFILE",
  "APPDATA",
  "HOMEDRIVE",
  "HOMEPATH",
] as const;

const ENV_ALLOWLIST_POSIX = [
  "HOME",
  "TMPDIR",
  "DISPLAY",
  "XAUTHORITY",
  "DBUS_SESSION_BUS_ADDRESS",
] as const;

export type CodigoErroPythonBridgeRpa =
  | "PYTHON_INDISPONIVEL"
  | "SCRIPT_INVALIDO"
  | "DIRETORIO_INVALIDO"
  | "TEMPO_ESGOTADO"
  | "LIMITE_SAIDA"
  | "SAIDA_INVALIDA"
  | "EXECUCAO_FALHOU";

export class ErroPythonBridgeRpa extends Error {
  constructor(
    public readonly codigo: CodigoErroPythonBridgeRpa,
    mensagem: string
  ) {
    super(mensagem);
    this.name = "ErroPythonBridgeRpa";
  }
}

export interface PayloadWorkerPythonRpa {
  correlationId?: string;
  operacao?: string;
  credenciais: {
    url: string;
    login?: string;
    senha?: string;
    codigoPrestadorOperadora?: string | null;
    registroAns?: string | null;
    estabelecimentoId?: number | null;
    convenioId?: number | null;
    parametrosExtras?: Record<string, unknown> | null;
  };
  parametros?: Record<string, unknown>;
  outputDir: string;
  headless: boolean;
}

export interface ResultadoWorkerPythonRpa {
  correlationId?: string;
  ok: boolean;
  status: "sucesso" | "login_falhou" | "captcha" | "sem_dados" | "erro";
  mensagem: string;
  arquivos: string[];
  arquivosCaminhos: string[];
  evidencias: string[];
  evidenciasCaminhos: string[];
  itens: Array<Record<string, unknown>>;
  metricas: Record<string, unknown>;
}

export interface OpcoesExecucaoPythonRpa {
  scriptName: string;
  payload: Omit<PayloadWorkerPythonRpa, "outputDir" | "headless"> & {
    outputDir?: string;
    headless?: boolean;
  };
  timeoutMs?: number;
  maxStdoutBytes?: number;
  maxStderrBytes?: number;
  signal?: AbortSignal;
  pythonPath?: string;
}

/**
 * Localiza o diretório oficial `server/rpa/python` tanto em dev (tsx/vitest) quanto em build bundled.
 */
export function resolverDiretorioScriptsPythonRpa(cwd: string = process.cwd()): string {
  const candidatos = [
    fileURLToPath(new URL("./python", import.meta.url)),
    path.resolve(cwd, "server", "rpa", "python"),
  ];
  for (const dir of candidatos) {
    if (fs.existsSync(dir) && fs.lstatSync(dir).isDirectory()) {
      return fs.realpathSync(dir);
    }
  }
  throw new ErroPythonBridgeRpa(
    "SCRIPT_INVALIDO",
    "Diretório de scripts Python RPA não encontrado."
  );
}

/**
 * Resolve e valida contenção estrita do script Python permitido dentro de `server/rpa/python`.
 */
export function resolverScriptPythonRpa(
  scriptName: string,
  cwd: string = process.cwd()
): string {
  const limpo = String(scriptName ?? "").trim();
  if (!PADRAO_NOME_SCRIPT.test(limpo)) {
    throw new ErroPythonBridgeRpa(
      "SCRIPT_INVALIDO",
      "Nome de script Python RPA inválido."
    );
  }
  const raizScripts = resolverDiretorioScriptsPythonRpa(cwd);
  const candidato = path.resolve(raizScripts, limpo);
  if (
    !candidato.startsWith(`${raizScripts}${path.sep}`) ||
    !fs.existsSync(candidato) ||
    !fs.lstatSync(candidato).isFile()
  ) {
    throw new ErroPythonBridgeRpa(
      "SCRIPT_INVALIDO",
      `Script Python RPA "${limpo}" não encontrado ou fora da pasta permitida.`
    );
  }
  const realScript = fs.realpathSync(candidato);
  if (!realScript.startsWith(`${raizScripts}${path.sep}`)) {
    throw new ErroPythonBridgeRpa(
      "SCRIPT_INVALIDO",
      "Script Python RPA aponta para fora da pasta permitida."
    );
  }
  return realScript;
}

/**
 * Descobre o executável Python com Playwright sem usar shell:
 * 1) `pythonPath` explícito ou `RPA_PYTHON_PATH` (falha fechada se configurado e inexistente)
 * 2) `.venv` / `venv` no projeto
 * 3) Venv local Windows `../Automacao Sergio/venv/Scripts/python.exe` (ambiente local)
 * 4) `python3` / `python` do sistema
 */
export function resolverExecutavelPythonRpa(
  explicitPath?: string,
  opts?: { platform?: NodeJS.Platform; cwd?: string; env?: NodeJS.ProcessEnv }
): string {
  const platform = opts?.platform ?? process.platform;
  const cwd = opts?.cwd ?? process.cwd();
  const env = opts?.env ?? process.env;

  const override = explicitPath?.trim() || env.RPA_PYTHON_PATH?.trim();
  if (override) {
    const resolved = path.resolve(override);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      throw new ErroPythonBridgeRpa(
        "PYTHON_INDISPONIVEL",
        "Executável Python configurado em RPA_PYTHON_PATH não foi encontrado."
      );
    }
    return resolved;
  }

  const candidatos =
    platform === "win32"
      ? [
          path.resolve(cwd, ".venv", "Scripts", "python.exe"),
          path.resolve(cwd, "venv", "Scripts", "python.exe"),
          path.resolve(cwd, "..", "Automacao Sergio", "venv", "Scripts", "python.exe"),
        ]
      : [
          path.resolve(cwd, ".venv", "bin", "python"),
          path.resolve(cwd, "venv", "bin", "python"),
          "/usr/bin/python3",
        ];

  for (const candidato of candidatos) {
    if (fs.existsSync(candidato) && fs.statSync(candidato).isFile()) {
      return candidato;
    }
  }

  return platform === "win32" ? "python" : "python3";
}

/**
 * Monta ambiente mínimo allowlisted para o processo Python (sem vazar segredos do Node/cofre/DB).
 */
export function montarAmbienteSeguroPython(
  sourceEnv: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): NodeJS.ProcessEnv {
  const filtrado: NodeJS.ProcessEnv = {
    PYTHONUNBUFFERED: "1",
    PYTHONUTF8: "1",
    PYTHONIOENCODING: "utf-8",
    PYTHONDONTWRITEBYTECODE: "1",
  };
  const keys = [
    ...ENV_ALLOWLIST_COMUM,
    ...(platform === "win32" ? ENV_ALLOWLIST_WINDOWS : ENV_ALLOWLIST_POSIX),
  ];
  for (const key of keys) {
    const valor = sourceEnv[key];
    if (typeof valor === "string" && valor.length > 0) {
      filtrado[key] = valor;
    }
  }
  if (!filtrado.LANG) filtrado.LANG = "C.UTF-8";
  if (!filtrado.LC_ALL) filtrado.LC_ALL = "C.UTF-8";
  return filtrado;
}

/**
 * Valida que `outputDir` reside estritamente como filho direto de `os.tmpdir()`, evitando escrita arbitrária.
 */
export function validarDiretorioTemporarioRpa(outputDir: string): string {
  const tmpRoot = fs.realpathSync(path.resolve(os.tmpdir()));
  const candidato = path.resolve(String(outputDir ?? ""));
  if (path.dirname(candidato) !== tmpRoot) {
    throw new ErroPythonBridgeRpa("DIRETORIO_INVALIDO", "Diretório de saída fora da raiz temporária isolada.");
  }
  if (!fs.existsSync(candidato)) {
    fs.mkdirSync(candidato, { mode: 0o700 });
  }
  const realOut = fs.realpathSync(candidato);
  if (path.dirname(realOut) !== tmpRoot || !fs.lstatSync(realOut).isDirectory()) {
    throw new ErroPythonBridgeRpa(
      "DIRETORIO_INVALIDO",
      "Diretório de saída do worker Python fora da raiz temporária isolada."
    );
  }
  return realOut;
}

/**
 * Cria diretório isolado temporário dedicado para execução standalone de worker Python.
 */
export function criarDiretorioTemporarioPythonRpa(prefixo = "rpa_py"): string {
  const safePrefix = prefixo.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "rpa_py";
  const tmpRoot = fs.realpathSync(path.resolve(os.tmpdir()));
  const dir = path.resolve(tmpRoot, `${safePrefix}_${randomUUID()}`);
  fs.mkdirSync(dir, { mode: 0o700 });
  return dir;
}

/**
 * Remove com segurança uma pasta temporária de job apenas se estiver contida em `os.tmpdir()`.
 */
export function limparDiretorioJobPythonRpa(outputDir?: string | null): void {
  if (!outputDir) return;
  try {
    const tmpRoot = fs.realpathSync(path.resolve(os.tmpdir()));
    const realOut = fs.realpathSync(path.resolve(outputDir));
    if (path.dirname(realOut) === tmpRoot && realOut !== tmpRoot) {
      fs.rmSync(realOut, { recursive: true, force: true });
    }
  } catch {
    // Melhor esforço de limpeza sem quebrar fluxo principal.
  }
}

function resolverListaArquivosSaida(outputDirReal: string, nomes: unknown): { nomes: string[]; caminhos: string[] } {
  if (!Array.isArray(nomes)) return { nomes: [], caminhos: [] };
  const nomesValidados: string[] = [];
  const caminhosValidados: string[] = [];
  for (const raw of nomes) {
    if (typeof raw !== "string") continue;
    const nome = raw.trim();
    if (!nome || path.basename(nome) !== nome || !PADRAO_NOME_ARQUIVO_SEGURO.test(nome)) {
      throw new ErroPythonBridgeRpa(
        "SAIDA_INVALIDA",
        "Worker Python retornou nome de arquivo inválido ou fora do namespace."
      );
    }
    const caminho = path.resolve(outputDirReal, nome);
    if (
      path.dirname(caminho) !== outputDirReal ||
      !fs.existsSync(caminho) ||
      fs.realpathSync(caminho) !== caminho ||
      !fs.lstatSync(caminho).isFile()
    ) {
      throw new ErroPythonBridgeRpa(
        "SAIDA_INVALIDA",
        "Arquivo reportado pelo worker Python não é regular ou escapou do namespace."
      );
    }
    nomesValidados.push(nome);
    caminhosValidados.push(caminho);
  }
  return { nomes: nomesValidados, caminhos: caminhosValidados };
}

function coletarSegredosPayload(
  credenciais?: PayloadWorkerPythonRpa["credenciais"]
): string[] {
  if (!credenciais) return [];
  const lista: string[] = [];
  const add = (val: unknown) => {
    if (typeof val !== "string") return;
    const s = val.trim();
    if (s.length >= 1 && !lista.includes(s)) lista.push(s);
    const digitos = s.replace(/\D/g, "");
    if (digitos.length >= 6 && !lista.includes(digitos)) lista.push(digitos);
  };
  add(credenciais.senha);
  add(credenciais.login);
  const extras = credenciais.parametrosExtras;
  if (extras && typeof extras === "object") {
    add(extras.cpf);
    add(extras.cnpj);
    add(extras.senha);
  }
  return lista;
}

function mascararSegredosTexto(
  texto: string,
  segredos?: string | readonly (string | null | undefined)[]
): string {
  let out = texto;
  const lista =
    typeof segredos === "string"
      ? [segredos]
      : Array.isArray(segredos)
        ? segredos
        : [];
  for (const segredo of lista) {
    if (typeof segredo === "string" && segredo.length >= 1) {
      out = out.split(segredo).join("***");
    }
  }
  return out;
}

/**
 * Remove caminhos locais, querystrings, tracebacks e segredos de mensagens devolvidas pelos workers RPA.
 */
export function sanitizarTextoErroWorkerRpa(
  texto: string,
  segredos: readonly (string | null | undefined)[] = []
): string {
  // Substituições não cobrem segredos incidentais nem conteúdo autenticado.
  return "Falha na execução do worker RPA.";
}

/**
 * Extrai o último envelope JSON estruturado emitido entre `RESULT_BEGIN` e `RESULT_END`.
 */
function coletarSenhasPayload(
  credenciais?: PayloadWorkerPythonRpa["credenciais"]
): string[] {
  if (!credenciais) return [];
  const lista: string[] = [];
  const add = (val: unknown) => {
    if (typeof val !== "string") return;
    const s = val.trim();
    if (s.length >= 1 && !lista.includes(s)) lista.push(s);
  };
  add(credenciais.senha);
  const extras = credenciais.parametrosExtras;
  if (extras && typeof extras === "object") {
    add(extras.senha);
  }
  return lista;
}

export function extrairResultadoStdoutPython(
  stdoutTexto: string,
  outputDirReal: string,
  correlationIdEsperado?: string,
  segredosErro: readonly (string | null | undefined)[] = [],
  exigirManifestoRetorno = true,
  identidadeEsperada?: Pick<PayloadWorkerPythonRpa["credenciais"], "codigoPrestadorOperadora" | "registroAns">
): ResultadoWorkerPythonRpa {
  const bruto = stdoutTexto.trim();
  const inicioIdx = bruto.lastIndexOf(RESULT_BEGIN);
  const fimIdx = bruto.lastIndexOf(RESULT_END);

  if ((inicioIdx !== -1 && bruto.indexOf(RESULT_BEGIN) !== inicioIdx) ||
      (fimIdx !== -1 && bruto.indexOf(RESULT_END) !== fimIdx)) {
    throw new ErroPythonBridgeRpa("SAIDA_INVALIDA", "Múltiplos envelopes RPA não são autorizados.");
  }
  let jsonTexto = "";
  if (inicioIdx !== -1 && fimIdx > inicioIdx) {
    jsonTexto = bruto.slice(inicioIdx + RESULT_BEGIN.length, fimIdx).trim();
  } else if (bruto.startsWith("{") && bruto.endsWith("}")) {
    jsonTexto = bruto;
  } else {
    throw new ErroPythonBridgeRpa(
      "SAIDA_INVALIDA",
      "Worker Python encerrou sem emitir envelope JSON estruturado."
    );
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(jsonTexto);
  } catch {
    throw new ErroPythonBridgeRpa(
      "SAIDA_INVALIDA",
      "Envelope JSON emitido pelo worker Python está malformado."
    );
  }
  const objeto = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === "object" && !Array.isArray(v);
  const invalidar = (): never => {
    throw new ErroPythonBridgeRpa("SAIDA_INVALIDA", "Contrato de envelope RPA inválido.");
  };
  if (!objeto(parsed) || typeof parsed.ok !== "boolean" || typeof parsed.mensagem !== "string" ||
      !Array.isArray(parsed.arquivos) || !parsed.arquivos.every(v => typeof v === "string") ||
      !Array.isArray(parsed.evidencias) || !parsed.evidencias.every(v => typeof v === "string") ||
      !Array.isArray(parsed.itens) || !parsed.itens.every(objeto) || !objeto(parsed.metricas)) invalidar();
  const statuses = ["sucesso", "sem_dados", "erro", "login_falhou", "captcha"];
  if (!statuses.includes(String(parsed.status)) ||
      parsed.ok !== (parsed.status === "sucesso" || parsed.status === "sem_dados") ||
      (parsed.status === "sem_dados" && (parsed.arquivos as unknown[]).length > 0)) invalidar();
  if (parsed.correlationId !== undefined && typeof parsed.correlationId !== "string") invalidar();

  const correlationRecebido =
    typeof parsed.correlationId === "string" && parsed.correlationId.trim()
      ? parsed.correlationId.trim()
      : undefined;
  if (correlationIdEsperado && correlationRecebido !== correlationIdEsperado) {
    throw new ErroPythonBridgeRpa(
      "SAIDA_INVALIDA",
      correlationRecebido
        ? "Correlação de resposta do worker Python divergente."
        : "Worker Python não devolveu correlationId esperado no envelope."
    );
  }

  const arquivos = resolverListaArquivosSaida(outputDirReal, parsed.arquivos);
  const statusValido = parsed.status as ResultadoWorkerPythonRpa["status"];
  const mensagens = {
    sucesso: "Execução RPA concluída.", sem_dados: "Nenhum arquivo disponível.",
    erro: "Falha na execução do worker RPA.", captcha: "Desafio de autenticação exigido.",
    login_falhou: "Autenticação não concluída.",
  };
  const metricas: Record<string, number> = {};
  const chavesMetricas = ["protocolosConsultados", "comRecurso", "semRecurso", "semXmlResposta",
    "arquivosBaixados", "erros", "codigosProcessados", "protocolosEncontrados", "operadorasConsultadas"];
  for (const k of chavesMetricas) {
    const v = (parsed.metricas as Record<string, unknown>)[k];
    if (v !== undefined) {
      if (!Number.isSafeInteger(v) || (v as number) < 0 || (v as number) > 1_000_000) invalidar();
      metricas[k] = v as number;
    }
  }
  if (metricas.erros > 0 && parsed.ok) invalidar();
  // Manifesto interno mínimo para correlação; nunca encaminhado ao handler público.
  const itens: Array<Record<string, unknown>> = [];
  for (const item of parsed.itens as Array<Record<string, unknown>>) {
    if (!item.arquivoXml) continue;
    const minimo: Record<string, unknown> = {};
    for (const k of ["arquivoXml", "protocoloPagamento", "protocoloRecurso", "revisao", "sha256"]) {
      const v = item[k];
      if (k === "protocoloPagamento" && v === undefined) continue;
      if (typeof v !== "string" || !/^[A-Za-z0-9._-]{1,255}$/.test(v)) invalidar();
      minimo[k] = v;
    }
    if (!arquivos.nomes.includes(minimo.arquivoXml as string) || !/^[a-f0-9]{64}$/.test(minimo.sha256 as string)) invalidar();
    itens.push(minimo);
  }

  if (exigirManifestoRetorno) {
    if (new Set(arquivos.nomes).size !== arquivos.nomes.length ||
        itens.length !== arquivos.nomes.length ||
        new Set(itens.map(item => item.arquivoXml)).size !== itens.length) invalidar();
    for (const [idx, nome] of arquivos.nomes.entries()) {
      const manifesto = itens.find(item => item.arquivoXml === nome);
      const caminho = arquivos.caminhos[idx];
      if (!manifesto) throw new ErroPythonBridgeRpa("SAIDA_INVALIDA", "Manifesto de retorno ausente.");
      if (!/\.xml$/i.test(nome) || fs.statSync(caminho).size > RETORNO_XML_MAX_BYTES) invalidar();
      try {
        const buffer = fs.readFileSync(caminho);
        const documento = parseRetornoRecursoTissXml(buffer);
        if (manifesto.sha256 !== createHash("sha256").update(buffer).digest("hex") ||
            manifesto.protocoloRecurso !== documento.protocoloRecurso ||
            manifesto.revisao !== documento.protocoloRecurso ||
            (identidadeEsperada &&
              (documento.codigoPrestador !== identidadeEsperada.codigoPrestadorOperadora ||
               documento.registroAns !== identidadeEsperada.registroAns))) invalidar();
      } catch {
        invalidar();
      }
    }
  }

  return {
    ...(correlationRecebido ? { correlationId: correlationRecebido } : {}),
    ok: parsed.ok as boolean,
    status: statusValido,
    mensagem: mensagens[statusValido],
    arquivos: arquivos.nomes,
    arquivosCaminhos: arquivos.caminhos,
    evidencias: [],
    evidenciasCaminhos: [],
    itens,
    metricas,
  };
}

/**
 * Executa um script Python Playwright isolado passando credenciais exclusivamente via STDIN JSON.
 * Nunca usa shell (`shell: false`), argumentos CLI sensíveis nem arquivos plaintext no disco.
 */
export async function executarWorkerPythonRpa(
  opcoes: OpcoesExecucaoPythonRpa
): Promise<ResultadoWorkerPythonRpa & { outputDir: string }> {
  const timeoutMs = opcoes.timeoutMs ?? TIMEOUT_PADRAO_MS;
  const maxStdoutBytes = opcoes.maxStdoutBytes ?? MAX_STDOUT_BYTES;
  const maxStderrBytes = opcoes.maxStderrBytes ?? MAX_STDERR_BYTES;

  if (opcoes.signal?.aborted || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new ErroPythonBridgeRpa("TEMPO_ESGOTADO", "Prazo de execução do worker Python esgotado.");
  }

  const scriptPath = resolverScriptPythonRpa(opcoes.scriptName);
  const pythonExec = resolverExecutavelPythonRpa(opcoes.pythonPath);
  const outputDirReal = opcoes.payload.outputDir
    ? validarDiretorioTemporarioRpa(opcoes.payload.outputDir)
    : criarDiretorioTemporarioPythonRpa();

  const headless =
    typeof opcoes.payload.headless === "boolean"
      ? opcoes.payload.headless
      : process.env.RPA_HEADLESS?.trim().toLowerCase() === "true"
        ? true
        : process.env.RPA_HEADLESS?.trim().toLowerCase() === "false"
          ? false
          : process.env.NODE_ENV === "production";

  const correlationId =
    typeof opcoes.payload.correlationId === "string" && opcoes.payload.correlationId.trim()
      ? opcoes.payload.correlationId.trim()
      : undefined;

  const payloadFinal: PayloadWorkerPythonRpa = {
    ...(correlationId ? { correlationId } : {}),
    operacao: opcoes.payload.operacao,
    credenciais: opcoes.payload.credenciais,
    parametros: opcoes.payload.parametros ?? {},
    outputDir: outputDirReal,
    headless,
  };

  const inicio = Date.now();
  const senhasPayload = coletarSenhasPayload(opcoes.payload.credenciais);
  const segredosPayload = coletarSegredosPayload(opcoes.payload.credenciais);

  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawn(pythonExec, [scriptPath], {
        cwd: path.dirname(scriptPath),
        shell: false,
        detached: process.platform !== "win32",
        stdio: ["pipe", "pipe", "pipe"],
        env: montarAmbienteSeguroPython(),
      });
    } catch {
      reject(
        new ErroPythonBridgeRpa(
          "PYTHON_INDISPONIVEL",
          "Não foi possível iniciar o interpretador Python local."
        )
      );
      return;
    }

    const stdoutChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let falha: ErroPythonBridgeRpa | undefined;
    let encerrado = false;
    let settled = false;
    let fallbackKillTimer: ReturnType<typeof setTimeout> | undefined;

    const encerrarFilho = () => {
      if (encerrado) return;
      try {
        if (process.platform !== "win32" && typeof child.pid === "number" && child.pid > 0) {
          process.kill(-child.pid, "SIGKILL");
        } else {
          child.kill("SIGKILL");
        }
      } catch {
        // Processo já finalizado.
      }
      if (process.platform === "win32" && typeof child.pid === "number" && child.pid > 0) {
        try {
          const killer = spawn("taskkill", ["/T", "/F", "/PID", String(child.pid)], {
            shell: false,
            stdio: "ignore",
            windowsHide: true,
          });
          killer.unref();
        } catch {
          // Ignora falha ao acionar taskkill.
        }
      }
    };

    const onAbort = () =>
      abortar(
        new ErroPythonBridgeRpa("TEMPO_ESGOTADO", "Execução do worker Python cancelada.")
      );

    const timer = setTimeout(
      () =>
        abortar(
          new ErroPythonBridgeRpa(
            "TEMPO_ESGOTADO",
            `Worker Python "${opcoes.scriptName}" excedeu o limite de ${Math.round(timeoutMs / 1000)}s.`
          )
        ),
      timeoutMs
    );

    const limparRecursos = () => {
      clearTimeout(timer);
      if (fallbackKillTimer) clearTimeout(fallbackKillTimer);
      opcoes.signal?.removeEventListener("abort", onAbort);
    };

    function abortar(erro: ErroPythonBridgeRpa) {
      if (falha) return;
      falha = erro;
      encerrarFilho();
      fallbackKillTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        encerrado = true;
        limparRecursos();
        reject(erro);
      }, 1500);
      fallbackKillTimer.unref?.();
    }

    opcoes.signal?.addEventListener("abort", onAbort, { once: true });
    if (opcoes.signal?.aborted) onAbort();

    child.stdout?.on("data", (chunk: Buffer) => {
      if (falha) return;
      stdoutBytes += chunk.length;
      if (stdoutBytes > maxStdoutBytes) {
        abortar(
          new ErroPythonBridgeRpa(
            "LIMITE_SAIDA",
            "Saída stdout do worker Python excedeu o limite permitido."
          )
        );
        return;
      }
      stdoutChunks.push(chunk);
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      if (falha) return;
      stderrBytes += chunk.length;
      if (stderrBytes > maxStderrBytes) {
        abortar(new ErroPythonBridgeRpa("LIMITE_SAIDA", "Saída diagnóstica excedeu o limite permitido."));
      }
    });

    child.stdin?.on("error", () => {
      // Ignora EPIPE caso o processo filho finalize antes de ler stdin completo.
    });

    child.once("error", (err: NodeJS.ErrnoException) => {
      encerrado = true;
      limparRecursos();
      if (settled) return;
      settled = true;
      if (falha) {
        reject(falha);
        return;
      }
      const code = err?.code === "ENOENT" ? "PYTHON_INDISPONIVEL" : "EXECUCAO_FALHOU";
      reject(
        new ErroPythonBridgeRpa(
          code,
          code === "PYTHON_INDISPONIVEL"
            ? "Executável Python não encontrado no sistema."
            : "Falha ao executar worker Python."
        )
      );
    });

    child.once("close", (code) => {
      encerrarFilho();
      encerrado = true;
      limparRecursos();
      if (settled) return;
      settled = true;

      if (falha) {
        reject(falha);
        return;
      }
      if (opcoes.signal?.aborted || code !== 0) {
        reject(new ErroPythonBridgeRpa(opcoes.signal?.aborted ? "TEMPO_ESGOTADO" : "EXECUCAO_FALHOU",
          "Worker Python não concluiu uma execução utilizável."));
        return;
      }

      const stdoutTexto = Buffer.concat(stdoutChunks).toString("utf8");

      try {
        const resultado = extrairResultadoStdoutPython(
          stdoutTexto,
          outputDirReal,
          correlationId,
          segredosPayload,
          opcoes.payload.operacao === "RETORNO_RECURSO" || /^(cassi|bradesco)_recurso\.py$/.test(opcoes.scriptName),
          opcoes.payload.credenciais
        );
        logger.info({
          message: `[PythonBridge:${opcoes.scriptName}] concluido status=${resultado.status} arquivos=${resultado.arquivos.length} duracaoMs=${Date.now() - inicio} exit=${code}`,
        });
        resolve({ ...resultado, outputDir: outputDirReal });
      } catch (parseErr) {
        if (code !== 0) {
          reject(
            new ErroPythonBridgeRpa(
              "EXECUCAO_FALHOU",
              `Worker Python encerrou com código ${code ?? "desconhecido"}.`
            )
          );
          return;
        }
        reject(parseErr);
      }
    });

    // Transfere payload exclusivamente em memória pela entrada padrão e fecha stdin em seguida.
    try {
      const jsonPayload = JSON.stringify(payloadFinal);
      if (!falha) child.stdin?.end(jsonPayload, "utf8");
    } catch {
      abortar(
        new ErroPythonBridgeRpa("EXECUCAO_FALHOU", "Falha ao transmitir payload para worker Python.")
      );
    }
  });
}
