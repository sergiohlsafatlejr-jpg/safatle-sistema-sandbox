"""Worker RPA Bradesco Saude - Download de Demonstrativos de Recurso de Glosa (XML TISS 4.03.00).

Adaptado para execucao hibrida Node <-> Python (STDIN/STDOUT) sem arquivos locais,
sem prompts interativos (input()) e com gravacao estritamente confinada em outputDir.
"""

from __future__ import annotations

import asyncio
import datetime
import hashlib
from pathlib import Path
import re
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
from cassi_recurso import validar_xml_cassi_bytes

JS_EXTRAIR_ESTADO_FRAME = """() => {
    const msgEl = Array.from(document.querySelectorAll('td.portaltexto11 strong, strong'))
        .map(e => e.innerText.trim())
        .find(t => /nenhum registro|n.o foram encontrados|per.odo|inv.lid|obrigat/i.test(t)) || '';

    const selPag = document.querySelector("select[name='paginador.pagina']");
    let pagAtual = 1;
    let totalPaginas = 1;
    if (selPag && selPag.options.length > 0) {
        totalPaginas = selPag.options.length;
        const val = parseInt(selPag.value, 10);
        if (!isNaN(val)) pagAtual = val;
    }

    const linhas = [];
    document.querySelectorAll('[data-robo-xml]').forEach(e => e.removeAttribute('data-robo-xml'));
    let idx = 0;
    document.querySelectorAll('tr.linhapar, tr.linhaimpar').forEach(tr => {
        const tds = Array.from(tr.querySelectorAll('td'));
        if (tds.length < 3) return;
        const protocolo = (tds[0].innerText || '').trim();
        if (!/^\\d+$/.test(protocolo)) return;
        const dataEnvio = (tds[1].innerText || '').trim();
        const btn = tds[2].querySelector("input[type='button'], button, a");
        let versao = '';
        let seqDemo = '';
        let revisao = '';
        if (btn) {
            versao = ((btn.value || '') + ' ' + (btn.innerText || '')).trim();
            const onclick = btn.getAttribute('onclick') || '';
            const m = onclick.match(/seqDemonstrativo=(\\d+)/);
            if (m) seqDemo = m[1];
            // seqDemonstrativo e versao de XML nao comprovam revisao do recurso.
            const campo = btn.form && tr.contains(btn.form)
                ? btn.form.elements.namedItem('numeroProtocoloRevisao') : null;
            const mr = onclick.match(/[?&]numeroProtocoloRevisao=(\\d+)(?:[&'"\\s)]|$)/);
            revisao = String(campo?.value || (mr ? mr[1] : '')).trim();
            btn.setAttribute('data-robo-xml', String(idx));
        }
        linhas.push({
            idx: idx,
            protocolo: protocolo,
            data_envio: dataEnvio,
            versao: versao,
            seq_demo: seqDemo,
            revisao: revisao,
        });
        idx++;
    });

    return {
        msg: msgEl,
        pag_atual: pagAtual,
        total_paginas: linhas.length > 0 ? totalPaginas : 0,
        linhas: linhas,
    };
}"""


def limitar_data_hoje(data_str: str) -> str:
    """Garante que a data nao ultrapasse hoje, evitando erro no modulo SCAM."""
    dt = datetime.datetime.strptime(data_str, "%d/%m/%Y").date()
    hoje = datetime.date.today()
    return (hoje if dt > hoje else dt).strftime("%d/%m/%Y")


async def achar_frame_recurso(page: Any, timeout_ms: int = 15000) -> Any:
    return await achar_frame_com(page, "#seqOperadoraSaude", timeout_ms)


async def abrir_demonstrativo_recurso(page: Any, url_home: str) -> Any:
    return await clicar_menu_faturamento(
        page,
        url_home,
        re.compile(r"Demonstrativo\s+de\s+Recurso\s+de\s+Glosa", re.I),
        "#seqOperadoraSaude",
        "Demonstrativo de Recurso de Glosa",
    )


async def listar_operadoras(frame: Any) -> list[dict[str, str]]:
    opcoes = await frame.locator("#seqOperadoraSaude").evaluate(
        "s => Array.from(s.options).map(o => ({v: o.value, t: o.text.trim()}))"
    )
    return [o for o in opcoes if o["v"] and "selecione" not in o["t"].lower()]


async def listar_codigos_referenciados(frame: Any) -> list[str]:
    opcoes = await frame.locator("select[name='codPrestadoraServico']").evaluate(
        "s => Array.from(s.options).map(o => ({v: o.value, t: o.text.trim()}))"
    )
    codigos: list[str] = []
    for o in opcoes:
        val = o["t"] or o["v"]
        if o["v"] and rpa_runtime.somente_digitos(val):
            codigos.append(val)
    return codigos


async def extrair_estado_frame(frame: Any) -> dict[str, Any]:
    return await frame.evaluate(JS_EXTRAIR_ESTADO_FRAME)


async def aguardar_transicao_frame(page: Any, timeout_s: float = 30.0) -> Any:
    import time

    fim = time.monotonic() + timeout_s
    while time.monotonic() < fim:
        await page.wait_for_timeout(350)
        fr = await achar_frame_recurso(page, 2000)
        if fr is None:
            continue
        try:
            pronto = await fr.evaluate(
                "() => !window.__robo_aguardando && document.readyState === 'complete'"
            )
            if pronto:
                return fr
        except Exception:
            pass
    return await achar_frame_recurso(page, 3000)


async def pesquisar_recurso(
    page: Any,
    frame: Any,
    operadora_val: str,
    codigo: str,
    data_inicial: str,
    data_final: str,
    dialogos: list[str],
) -> tuple[Any, dict[str, Any]]:
    dialogos.clear()
    d1, m1, a1 = data_inicial.strip().split("/")
    d2, m2, a2 = data_final.strip().split("/")

    await frame.evaluate(
        """() => {
            const s = document.querySelector("select[name='paginador.pagina']");
            if (s) s.remove();
            window.__robo_aguardando = true;
        }"""
    )

    await frame.locator("#seqOperadoraSaude").select_option(value=operadora_val)
    if not await selecionar_opcao_codigo_numerico(frame.locator("select[name='codPrestadoraServico']"), codigo):
        raise RuntimeError(f"Nao foi possivel selecionar o Codigo Referenciado {codigo}.")

    campos = (
        ("input[name='dataEnvioDe.dia']", d1),
        ("input[name='dataEnvioDe.mes']", m1),
        ("input[name='dataEnvioDe.ano']", a1),
        ("input[name='dataEnvioAte.dia']", d2),
        ("input[name='dataEnvioAte.mes']", m2),
        ("input[name='dataEnvioAte.ano']", a2),
    )
    for seletor, valor in campos:
        await frame.locator(seletor).fill(valor)

    await frame.locator("input[value='pesquisar' i], button:has-text('pesquisar')").first.click()

    fr_novo = await aguardar_transicao_frame(page, 30.0)
    if fr_novo is None:
        raise RuntimeError("Pesquisa sem frame de resposta.")
    estado = await extrair_estado_frame(fr_novo)
    if not estado.get("linhas") and not re.search(r"nenhum registro|n.o foram encontrados", str(estado.get("msg") or ""), re.I):
        raise RuntimeError("Pesquisa sem resposta conclusiva.")
    return fr_novo, estado


async def ir_para_pagina_recurso(page: Any, frame: Any, numero_pagina: int) -> tuple[Any, dict[str, Any]]:
    sel = frame.locator("select[name='paginador.pagina']")
    if await sel.count() == 0:
        raise RuntimeError("Seletor de paginacao indisponivel.")

    await frame.evaluate("() => { window.__robo_aguardando = true; }")
    await sel.select_option(value=str(numero_pagina))

    fr_novo = await aguardar_transicao_frame(page, 30.0)
    if fr_novo is None:
        raise RuntimeError("Paginacao sem resposta.")
    estado = await extrair_estado_frame(fr_novo)
    return fr_novo, estado


async def baixar_item_recurso(
    page: Any,
    capt: CapturadorDownloads,
    codigo: str,
    op_val: str,
    linha: dict[str, Any],
    destino: Path,
) -> list[Path]:
    fr = await achar_frame_recurso(page, 8000)
    if fr is None:
        raise RuntimeError("Frame do Demonstrativo de Recurso nao encontrado.")
    estado = await extrair_estado_frame(fr)
    alvos = [
            l
            for l in estado["linhas"]
            if l["protocolo"] == linha["protocolo"]
            and l.get("seq_demo") == linha.get("seq_demo")
            and l.get("revisao") == linha.get("revisao")
            and l.get("versao") == linha.get("versao")
    ]
    if len(alvos) != 1 or not linha.get("revisao") or not linha.get("versao"):
        raise RuntimeError("Selecao de recurso/revisao XML ausente ou ambigua.")
    alvo = alvos[0]

    botao = fr.locator(f'[data-robo-xml="{alvo["idx"]}"]')
    capt.limpar()
    await botao.click()

    protocolo = linha["protocolo"]
    seq_demo = linha.get("seq_demo", "")
    sulfixo = f"_{seq_demo}" if seq_demo else ""
    prefixo = rpa_runtime.sanitizar_nome_arquivo(f"{codigo}_{op_val}_{protocolo}{sulfixo}")
    return await capt.salvar(destino, prefixo)


def manifesto_recurso_bradesco(caminhos: list[Path], destino: Path, linha: dict[str, Any],
                               cred: dict[str, Any]) -> dict[str, str]:
    """Uma selecao deve comprovar exatamente um recibo, nunca inferido do filename."""
    if len(caminhos) != 1:
        raise ValueError("Recurso exige exatamente um XML correlacionado.")
    arq = caminhos[0]
    if (arq.is_symlink() or arq.resolve() != arq or arq.parent != destino
            or not arq.is_file() or arq.suffix.lower() != ".xml"
            or arq.stat().st_size > rpa_runtime.MAX_DOWNLOAD_BYTES):
        raise ValueError("Arquivo de recurso fora do contrato seguro.")
    protocolo = str(linha.get("protocolo") or "").strip()
    revisao = str(linha.get("revisao") or "").strip()
    dados = arq.read_bytes()
    if not validar_xml_cassi_bytes(dados, protocolo, revisao,
                                   str(cred.get("codigoPrestadorOperadora") or "").strip(),
                                   str(cred.get("registroAns") or "").strip()):
        raise ValueError("Correlacao documental do recurso/revisao nao comprovada.")
    return {"arquivoXml": arq.name, "protocoloRecurso": protocolo, "revisao": revisao,
            "sha256": hashlib.sha256(dados).hexdigest()}


async def executar() -> dict[str, Any]:
    log = rpa_runtime.configurar_logger("bradesco_recurso")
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

    dt_ini_obj = datetime.datetime.strptime(data_ini, "%d/%m/%Y").date()
    hoje = datetime.date.today()
    if dt_ini_obj > hoje:
        return rpa_runtime.anexar_correlacao({
            "ok": True,
            "status": "sem_dados",
            "mensagem": f"Periodo {data_ini} a {data_fim} esta no futuro; nenhum recurso consultado.",
            "arquivos": [],
            "evidencias": [],
            "itens": [],
            "metricas": {"periodo": f"{data_ini} a {data_fim}", "arquivosBaixados": 0},
        }, correlation_id)
    data_fim = limitar_data_hoje(data_fim)

    filtro_operadora = str(params.get("operadoraFiltro") or extras.get("operadoraFiltro") or "").strip()
    if filtro_operadora.lower() in ("todas", "all", "*"):
        filtro_operadora = ""

    codigos_solicitados = resolver_codigos_solicitados(cred, extras, params)
    limite = int(params["limite"]) if params.get("limite") else None
    versao_filtro = str(params.get("versao") or "").strip() or None

    log.info(
        f"Iniciando Bradesco Recurso de Glosa | CNPJ={rpa_runtime.mascarar_segredo(cnpj)} "
        f"| Periodo={data_ini} a {data_fim} | headless={headless}"
    )

    arquivos_baixados: list[str] = []
    evidencias: list[str] = []
    itens_info: list[dict[str, Any]] = []
    total_encontrados = 0
    total_erros = 0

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
            frame = await abrir_demonstrativo_recurso(page, url_home)

            todas_operadoras = await listar_operadoras(frame)
            if not todas_operadoras:
                raise RuntimeError("Nenhuma operadora localizada no filtro de recursos do Bradesco.")

            if filtro_operadora:
                termo_op = filtro_operadora.lower()
                operadoras_exec = [
                    o for o in todas_operadoras if termo_op in o["t"].lower() or termo_op == o["v"].lower()
                ]
                if not operadoras_exec:
                    raise RuntimeError(f"Operadora '{filtro_operadora}' nao encontrada no portal Bradesco.")
            else:
                operadoras_exec = todas_operadoras

            disponiveis = await listar_codigos_referenciados(frame)
            if not disponiveis:
                raise RuntimeError("Nenhum codigo referenciado localizado no modulo de recursos do Bradesco.")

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
                        "Codigo do prestador configurado nao encontrado no modulo de recursos do Bradesco."
                    )
            else:
                if len(disponiveis) == 1:
                    a_processar = disponiveis
                else:
                    raise RuntimeError(
                        "Credencial sem codigoPrestadorOperadora configurado e multiplos referenciados disponiveis no Bradesco."
                    )

            for codigo in a_processar:
                for op in operadoras_exec:
                    op_val, op_nome = op["v"], op["t"]
                    fr_atual = await achar_frame_recurso(page, 3000)
                    if fr_atual is None:
                        fr_atual = await abrir_demonstrativo_recurso(page, url_home)

                    try:
                        fr_res, estado = await pesquisar_recurso(
                            page, fr_atual, op_val, codigo, data_ini, data_fim, dialogos
                        )
                    except Exception as err_pesq:
                        log.warning(f"Erro ao pesquisar codigo {codigo} / operadora {op_nome}: {err_pesq}")
                        total_erros += 1
                        continue

                    if fr_res is None or not estado["linhas"]:
                        if fr_res is None:
                            total_erros += 1
                        continue

                    total_paginas = estado["total_paginas"] or 1
                    baixados_lote = 0

                    for pagina in range(1, total_paginas + 1):
                        if limite and baixados_lote >= limite:
                            break
                        if pagina > 1:
                            fr_res, estado = await ir_para_pagina_recurso(page, fr_res, pagina)
                            if fr_res is None or not estado["linhas"]:
                                total_erros += 1
                                break

                        linhas = estado["linhas"]
                        total_encontrados += len(linhas)

                        for linha in linhas:
                            if limite and baixados_lote >= limite:
                                break
                            protocolo = linha["protocolo"]
                            if not linha["versao"]:
                                total_erros += 1
                                continue
                            if versao_filtro and linha["versao"] != versao_filtro:
                                continue
                            try:
                                caminhos = await baixar_item_recurso(
                                    page, capt, codigo, op_val, linha, output_dir
                                )
                                manifesto = manifesto_recurso_bradesco(caminhos, output_dir, linha, cred)
                                if manifesto["arquivoXml"] in arquivos_baixados:
                                    raise ValueError("Arquivo de recurso duplicado.")
                                arquivos_baixados.append(manifesto["arquivoXml"])
                                itens_info.append(manifesto)
                                baixados_lote += 1
                            except Exception as err_dl:
                                log.error(f"Erro ao baixar recurso protocolo {protocolo}: {err_dl}")
                                total_erros += 1
                                ev = await rpa_runtime.salvar_evidencia(page, output_dir, f"rec_dl_{protocolo}")
                                if ev:
                                    evidencias.append(ev)

            status_final = "erro" if total_erros else ("sucesso" if arquivos_baixados else "sem_dados")
            return rpa_runtime.anexar_correlacao({
                "ok": total_erros == 0,
                "status": status_final,
                "mensagem": (
                    f"Bradesco Recursos concluido: {len(arquivos_baixados)} XML(s) baixado(s) no periodo {data_ini} a {data_fim}."
                    if arquivos_baixados
                    else f"Nenhum demonstrativo de recurso XML disponivel no Bradesco para {data_ini} a {data_fim}."
                ),
                "arquivos": arquivos_baixados,
                "evidencias": evidencias,
                "itens": itens_info,
                "metricas": {
                    "periodo": f"{data_ini} a {data_fim}",
                    "codigosProcessados": len(a_processar),
                    "operadorasConsultadas": len(operadoras_exec),
                    "protocolosEncontrados": total_encontrados,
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
