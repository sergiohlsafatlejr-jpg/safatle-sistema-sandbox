"""Helpers compartilhados para navegacao, login e downloads no portal Bradesco Saude."""

from __future__ import annotations

import asyncio
import os
from pathlib import Path
import re
import time
from typing import Any

import rpa_runtime

URL_LOGIN_PADRAO = "https://wwws.bradescosaude.com.br/PCBS-GerenciadorPortal/td/loginReferenciado.do"
URL_HOME_PADRAO = "https://wwws.bradescosaude.com.br/PCBS-GerenciadorPortal/novaHomeSaudeReferenciado.do"


class ErroPortalLogin(RuntimeError):
    """Erro tipado para falhas de login ou desafio CAPTCHA no portal."""

    def __init__(self, status: str, mensagem: str) -> None:
        super().__init__(mensagem)
        self.status = status


class CapturadorDownloads:
    """Captura download direto ou popup abrindo XML e grava dentro do outputDir."""

    def __init__(self, context: Any, page: Any) -> None:
        self.context = context
        self.fila: asyncio.Queue[tuple[str, Any]] = asyncio.Queue()
        page.on("download", self._on_download)
        context.on("page", self._on_page)

    def _on_download(self, download: Any) -> None:
        self.fila.put_nowait(("download", download))

    def _on_page(self, nova_pagina: Any) -> None:
        nova_pagina.on("download", self._on_download)
        self.fila.put_nowait(("popup", nova_pagina))

    def limpar(self) -> None:
        while not self.fila.empty():
            self.fila.get_nowait()

    async def proximo(self, timeout: float) -> tuple[str, Any]:
        return await asyncio.wait_for(self.fila.get(), timeout=timeout)

    async def salvar(self, destino: Path, prefixo: str, timeout: float = 45.0) -> list[Path]:
        tipo, obj = await self.proximo(timeout)
        if tipo == "popup":
            try:
                tipo2, obj2 = await self.proximo(6.0)
                if tipo2 == "download":
                    tipo, obj = tipo2, obj2
            except asyncio.TimeoutError:
                pass

        if tipo == "download":
            nome_orig = rpa_runtime.sanitizar_nome_arquivo(obj.suggested_filename or f"{prefixo}.xml")
            nome_alvo = nome_orig if nome_orig.startswith(f"{prefixo}__") else f"{prefixo}__{nome_orig}"
            caminho = rpa_runtime.caminho_unico(destino, nome_alvo)
            await obj.save_as(str(caminho))
            return rpa_runtime.extrair_zip_seguro(caminho, destino, prefixo)

        popup = obj
        try:
            for _ in range(10):
                if popup.url and popup.url != "about:blank":
                    break
                await asyncio.sleep(0.5)
            resposta = await self.context.request.get(popup.url, timeout=60000)
            conteudo = await resposta.body()
        finally:
            try:
                await popup.close()
            except Exception:
                pass

        caminho = rpa_runtime.caminho_unico(destino, f"{prefixo}__{prefixo}.xml")
        caminho.write_bytes(conteudo)
        return rpa_runtime.extrair_zip_seguro(caminho, destino, prefixo)


async def aceitar_cookies(page: Any) -> None:
    """Fecha o banner de cookies quando estiver visivel."""
    for seletor in ("#adopt-accept-all-button", "#adopt-reject-all-button"):
        try:
            btn = page.locator(seletor)
            if await btn.count() > 0 and await btn.first.is_visible():
                await btn.first.click(timeout=3000)
                await page.wait_for_timeout(400)
                return
        except Exception:
            pass


async def goto_com_retry(page: Any, url: str) -> None:
    """Acessa uma URL com ate 3 tentativas para absorver oscilacoes transitorias."""
    for tentativa in range(1, 4):
        try:
            await page.goto(url, wait_until="domcontentloaded", timeout=60000)
            return
        except Exception as err:
            if tentativa == 3:
                raise err
            await page.wait_for_timeout(1800)


async def digitar(page: Any, locator: Any, texto: str) -> None:
    """Digita com confirmacao de preenchimento numerico caso banner intercepte teclas."""
    alvo = rpa_runtime.somente_digitos(texto)
    for _ in range(3):
        await aceitar_cookies(page)
        await locator.click()
        await locator.fill("")
        await locator.press_sequentially(texto, delay=35)
        atual = rpa_runtime.somente_digitos(await locator.input_value())
        if not alvo or atual == alvo:
            return
        await page.wait_for_timeout(400)


async def detectar_captcha_ou_msg(page: Any) -> tuple[bool, str]:
    """Identifica CAPTCHA/desafio ou mensagens de erro de autenticacao no portal."""
    tem_captcha = False
    try:
        for fr in page.frames:
            u = (fr.url or "").lower()
            if any(k in u for k in ("recaptcha", "hcaptcha", "turnstile", "captcha")):
                tem_captcha = True
                break
    except Exception:
        pass
    msg = ""
    try:
        txt = (await page.locator("body").inner_text(timeout=3000))[:2000]
        if re.search(r"captcha|nao sou um robo|não sou um robô|desafio", txt, re.I):
            tem_captcha = True
        msgs = [
            l.strip()
            for l in txt.splitlines()
            if re.search(r"inv.lid|incorret|bloquead|erro|n.o foi poss|captcha", l, re.I)
        ]
        if msgs:
            msg = " | ".join(msgs[:3])
    except Exception:
        pass
    return tem_captcha, msg


async def fazer_login(page: Any, url_login: str, cnpj: str, cpf: str, senha: str) -> None:
    """Autentica no Portal Referenciado Bradesco usando CPF, CNPJ e senha."""
    await goto_com_retry(page, url_login)
    await page.locator("#cnpjRef").wait_for(state="visible", timeout=30000)
    await page.wait_for_timeout(1000)
    await aceitar_cookies(page)

    sel = page.locator("#tipo-acesso")
    texto_sel = await sel.evaluate("s => s.options[s.selectedIndex] ? s.options[s.selectedIndex].text : ''")
    if "referenciado" not in str(texto_sel).lower():
        await sel.select_option(label="Referenciado")
        await page.wait_for_timeout(1200)
        await page.locator("#cnpjRef").wait_for(state="visible", timeout=15000)

    try:
        await page.locator("#pj").check(timeout=3000)
    except Exception:
        await page.locator("#pj").click(force=True)
    await page.wait_for_timeout(400)

    await digitar(page, page.locator("#cpfRefPJ"), cpf)
    await digitar(page, page.locator("#cnpjRef"), cnpj)
    await page.locator("#senhaRef").fill(senha)
    await page.locator("#btLoginReferenciado").click()

    fim = time.monotonic() + 40
    while time.monotonic() < fim:
        if "loginReferenciado" not in page.url and "PCBS-GerenciadorPortal" in page.url:
            await page.wait_for_load_state("domcontentloaded")
            await page.wait_for_timeout(1500)
            return
        await page.wait_for_timeout(1000)

    tem_captcha, msg_portal = await detectar_captcha_ou_msg(page)
    if tem_captcha:
        raise ErroPortalLogin("captcha", f"Captcha/desafio exigido no login Bradesco. {msg_portal}".strip())
    raise ErroPortalLogin(
        "login_falhou",
        f"Login no Bradesco Saude nao concluido. {msg_portal or 'Verifique CNPJ, CPF e senha.'}",
    )


async def achar_frame_com(page: Any, seletor: str, timeout_ms: int = 15000) -> Any:
    """Aguarda e retorna o primeiro frame contendo o seletor informado."""
    fim = time.monotonic() + timeout_ms / 1000
    while time.monotonic() < fim:
        for fr in page.frames:
            try:
                if await fr.locator(seletor).count() > 0:
                    return fr
            except Exception:
                pass
        await page.wait_for_timeout(500)
    return None


async def clicar_menu_faturamento(
    page: Any,
    url_home: str,
    padrao_item: re.Pattern[str],
    seletor_frame_pronto: str,
    nome_tela: str,
) -> Any:
    """Abre um item do menu Faturamento na home do Bradesco e aguarda o iframe ficar pronto."""
    await goto_com_retry(page, url_home)
    if "loginReferenciado" in page.url:
        raise ErroPortalLogin("login_falhou", "Sessao expirada no portal Bradesco.")
    await page.wait_for_timeout(2500)
    await aceitar_cookies(page)

    async def primeiro_visivel(locator: Any) -> Any:
        for i in range(await locator.count()):
            el = locator.nth(i)
            try:
                if await el.is_visible():
                    return el
            except Exception:
                pass
        return None

    itens = page.locator(".linha_novo_menu", has_text=padrao_item)
    botoes = page.locator("button.button_novo_menu", has_text=re.compile(r"Faturamento", re.I))
    menu = await primeiro_visivel(botoes)
    if menu is not None:
        await menu.click()
        await page.wait_for_timeout(900)

    item = await primeiro_visivel(itens)
    if item is not None:
        await item.click()
    elif await itens.count() > 0:
        await itens.first.evaluate("el => el.click()")
    else:
        raise RuntimeError(f"Menu 'Faturamento -> {nome_tela}' nao encontrado no portal Bradesco.")

    frame = await achar_frame_com(page, seletor_frame_pronto, 25000)
    if frame is None:
        raise RuntimeError(f"Tela de filtro '{nome_tela}' nao abriu.")
    return frame


def resolver_codigos_solicitados(cred: dict[str, Any], extras: dict[str, Any], params: dict[str, Any]) -> list[str]:
    """Combina codigos referenciados vindos de parametros da execucao ou credenciais."""
    codigos: list[str] = []
    for fonte in (
        params.get("codigosReferenciados"),
        extras.get("codigosReferenciados"),
        extras.get("codigoReferenciado"),
        cred.get("codigoPrestadorOperadora"),
    ):
        if isinstance(fonte, list):
            for c in fonte:
                s = str(c or "").strip()
                if s and s not in codigos:
                    codigos.append(s)
        elif fonte:
            for parte in re.split(r"[;,\s]+", str(fonte)):
                s = parte.strip()
                if s and s not in codigos:
                    codigos.append(s)
    return codigos


async def iniciar_browser_playwright(playwright_obj: Any, headless: bool) -> Any:
    """Delegacao para o inicializador compartilhado de browser no runtime RPA."""
    return await rpa_runtime.iniciar_browser_playwright(playwright_obj, headless)


async def selecionar_opcao_codigo_numerico(select_locator: Any, codigo: str) -> bool:
    """Seleciona no <select> o codigo referenciado comparando digitos sem zeros a esquerda."""
    alvo = rpa_runtime.somente_digitos(codigo).lstrip("0")
    opcoes = await select_locator.evaluate("s => Array.from(s.options).map(o => ({v: o.value, t: o.text.trim()}))")
    for o in opcoes:
        t_norm = rpa_runtime.somente_digitos(o["t"] or o["v"]).lstrip("0")
        v_norm = rpa_runtime.somente_digitos(o["v"]).lstrip("0")
        if alvo and (t_norm == alvo or v_norm == alvo):
            await select_locator.select_option(value=o["v"])
            return True
    return False
