import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { logger } from "../_core/logger";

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
      `Nome de script Python RPA inválido: "${limpo}".`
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
        `Executável Python configurado em RPA_PYTHON_PATH não foi encontrado: ${resolved}`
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
        `Worker Python retornou nome de arquivo inválido ou fora do namespace: "${nome}".`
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
        `Arquivo reportado pelo worker Python não é regular ou escapou do namespace: "${nome}".`
      );
    }
    nomesValidados.push(nome);
    caminhosValidados.push(caminho);
  }
  return { nomes: nomesValidados, caminhos: caminhosValidados };
}

function mascararSegredosTexto(texto: string, senha?: string): string {
  let out = texto;
  if (senha && senha.length > 0) {
    out = out.split(senha).join("***");
  }
  return out;
}

/**
 * Extrai o último envelope JSON estruturado emitido entre `RESULT_BEGIN` e `RESULT_END`.
 */
export function extrairResultadoStdoutPython(
  stdoutTexto: string,
  outputDirReal: string
): ResultadoWorkerPythonRpa {
  const bruto = stdoutTexto.trim();
  const inicioIdx = bruto.lastIndexOf(RESULT_BEGIN);
  const fimIdx = bruto.lastIndexOf(RESULT_END);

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

  const arquivos = resolverListaArquivosSaida(outputDirReal, parsed.arquivos);
  const evidencias = resolverListaArquivosSaida(outputDirReal, parsed.evidencias);
  const statusValido =
    parsed.status === "sucesso" ||
    parsed.status === "login_falhou" ||
    parsed.status === "captcha" ||
    parsed.status === "sem_dados" ||
    parsed.status === "erro"
      ? parsed.status
      : parsed.ok
        ? "sucesso"
        : "erro";

  return {
    ok: Boolean(parsed.ok),
    status: statusValido,
    mensagem: typeof parsed.mensagem === "string" ? parsed.mensagem : "",
    arquivos: arquivos.nomes,
    arquivosCaminhos: arquivos.caminhos,
    evidencias: evidencias.nomes,
    evidenciasCaminhos: evidencias.caminhos,
    itens: Array.isArray(parsed.itens) ? (parsed.itens as Array<Record<string, unknown>>) : [],
    metricas:
      parsed.metricas && typeof parsed.metricas === "object" && !Array.isArray(parsed.metricas)
        ? (parsed.metricas as Record<string, unknown>)
        : {},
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

  const payloadFinal: PayloadWorkerPythonRpa = {
    operacao: opcoes.payload.operacao,
    credenciais: opcoes.payload.credenciais,
    parametros: opcoes.payload.parametros ?? {},
    outputDir: outputDirReal,
    headless,
  };

  const inicio = Date.now();
  const senhaBruta = opcoes.payload.credenciais?.senha;

  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawn(pythonExec, [scriptPath], {
        cwd: path.dirname(scriptPath),
        shell: false,
        detached: false,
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
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let falha: ErroPythonBridgeRpa | undefined;
    let encerrado = false;

    const encerrarFilho = () => {
      if (encerrado) return;
      try {
        child.kill("SIGKILL");
      } catch {
        // Processo já finalizado.
      }
    };

    const abortar = (erro: ErroPythonBridgeRpa) => {
      if (falha) return;
      falha = erro;
      encerrarFilho();
    };

    const onAbort = () =>
      abortar(
        new ErroPythonBridgeRpa("TEMPO_ESGOTADO", "Execução do worker Python cancelada.")
      );
    opcoes.signal?.addEventListener("abort", onAbort, { once: true });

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
      opcoes.signal?.removeEventListener("abort", onAbort);
    };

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
      if (stderrBytes < maxStderrBytes) {
        const restante = maxStderrBytes - stderrBytes;
        stderrChunks.push(chunk.subarray(0, restante));
      }
      stderrBytes += chunk.length;
    });

    child.stdin?.on("error", () => {
      // Ignora EPIPE caso o processo filho finalize antes de ler stdin completo.
    });

    child.once("error", (err: NodeJS.ErrnoException) => {
      encerrado = true;
      limparRecursos();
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
      encerrado = true;
      limparRecursos();

      const stderrSafe = mascararSegredosTexto(
        Buffer.concat(stderrChunks).toString("utf8").trim(),
        senhaBruta
      );
      if (stderrSafe) {
        const linhas = stderrSafe.split(/\r?\n/).slice(-12).join(" | ");
        logger.info({
          message: `[PythonBridge:${opcoes.scriptName}] stderr: ${linhas}`,
        });
      }

      if (falha) {
        reject(falha);
        return;
      }

      const stdoutTexto = mascararSegredosTexto(
        Buffer.concat(stdoutChunks).toString("utf8"),
        senhaBruta
      );

      try {
        const resultado = extrairResultadoStdoutPython(stdoutTexto, outputDirReal);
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
      child.stdin?.end(jsonPayload, "utf8");
    } catch {
      abortar(
        new ErroPythonBridgeRpa("EXECUCAO_FALHOU", "Falha ao transmitir payload para worker Python.")
      );
    }
  });
}
