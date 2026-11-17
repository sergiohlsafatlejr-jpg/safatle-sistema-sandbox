import { describe, expect, it } from "vitest";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { vitePluginManusRuntime } from "vite-plugin-manus-runtime";
import type { HtmlTagDescriptor, Plugin } from "vite";
import { protegerRuntimePainelTv } from "../scripts/painelTvRuntime";

async function tags(plugin: Plugin) {
  const hook = plugin.transformIndexHtml;
  const handler = typeof hook === "function" ? hook : hook?.handler;
  if (!handler) throw Error("Hook ausente");
  return await handler.call({} as never, "<html><body></body></html>", { path: "/index.html", filename: "index.html" });
}
describe("runtime Vite não captura a chave do Painel TV", () => {
  it("bloqueia a leitura de href e comunicação na rota pública", async () => {
    const wrapped = protegerRuntimePainelTv({ name: "sintetico", transformIndexHtml: () => [{ tag: "script", children: "window.report(window.location.href);" }] });
    const result = await tags(wrapped) as HtmlTagDescriptor[];
    const reports: string[] = [];
    vm.runInNewContext(result[0].children as string, { window: { location: { pathname: "/painel-tv", href: "https://synthetic.invalid/painel-tv#chave=synthetic-not-real" }, report: (url: string) => reports.push(url) } });
    expect(reports).toEqual([]);
  });
  it("preserva o diagnóstico nas rotas privadas", async () => {
    const wrapped = protegerRuntimePainelTv({ name: "sintetico", transformIndexHtml: () => [{ tag: "script", children: "window.report('ativo');" }] });
    const result = await tags(wrapped) as HtmlTagDescriptor[];
    const reports: string[] = [];
    vm.runInNewContext(result[0].children as string, { window: { location: { pathname: "/fabrica-faturamento" }, report: (text: string) => reports.push(text) } });
    expect(reports).toEqual(["ativo"]);
  });
  it("envolve o script real instalado e não executa nenhuma dependência na TV", async () => {
    const result = await tags(protegerRuntimePainelTv(vitePluginManusRuntime())) as HtmlTagDescriptor[];
    expect(result).toHaveLength(1);
    expect(result[0].attrs?.id).toBe("manus-runtime");
    const window = { location: { pathname: "/painel-tv" } };
    vm.runInNewContext(result[0].children as string, { window }, { timeout: 1000 });
    expect(Object.keys(window)).toEqual(["location"]);
    expect(result[0].children).toContain('if (window.location.pathname !== "/painel-tv")');
  });
  it("falha fechado se o plugin trocar para script externo", async () => {
    const plugin = protegerRuntimePainelTv({ name: "incompativel", transformIndexHtml: () => [{ tag: "script", attrs: { src: "https://synthetic.invalid/runtime.js" } }] });
    await expect(tags(plugin)).rejects.toThrow("Script de runtime não verificável");
  });
  it("falha fechado se o contrato do plugin mudar", async () => {
    const plugin = protegerRuntimePainelTv({ name: "incompativel", transformIndexHtml: () => "<script>synthetic()</script>" });
    await expect(tags(plugin)).rejects.toThrow("Injeção de runtime não verificável");
  });
  it("integra o wrapper na configuração de build", () => {
    const config = readFileSync(new URL("../vite.config.ts", import.meta.url), "utf8");
    expect(config).toContain("protegerRuntimePainelTv(vitePluginManusRuntime())");
  });
});
