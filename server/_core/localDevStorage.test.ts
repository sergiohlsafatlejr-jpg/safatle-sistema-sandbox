import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  lerBufferLocalDev,
  LOCAL_DEV_STORAGE_SCHEME,
  obterReferenciaLocalDev,
  salvarObjetoLocalDev,
  storageLocalDevAtivo,
} from "./localDevStorage";
import { storageGet, storagePut } from "../storage";
import { lerArquivoRetorno, salvarArquivoRetorno } from "../retornosRecursosStorage";

describe("localDevStorage", () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "safatle-local-storage-test-"));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it("permanece inativo por padrao e sempre bloqueado em producao ou com Forge configurado", () => {
    vi.stubEnv("BUILT_IN_FORGE_API_URL", "");
    vi.stubEnv("BUILT_IN_FORGE_API_KEY", "");
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("RPA_LOCAL_STORAGE", "true");
    expect(storageLocalDevAtivo()).toBe(false);

    vi.stubEnv("NODE_ENV", "production");
    expect(storageLocalDevAtivo()).toBe(false);

    vi.stubEnv("NODE_ENV", "development");
    expect(storageLocalDevAtivo()).toBe(true);

    vi.stubEnv("BUILT_IN_FORGE_API_URL", "https://forge.invalid");
    vi.stubEnv("BUILT_IN_FORGE_API_KEY", "secret-forge-key");
    expect(storageLocalDevAtivo()).toBe(false);
  });

  it("grava e le objeto dentro da raiz autorizada e bloqueia traversal", async () => {
    const saved = await salvarObjetoLocalDev(
      "rpa/estab_10/conv_20/demo.xml",
      "<xml>conteudo</xml>",
      tempRoot
    );
    expect(saved.key).toBe("rpa/estab_10/conv_20/demo.xml");
    expect(saved.url).toBe(`${LOCAL_DEV_STORAGE_SCHEME}rpa/estab_10/conv_20/demo.xml`);

    const ref = await obterReferenciaLocalDev("/rpa/estab_10/conv_20/demo.xml", tempRoot);
    expect(ref).toEqual(saved);

    const buf = await lerBufferLocalDev("rpa/estab_10/conv_20/demo.xml", tempRoot);
    expect(buf.toString("utf8")).toBe("<xml>conteudo</xml>");

    await expect(salvarObjetoLocalDev("../fora.xml", "x", tempRoot)).rejects.toThrow(/inválida|namespace/i);
    await expect(lerBufferLocalDev("a\\..\\b.xml", tempRoot)).rejects.toThrow(/inválida|namespace/i);
    await expect(lerBufferLocalDev("C:/windows/win.ini", tempRoot)).rejects.toThrow(/inválida|namespace/i);
  });

  it("integra storagePut/storageGet e cifragem/decifragem de retornos quando ativo em dev", async () => {
    const cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(tempRoot);
    try {
      vi.stubEnv("BUILT_IN_FORGE_API_URL", "");
      vi.stubEnv("BUILT_IN_FORGE_API_KEY", "");
      vi.stubEnv("NODE_ENV", "development");
      vi.stubEnv("RPA_LOCAL_STORAGE", "true");
      vi.stubEnv("RETORNOS_RECURSOS_FILE_KEY", Buffer.alloc(32, 5).toString("hex"));

      const putRes = await storagePut("rpa/estab_1/conv_2/uuid/arquivo%20demo.xml", "<ok/>", "application/xml");
      expect(putRes.url).toBe(`${LOCAL_DEV_STORAGE_SCHEME}rpa/estab_1/conv_2/uuid/arquivo%20demo.xml`);
      expect(await storageGet(putRes.key)).toEqual(putRes);

      const escopo = { estabelecimentoId: 12, convenioId: 34 };
      const plain = Buffer.from("<ans:mensagemTISS>retorno sintético</ans:mensagemTISS>");
      const { key } = await salvarArquivoRetorno(plain, escopo, "xml");
      const recovered = await lerArquivoRetorno(key, escopo, "xml");
      expect(recovered).toEqual(plain);
    } finally {
      cwdSpy.mockRestore();
    }
  });
});
