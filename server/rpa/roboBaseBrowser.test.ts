import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolverExecutavelPuppeteerRpa } from "./RoboBase";

describe("resolverExecutavelPuppeteerRpa", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
    vi.restoreAllMocks();
  });

  it("respeita PUPPETEER_EXECUTABLE_PATH valido e falha fechada se inexistente", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rpa-browser-test-"));
    dirs.push(tmp);
    const fakeBrowser = path.join(tmp, "chrome.exe");
    fs.writeFileSync(fakeBrowser, "stub");

    expect(
      await resolverExecutavelPuppeteerRpa({
        env: { PUPPETEER_EXECUTABLE_PATH: fakeBrowser },
      })
    ).toBe(path.resolve(fakeBrowser));

    await expect(
      resolverExecutavelPuppeteerRpa({
        env: { PUPPETEER_EXECUTABLE_PATH: path.join(tmp, "nao-existe.exe") },
      })
    ).rejects.toThrow(/PUPPETEER_EXECUTABLE_PATH/i);
  });

  it("retorna undefined quando o executavel padrao do Puppeteer existe", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rpa-browser-default-"));
    dirs.push(tmp);
    const managed = path.join(tmp, "managed-chrome.exe");
    fs.writeFileSync(managed, "stub");

    expect(
      await resolverExecutavelPuppeteerRpa({
        env: {},
        defaultExecutablePath: managed,
      })
    ).toBeUndefined();
  });

  it("usa navegador local instalado quando o binario gerenciado nao existe no ambiente", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rpa-browser-fallback-"));
    dirs.push(tmp);
    const localEdge = path.join(tmp, "msedge.exe");
    fs.writeFileSync(localEdge, "stub");

    const existsSpy = vi
      .spyOn(fs, "existsSync")
      .mockImplementation((target) => String(target) === "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe");
    const statSpy = vi
      .spyOn(fs, "statSync")
      .mockReturnValue({ isFile: () => true } as fs.Stats);

    expect(
      await resolverExecutavelPuppeteerRpa({
        env: {},
        platform: "win32",
        defaultExecutablePath: path.join(tmp, "absent-managed.exe"),
      })
    ).toBe("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe");

    existsSpy.mockRestore();
    statSpy.mockRestore();
  });
});
