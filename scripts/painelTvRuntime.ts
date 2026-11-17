import type { HtmlTagDescriptor, Plugin } from "vite";

/** O fragmento da TV é uma credencial. O runtime de diagnóstico não pode lê-lo. */
export function protegerRuntimePainelTv(plugin: Plugin): Plugin {
  const hook = plugin.transformIndexHtml;
  const handler = typeof hook === "function" ? hook : hook?.handler;
  if (!handler) throw new Error("Runtime Vite sem contrato de HTML verificável.");
  return {
    ...plugin,
    transformIndexHtml: {
      order: "post",
      async handler(html, ctx) {
        const result = await handler.call(this, html, ctx);
        // O plugin atual só injeta tags. Mudança incompatível falha no build,
        // em vez de permitir silenciosamente um script que capture o link.
        if (!Array.isArray(result)) throw new Error("Injeção de runtime não verificável.");
        return result.map((tag: HtmlTagDescriptor) => {
          if (tag.tag !== "script") return tag;
          if (tag.attrs?.src || typeof tag.children !== "string") {
            throw new Error("Script de runtime não verificável.");
          }
          return {
            ...tag,
            children: `if (window.location.pathname !== "/painel-tv") {\n${tag.children}\n}`,
          };
        });
      },
    },
  };
}
