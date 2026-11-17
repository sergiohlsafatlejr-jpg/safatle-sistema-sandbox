"""Worker RPA Bradesco Saude - Download de Demonstrativos de Analise de Conta (XML TISS).

Adaptado para execucao hibrida Node <-> Python (STDIN/STDOUT) sem arquivos locais de
credenciais, sem prompts interativos (input()) e com saida isolada em outputDir.
"""

from __future__ import annotations

import asyncio
import datetime
import math
import os
from pathlib import Path
import re
import time
from typing import Any

from playwright.async_api import async_playwright

from bradesco_portal_comum import (
    CapturadorDownloads,
    ErroPortalLogin,
    URL_HOME_PADRAO,
    URL_LOGIN_PADRAO,
    achar_frame_com,
    clicar_menu_faturamento,
    fazer_login,
    iniciar_browser_playwright,
    resolver_codigos_solicitados,
    selecionar_opcao_codigo_numerico,
)
import rpa_runtime

RE_LINHA_CODIGO = re.compile(r"C.digo Referenciado", re.I)
RE_LINHA_PERIODO = re.compile(r"Per.odo de Envio", re.I)

JS_EXTRAIR_LINHAS = """() => {
    const out = [];
    let i = 0;
    document.querySelectorAll('[data-robo-xml]').forEach(e => e.removeAttribute('data-robo-xml'));
    document.querySelectorAll('tr').forEach(tr => {
        if (tr.querySelector('tr')) return;
        const link = Array.from(tr.querySelectorAll('a')).find(a => /^\\s*\\d{6,}\\s*$/.test(a.textContent));
        if (!link) return;
        let colXml = -1;
        const tabela = tr.closest('table');
        if (tabela) {
            const cab = Array.from(tabela.querySelectorAll('tr')).find(r =>
                !r.querySelector('tr') && /Vers.o\\s*XML/i.test(r.innerText));
            if (cab) colXml = Array.from(cab.children).findIndex(c => /Vers.o\\s*XML/i.test(c.innerText));
        }
        const clicavel = c => c ? c.querySelector('input[type=button],input[type=submit],input[type=image],button,a,[onclick]') : null;
        let ver = null;
        if (colXml >= 0) ver = clicavel(tr.children[colXml]);
        if (!ver) ver = clicavel(tr.lastElementChild);
        if (!ver) ver = Array.from(tr.querySelectorAll('input,button,a')).find(e => e !== link && e.type !== 'hidden');
        if (ver === link) ver = null;
        const textoVer = e => ((e.value || '') + ' ' + (e.textContent || '')).trim() || (e.getAttribute('title') || '').trim() || 'XML';
        if (ver) ver.setAttribute('data-robo-xml', String(i));
        out.push({
            idx: i,
            protocolo: link.textContent.trim(),
            versao: ver ? textoVer(ver) : '',
        });
        i++;
    });
    return out;
}"""


async def achar_frame_filtro(page: Any, timeout_ms: int = 15000) -> Any:
    return await achar_frame_com(page, "text=/FILTRO DEMONSTRATIVO/i", timeout_ms)


async def abrir_analise_conta(page: Any, url_home: str) -> Any:
    return await clicar_menu_faturamento(
        page,
        url_home,
        re.compile(r"An.lise de Conta M.dica", re.I),
        "text=/FILTRO DEMONSTRATIVO/i",
        "Analise de Conta Medica",
    )


def linha_do_filtro(frame: Any, regex: re.Pattern[str]) -> Any:
    return frame.locator("tr", has_text=regex).last


async def listar_codigos_referenciados(frame: Any) -> list[str]:
    select = linha_do_filtro(frame, RE_LINHA_CODIGO).locator("select").first
    if await select.count() == 0:
        select = frame.locator("select").first
    opcoes = await select.evaluate("s => Array.from(s.options).map(o => ({v: o.value, t: o.text.trim()}))")
    codigos: list[str] = []
    for o in opcoes:
        cod = o["t"] or o["v"]
        if rpa_runtime.somente_digitos(cod):
            codigos.append(cod)
    return codigos


async def selecionar_codigo(frame: Any, codigo: str) -> bool:
    select = linha_do_filtro(frame, RE_LINHA_CODIGO).locator("select").first
    if await select.count() == 0:
        select = frame.locator("select").first
    return await selecionar_opcao_codigo_numerico(select, codigo)


async def extrair_linhas(frame: Any) -> list[dict[str, Any]]:
    return await frame.evaluate(JS_EXTRAIR_LINHAS)


async def achar_frame_lista(page: Any, timeout_ms: int = 5000) -> tuple[Any, list[dict[str, Any]]]:
    fim = time.monotonic() + timeout_ms / 1000
    while True:
        for fr in page.frames:
            linhas = await extrair_linhas(fr)
            if linhas:
                return fr, linhas
        if time.monotonic() >= fim:
            return None, []
        await page.wait_for_timeout(500)


async def pesquisar_periodo(
    page: Any, frame: Any, data_inicial: str, data_final: str, dialogos: list[str]
) -> tuple[Any, list[dict[str, Any]]]:
    dialogos.clear()
    linha = linha_do_filtro(frame, RE_LINHA_PERIODO)
    await linha.locator("input[type=radio]").first.click()
    campos = linha.locator("input[type=text], input:not([type])")
    for campo, valor in ((campos.nth(0), data_inicial), (campos.nth(1), data_final)):
        await campo.fill(valor)
        if (await campo.input_value()).strip() != valor:
            await campo.fill("")
            await campo.press_sequentially(valor, delay=35)
    await frame.locator("input[value='Pesquisar' i], button:has-text('Pesquisar')").first.click()

    fim = time.monotonic() + 30
    while time.monotonic() < fim:
        fr, linhas = await achar_frame_lista(page, 1500)
        if linhas:
            return fr, linhas
        if dialogos:
            raise RuntimeError("Pesquisa interrompida por mensagem do portal.")
        for f in page.frames:
            try:
                txt = await f.locator("body").inner_text(timeout=1200)
            except Exception:
                continue
            if re.search(r"nenhum (registro|protocolo|item)|n.o (foram|foi) encontrad|sem registros", txt, re.I):
                return None, []
    raise RuntimeError("Pesquisa sem resposta conclusiva.")


async def ler_total_itens(frame: Any) -> int | None:
    try:
        txt = await frame.locator("body").inner_text(timeout=3000)
    except Exception:
        return None
    m = re.search(r"(\d+)\s+itens?\s+encontrados?", txt, re.I)
    return int(m.group(1)) if m else None


async def ir_para_pagina(page: Any, frame: Any, numero: int) -> bool:
    link = frame.locator("a", has_text=re.compile(rf"^\s*{numero}\s*$")).first
    if await link.count() == 0:
        link = frame.locator("a", has_text=re.compile(r"Pr.ximo", re.I)).first
        if await link.count() == 0:
            return False
    protocolos_antes = [l["protocolo"] for l in await extrair_linhas(frame)]
    await link.click()

    fim = time.monotonic() + 25
    while time.monotonic() < fim:
        await page.wait_for_timeout(700)
        fr, linhas = await achar_frame_lista(page, 1000)
        if linhas and [l["protocolo"] for l in linhas] != protocolos_antes:
            return True
    return False


async def baixar_protocolo(
    page: Any, capt: CapturadorDownloads, codigo: str, protocolo: str, destino: Path
) -> list[Path]:
    fr, linhas = await achar_frame_lista(page, 8000)
    alvo = next((l for l in linhas if l["protocolo"] == protocolo and l["versao"]), None)
    if fr is None or alvo is None:
        raise RuntimeError(f"Botao de versao XML do protocolo {protocolo} nao encontrado.")
    botao = fr.locator(f'[data-robo-xml="{alvo["idx"]}"]')
    capt.limpar()
    await botao.click()
    prefixo = rpa_runtime.sanitizar_nome_arquivo(f"{codigo}_{protocolo}")
    return await capt.salvar(destino, prefixo)


async def executar() -> dict[str, Any]:
    log = rpa_runtime.configurar_logger("bradesco_demonstrativos")
    payload = rpa_runtime.ler_payload_stdin()
    correlation_id = rpa_runtime.extrair_correlacao_payload(payload)
    hosts_permitidos = rpa_runtime.resolver_hosts_permitidos("BRADESCO")

    output_dir = rpa_runtime.garantir_diretorio_seguro(payload.get("outputDir", ""))
    headless = rpa_runtime.resolver_headless(payload)

    cred = payload.get("credenciais") or {}
    extras = cred.get("parametrosExtras") or {}
    params = payload.get("parametros") or {}

    url_login = str(cred.get("url") or URL_LOGIN_PADRAO).strip() or URL_LOGIN_PADRAO
    url_home = URL_HOME_PADRAO
    cnpj = rpa_runtime.somente_digitos(extras.get("cnpj") or cred.get("login"))
    cpf = rpa_runtime.somente_digitos(extras.get("cpf") or params.get("cpf"))
    senha = str(cred.get("senha") or "").strip()

    if not cnpj or not senha or not cpf:
        return rpa_runtime.anexar_correlacao({
            "ok": False,
            "status": "erro",
            "mensagem": "Bradesco exige CNPJ (login), CPF do responsavel (parametrosExtras.cpf) e senha.",
            "arquivos": [],
            "evidencias": [],
            "itens": [],
            "metricas": {},
        }, correlation_id)

    try:
        rpa_runtime.validar_url_destino_portal(url_login, hosts_permitidos, verificar_dns=True)
        rpa_runtime.validar_url_destino_portal(url_home, hosts_permitidos, verificar_dns=True)
    except Exception as err_url:
        return rpa_runtime.anexar_correlacao({
            "ok": False,
            "status": "erro",
            "mensagem": rpa_runtime.sanitizar_mensagem_erro(err_url, (senha, cpf, cnpj)),
            "arquivos": [],
            "evidencias": [],
            "itens": [],
            "metricas": {},
        }, correlation_id)

    data_ini, data_fim = rpa_runtime.interpretar_competencia(params.get("competencia"))
    data_ini_param = str(params.get("dataInicial") or "").strip()
    data_fim_param = str(params.get("dataFinal") or "").strip()
    if re.match(r"^\d{2}/\d{2}/\d{4}$", data_ini_param) and re.match(r"^\d{2}/\d{2}/\d{4}$", data_fim_param):
        data_ini, data_fim = data_ini_param, data_fim_param

    codigos_solicitados = resolver_codigos_solicitados(cred, extras, params)
    limite = int(params["limite"]) if params.get("limite") else None
    versao_filtro = str(params.get("versao") or "").strip() or None

    log.info(
        f"Iniciando Bradesco Demonstrativos | CNPJ={rpa_runtime.mascarar_segredo(cnpj)} "
        f"| Periodo={data_ini} a {data_fim} | headless={headless}"
    )

    arquivos_baixados: list[str] = []
    evidencias: list[str] = []
    itens_info: list[dict[str, Any]] = []
    total_erros = 0
    total_protocolos = 0

    async with async_playwright() as p:
        browser = await iniciar_browser_playwright(p, headless)

        context = await browser.new_context(
            accept_downloads=False,
            service_workers="block",
            viewport={"width": 1366, "height": 768},
            locale="pt-BR",
        )
        await rpa_runtime.configurar_politica_navegacao_contexto(context, hosts_permitidos)
        page = await context.new_page()
        capt = CapturadorDownloads(context, page, hosts_permitidos=hosts_permitidos)
        dialogos: list[str] = []

        async def _on_dialog(dialog: Any) -> None:
            dialogos.append(dialog.message)
            try:
                await dialog.accept()
            except Exception:
                pass

        page.on("dialog", _on_dialog)

        try:
            await fazer_login(page, url_login, cnpj, cpf, senha, hosts_permitidos=hosts_permitidos)
            frame = await abrir_analise_conta(page, url_home)

            disponiveis = await listar_codigos_referenciados(frame)
            if not disponiveis:
                raise RuntimeError("Nenhum codigo referenciado localizado no filtro do Bradesco.")

            if codigos_solicitados:
                a_processar: list[str] = []
                for c in codigos_solicitados:
                    alvo_num = rpa_runtime.somente_digitos(c).lstrip("0")
                    achado = next(
                        (d for d in disponiveis if rpa_runtime.somente_digitos(d).lstrip("0") == alvo_num),
                        None,
                    )
                    if achado and achado not in a_processar:
                        a_processar.append(achado)
                if not a_processar:
                    raise RuntimeError(
                        "Codigo do prestador configurado nao encontrado no seletor do Bradesco."
                    )
            else:
                if len(disponiveis) == 1:
                    a_processar = disponiveis
                else:
                    raise RuntimeError(
                        "Credencial sem codigoPrestadorOperadora configurado e multiplos referenciados disponiveis no Bradesco."
                    )

            for codigo in a_processar:
                frame = await achar_frame_filtro(page, 3000)
                if frame is None or not await selecionar_codigo(frame, codigo):
                    frame = await abrir_analise_conta(page, url_home)
                    if not await selecionar_codigo(frame, codigo):
                        total_erros += 1
                        continue

                fr_lista, linhas = await pesquisar_periodo(page, frame, data_ini, data_fim, dialogos)
                if not linhas:
                    continue

                total_itens = await ler_total_itens(fr_lista)
                total_protocolos += total_itens or len(linhas)
                por_pagina = len(linhas)
                total_paginas = math.ceil(total_itens / por_pagina) if total_itens and por_pagina else None
                baixados_codigo = 0
                pagina = 1

                while True:
                    for linha in linhas:
                        if limite and baixados_codigo >= limite:
                            break
                        protocolo = linha["protocolo"]
                        if not linha["versao"]:
                            total_erros += 1
                            continue
                        if versao_filtro and linha["versao"] != versao_filtro:
                            continue
                        try:
                            caminhos = await baixar_protocolo(page, capt, codigo, protocolo, output_dir)
                            for arq in caminhos:
                                if arq.suffix.lower() == ".xml" and arq.name not in arquivos_baixados:
                                    arquivos_baixados.append(arq.name)
                            itens_info.append(
                                {
                                    "codigoReferenciado": codigo,
                                    "protocolo": protocolo,
                                    "versao": linha["versao"],
                                    "qtdArquivos": len(caminhos),
                                }
                            )
                            baixados_codigo += 1
                        except Exception as err_dl:
                            log.error(f"Erro ao baixar protocolo {protocolo}: {err_dl}")
                            total_erros += 1
                            ev = await rpa_runtime.salvar_evidencia(page, output_dir, f"dl_{protocolo}")
                            if ev:
                                evidencias.append(ev)

                    if limite and baixados_codigo >= limite:
                        break
                    if total_paginas and pagina >= total_paginas:
                        break
                    fr_lista, _ = await achar_frame_lista(page, 5000)
                    if fr_lista is None or not await ir_para_pagina(page, fr_lista, pagina + 1):
                        if total_paginas and pagina < total_paginas:
                            total_erros += 1
                        break
                    pagina += 1
                    fr_lista, linhas = await achar_frame_lista(page, 5000)

                fr_lista, _ = await achar_frame_lista(page, 2000)
                if fr_lista is not None:
                    try:
                        await fr_lista.locator("input[value='voltar' i], button:has-text('voltar')").first.click(timeout=5000)
                        await page.wait_for_timeout(800)
                    except Exception:
                        pass

            status_final = "erro" if total_erros else ("sucesso" if arquivos_baixados else "sem_dados")
            return rpa_runtime.anexar_correlacao({
                "ok": total_erros == 0,
                "status": status_final,
                "mensagem": (
                    f"Bradesco concluido: {len(arquivos_baixados)} XML(s) baixado(s) no periodo {data_ini} a {data_fim}."
                    if arquivos_baixados
                    else f"Nenhum demonstrativo XML disponivel no Bradesco para {data_ini} a {data_fim}."
                ),
                "arquivos": arquivos_baixados,
                "evidencias": evidencias,
                "itens": itens_info,
                "metricas": {
                    "periodo": f"{data_ini} a {data_fim}",
                    "codigosProcessados": len(a_processar),
                    "protocolosEncontrados": total_protocolos,
                    "arquivosBaixados": len(arquivos_baixados),
                    "erros": total_erros,
                },
            }, correlation_id)

        except ErroPortalLogin as err_login:
            ev = await rpa_runtime.salvar_evidencia(page, output_dir, err_login.status)
            if ev:
                evidencias.append(ev)
            return rpa_runtime.anexar_correlacao({
                "ok": False,
                "status": err_login.status,
                "mensagem": rpa_runtime.sanitizar_mensagem_erro(err_login, (senha, cpf, cnpj)),
                "arquivos": [],
                "evidencias": evidencias,
                "itens": [],
                "metricas": {},
            }, correlation_id)
        except Exception as err:
            ev = await rpa_runtime.salvar_evidencia(page, output_dir, "erro_geral")
            if ev:
                evidencias.append(ev)
            return rpa_runtime.anexar_correlacao({
                "ok": False,
                "status": "erro",
                "mensagem": rpa_runtime.sanitizar_mensagem_erro(err, (senha, cpf, cnpj)),
                "arquivos": [],
                "evidencias": evidencias,
                "itens": [],
                "metricas": {},
            }, correlation_id)
        finally:
            await browser.close()


if __name__ == "__main__":
    resultado = asyncio.run(executar())
    rpa_runtime.emitir_resultado(resultado)
