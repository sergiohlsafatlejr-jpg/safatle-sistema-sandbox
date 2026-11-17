"""Worker RPA CASSI - Consulta e download de XMLs de Resposta de Recurso de Glosa (TISS 4.01.00).

Adaptado para execucao hibrida Node <-> Python (STDIN/STDOUT) sem Excel intermediario,
sem prompts interativos (input()) e com gravacao estritamente confinada em outputDir.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
from pathlib import Path
import re
from typing import Any
import xml.etree.ElementTree as ET

from playwright.async_api import async_playwright

import rpa_runtime

URL_LOGIN_PADRAO = "https://servicosonline.cassi.com.br/Autenticacao/Login?perfil=Prestador"
URL_TELA4 = "https://servicosonline.cassi.com.br/Prestador/RecursoRevisaoPagamento/TISS/ProtocoloEmAndamento"

JS_FILTRAR = """async (proto) => {
  const form = document.querySelector('#formFiltrosProtocolos');
  if (!form) return {ok: false, motivo: 'sem_form'};
  const fd = new FormData(form);
  fd.set('IdProtocoloPagamento', proto);
  const r = await fetch(form.action, {
    method: 'POST',
    headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams(fd).toString()
  });
  if (r.ok !== true || !Number.isInteger(r.status) || r.status < 200 || r.status >= 300) {
    return {ok: false, motivo: 'http_consulta', status: r.status};
  }
  const html = await r.text();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  if (!doc.querySelector('#formFiltrosProtocolos')) return {ok: false, motivo: 'sessao', status: r.status};
  const txt = el => (el ? el.textContent : '').replace(/\\s+/g, ' ').trim();
  const rows = [...doc.querySelectorAll('table tbody tr')].map(tr => {
    const td = [...tr.querySelectorAll('td')].map(txt);
    if (td.length < 10 || !/^\\d+$/.test(td[0])) return null;
    const val = n => tr.querySelector('form input[name="' + n + '"]')?.value || '';
    return {
      protocolo_recurso: td[0],
      situacao: td[1],
      tipo: td[2],
      protocolo_pagamento: td[3],
      dt_recebimento: td[4],
      dt_pagamento: td[5],
      qtd_guias: td[6],
      vlr_glosado: td[7],
      vlr_recursado: td[8],
      vlr_acatado: td[9],
      revisao: val('numeroProtocoloRevisao'),
      data_pagamento: val('dataPagamento')
    };
  }).filter(Boolean);
  const pag = doc.querySelector('#paginacao')?.value || '1|1';
  return {ok: true, rows: rows, paginacao: pag};
}"""

JS_EXPORTAR_XML = """async ([endpoint, numero, dtPag]) => {
  try {
    const r = await fetch('/Prestador/RecursoRevisaoPagamento/TISS/' + endpoint + '/ExportarPara', {
      method: 'POST',
      headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({
        numeroProtocolo: numero,
        botaoPressionado: 'XML',
        dataPagamento: dtPag || ''
      }).toString()
    });
    if (!r.ok) return {ok: false, status: r.status};
    const max = 16 * 1024 * 1024;
    const declared = r.headers.get('content-length');
    if (declared && (!/^[0-9]+$/.test(declared) || Number(declared) > max)) return {ok:false};
    if (!r.body) return {ok:false};
    const reader = r.body.getReader();
    const chunks = []; let total = 0;
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) { await reader.cancel(); return {ok:false}; }
      chunks.push(value);
    }
    const u = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { u.set(chunk, offset); offset += chunk.byteLength; }
    let bin = '';
    for (let i = 0; i < u.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    }
    return {ok: true, b64: btoa(bin)};
  } catch (e) {
    return {ok: false, erro: String(e)};
  }
}"""


class ErroCassiLogin(RuntimeError):
    """Erro tipado para falhas de autenticacao ou captcha no portal CASSI."""

    def __init__(self, status: str, mensagem: str) -> None:
        super().__init__(mensagem)
        self.status = status


async def goto_com_retry(page: Any, url: str) -> None:
    for tentativa in range(1, 4):
        try:
            await page.goto(url, wait_until="domcontentloaded", timeout=35000)
            return
        except Exception as err:
            if tentativa == 3:
                raise err
            await page.wait_for_timeout(1800)


async def detectar_erro_login_cassi(page: Any) -> tuple[bool, str]:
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
        seletores_err = page.locator(".validation-summary-errors, .alert-danger, .toast-error")
        if await seletores_err.count() > 0:
            msg = (await seletores_err.first.inner_text(timeout=2000)).strip()
        if not msg:
            txt = (await page.locator("body").inner_text(timeout=2000))[:1500]
            if re.search(r"captcha|nao sou um robo|não sou um robô", txt, re.I):
                tem_captcha = True
            linhas = [
                l.strip()
                for l in txt.splitlines()
                if re.search(r"inv.lid|incorret|bloquead|erro|autentica", l, re.I)
            ]
            if linhas:
                msg = " | ".join(linhas[:3])
    except Exception:
        pass
    return tem_captcha, msg


async def fazer_login(
    page: Any,
    url_login: str,
    cnpj: str,
    senha: str,
    hosts_permitidos: tuple[str, ...] | None = None,
) -> None:
    hosts = hosts_permitidos or rpa_runtime.resolver_hosts_permitidos("CASSI")
    rpa_runtime.validar_url_destino_portal(url_login, hosts, verificar_dns=True)
    await goto_com_retry(page, url_login)
    rpa_runtime.validar_contexto_antes_de_credenciais(page, hosts)
    btn_prestador = page.locator("button.prestador.perfil")
    await btn_prestador.wait_for(state="visible", timeout=20000)
    await page.wait_for_function(
        "() => typeof window.login !== 'undefined' && typeof window.index !== 'undefined'",
        timeout=20000,
    )
    await btn_prestador.click()

    cpf_input = page.locator("#cpfCnpj")
    await cpf_input.wait_for(state="visible", timeout=20000)
    await rpa_runtime.validar_formulario_efetivo(page, cpf_input, page.locator("#btnAutenticar"), hosts)
    await cpf_input.fill(cnpj)
    await rpa_runtime.validar_formulario_efetivo(page, cpf_input, page.locator("#btnAutenticar"), hosts)
    await page.locator("#btnAutenticar").click()

    senha_input = page.locator("#senha")
    try:
        await senha_input.wait_for(state="visible", timeout=15000)
    except Exception:
        tem_captcha, msg = await detectar_erro_login_cassi(page)
        if tem_captcha:
            raise ErroCassiLogin("captcha", f"Captcha exigido na etapa de CNPJ CASSI. {msg}".strip())
        raise ErroCassiLogin("login_falhou", f"CNPJ nao autenticado na CASSI. {msg}".strip())

    await rpa_runtime.validar_formulario_efetivo(page, senha_input, page.locator("#btnEntrar"), hosts)
    await senha_input.fill(senha)
    await rpa_runtime.validar_formulario_efetivo(page, senha_input, page.locator("#btnEntrar"), hosts)
    await page.locator("#btnEntrar").click()

    try:
        await page.wait_for_url("**/PortalServicos/Prestador**", timeout=30000)
    except Exception:
        tem_captcha, msg = await detectar_erro_login_cassi(page)
        if tem_captcha:
            raise ErroCassiLogin("captcha", f"Captcha exigido no login CASSI. {msg}".strip())
        raise ErroCassiLogin(
            "login_falhou",
            f"Login CASSI nao concluido. {msg or 'Verifique CNPJ e senha.'}",
        )

    rpa_runtime.validar_contexto_antes_de_credenciais(page, hosts)
    await page.wait_for_timeout(1800)
    btn_fechar = page.locator("#modal-mensagem button.btn-modal-mensagem")
    try:
        if await btn_fechar.count() > 0 and await btn_fechar.first.is_visible():
            await btn_fechar.first.click(force=True)
            await page.wait_for_timeout(400)
    except Exception:
        pass


async def abrir_tela_filtro(
    page: Any, hosts_permitidos: tuple[str, ...] | None = None
) -> None:
    hosts = hosts_permitidos or rpa_runtime.resolver_hosts_permitidos("CASSI")
    rpa_runtime.validar_url_destino_portal(URL_TELA4, hosts, verificar_dns=True)
    await goto_com_retry(page, URL_TELA4)
    await page.locator("#formFiltrosProtocolos").wait_for(state="attached", timeout=20000)
    action = await page.locator("#formFiltrosProtocolos").get_attribute("action")
    rpa_runtime.validar_contexto_antes_de_credenciais(page, hosts, form_action=action or URL_TELA4)


async def consultar_protocolo(
    page: Any, protocolo: str, hosts_permitidos: tuple[str, ...] | None = None
) -> dict[str, Any]:
    hosts = hosts_permitidos or rpa_runtime.resolver_hosts_permitidos("CASSI")
    if await page.locator("#formFiltrosProtocolos").count() == 0:
        await abrir_tela_filtro(page, hosts)
    action = await page.locator("#formFiltrosProtocolos").get_attribute("action")
    rpa_runtime.validar_contexto_antes_de_credenciais(page, hosts, form_action=action or URL_TELA4)
    res = await page.evaluate(JS_FILTRAR, protocolo)
    if res and not res.get("ok") and res.get("motivo") in ("sem_form", "sessao"):
        await abrir_tela_filtro(page, hosts)
        action = await page.locator("#formFiltrosProtocolos").get_attribute("action")
        rpa_runtime.validar_contexto_antes_de_credenciais(page, hosts, form_action=action or URL_TELA4)
        res = await page.evaluate(JS_FILTRAR, protocolo)
    return res or {"ok": False, "motivo": "resposta_vazia"}


def validar_xml_cassi_bytes(dados: bytes, protocolo_recurso: str = "", revisao: str = "",
                           prestador: str = "", registro_ans: str = "") -> bool:
    if not dados or len(dados) > rpa_runtime.MAX_DOWNLOAD_BYTES:
        return False
    if b"<!entity" in dados.lower() or b"<!doctype" in dados.lower():
        return False
    try:
        raiz = ET.fromstring(dados)
        for el in raiz.iter():
            el.tag = el.tag.split("}")[-1]
        if raiz.tag != "mensagemTISS":
            return False
        recibos = raiz.findall("./operadoraParaPrestador/respostaRecursoGlosa/reciboGlosa")
        if len(recibos) != 1 or raiz.findtext("./cabecalho/identificacaoTransacao/tipoTransacao") != "RESPOSTA_RECURSO_GLOSA":
            return False
        if raiz.findtext("./cabecalho/Padrao") not in ("4.01.00", "4.03.00"):
            return False
        recibo = recibos[0]
        def unico(tag: str) -> str:
            elementos = recibo.findall(tag)
            return (elementos[0].text or "").strip() if len(elementos) == 1 else ""
        # O numeroProtocolo TISS identifica o recurso/revisao, nao o protocolo de pagamento.
        numero = unico("numeroProtocolo")
        return bool(protocolo_recurso and revisao and protocolo_recurso == revisao == numero
                    and prestador and unico("codigoPrestador") == prestador
                    and registro_ans and unico("registroANS") == registro_ans)
    except (ET.ParseError, ValueError):
        return False


async def exportar_xml_recurso(
    page: Any,
    revisao: str,
    dt_pag: str,
    hosts_permitidos: tuple[str, ...] | None = None,
) -> bytes | None:
    hosts = hosts_permitidos or rpa_runtime.resolver_hosts_permitidos("CASSI")
    endpoint_export = "/Prestador/RecursoRevisaoPagamento/TISS/DemonstrativoRecursoGlosa/ExportarPara"
    for _ in range(2):
        rpa_runtime.validar_contexto_antes_de_credenciais(page, hosts, form_action=endpoint_export)
        res = await page.evaluate(JS_EXPORTAR_XML, ["DemonstrativoRecursoGlosa", revisao, dt_pag])
        if res and res.get("ok") and res.get("b64"):
            if not isinstance(res["b64"], str) or len(res["b64"]) > 4 * ((rpa_runtime.MAX_DOWNLOAD_BYTES + 2) // 3):
                raise ValueError("Resposta codificada excede limite bruto.")
            dados = base64.b64decode(res["b64"], validate=True)
            if len(dados) <= rpa_runtime.MAX_DOWNLOAD_BYTES:
                return dados
        await page.wait_for_timeout(900)
    return None


def limpar_lista_protocolos(bruto: Any) -> list[str]:
    itens: list[str] = []
    if isinstance(bruto, list):
        for p in bruto:
            val = re.sub(r"\s+", "", str(p or ""))
            if val and val not in itens:
                itens.append(val)
    elif isinstance(bruto, str):
        for parte in re.split(r"[,;\s]+", bruto):
            val = parte.strip()
            if val and val not in itens:
                itens.append(val)
    return itens


async def executar() -> dict[str, Any]:
    log = rpa_runtime.configurar_logger("cassi_recurso")
    payload = rpa_runtime.ler_payload_stdin()
    correlation_id = rpa_runtime.extrair_correlacao_payload(payload)
    hosts_permitidos = rpa_runtime.resolver_hosts_permitidos("CASSI")

    output_dir = rpa_runtime.garantir_diretorio_seguro(payload.get("outputDir", ""))
    headless = rpa_runtime.resolver_headless(payload)

    cred = payload.get("credenciais") or {}
    extras = cred.get("parametrosExtras") or {}
    params = payload.get("parametros") or {}

    url_login = str(cred.get("url") or URL_LOGIN_PADRAO).strip() or URL_LOGIN_PADRAO
    cnpj = rpa_runtime.somente_digitos(extras.get("cnpj") or cred.get("login"))
    senha = str(cred.get("senha") or "").strip()

    if not cnpj or not senha:
        return rpa_runtime.anexar_correlacao({
            "ok": False,
            "status": "erro",
            "mensagem": "CASSI exige CNPJ/usuario (login) e senha para consultar retornos.",
            "arquivos": [],
            "evidencias": [],
            "itens": [],
            "metricas": {},
        }, correlation_id)

    try:
        rpa_runtime.validar_url_destino_portal(url_login, hosts_permitidos, verificar_dns=True)
        rpa_runtime.validar_url_destino_portal(URL_TELA4, hosts_permitidos, verificar_dns=True)
    except Exception as err_url:
        return rpa_runtime.anexar_correlacao({
            "ok": False,
            "status": "erro",
            "mensagem": rpa_runtime.sanitizar_mensagem_erro(err_url, (senha, cnpj)),
            "arquivos": [],
            "evidencias": [],
            "itens": [],
            "metricas": {},
        }, correlation_id)

    protocolos = limpar_lista_protocolos(params.get("protocolos"))
    limite = int(params["limite"]) if params.get("limite") else None
    if limite and limite > 0:
        protocolos = protocolos[:limite]

    if not protocolos:
        return rpa_runtime.anexar_correlacao({
            "ok": True,
            "status": "sem_dados",
            "mensagem": "Nenhum protocolo informado para consulta de retorno na CASSI.",
            "arquivos": [],
            "evidencias": [],
            "itens": [],
            "metricas": {"protocolosConsultados": 0, "arquivosBaixados": 0},
        }, correlation_id)

    log.info(
        f"Iniciando CASSI Recurso de Glosa | CNPJ={rpa_runtime.mascarar_segredo(cnpj)} "
        f"| Protocolos={len(protocolos)} | headless={headless}"
    )

    arquivos_baixados: list[str] = []
    evidencias: list[str] = []
    itens_info: list[dict[str, Any]] = []
    com_recurso = 0
    sem_recurso = 0
    em_analise = 0
    erros = 0

    async with async_playwright() as p:
        browser = await rpa_runtime.iniciar_browser_playwright(p, headless)
        context = await browser.new_context(
            accept_downloads=False,
            service_workers="block",
            viewport={"width": 1366, "height": 768},
            locale="pt-BR",
        )
        await rpa_runtime.configurar_politica_navegacao_contexto(context, hosts_permitidos)
        page = await context.new_page()

        try:
            await fazer_login(page, url_login, cnpj, senha, hosts_permitidos=hosts_permitidos)
            await abrir_tela_filtro(page, hosts_permitidos)

            for proto in protocolos:
                res = await consultar_protocolo(page, proto, hosts_permitidos)
                if not res.get("ok"):
                    erros += 1
                    itens_info.append(
                        {
                            "protocoloPagamento": proto,
                            "statusConsulta": "erro",
                            "motivo": res.get("motivo", "falha_consulta"),
                        }
                    )
                    continue

                # O portal nao fornece aqui contrato comprovado de proxima pagina
                # (form/action/escopo). Nao apresentar resultado parcial como completo.
                if res.get("paginacao") != "1|1":
                    erros += 1
                    itens_info.append({"protocoloPagamento": proto,
                                       "statusConsulta": "erro",
                                       "motivo": "paginacao_nao_comprovada"})
                    continue

                rows = res.get("rows") or []
                if not rows:
                    sem_recurso += 1
                    itens_info.append(
                        {
                            "protocoloPagamento": proto,
                            "statusConsulta": "sem_recurso",
                        }
                    )
                    continue

                com_recurso += 1
                for r in rows:
                    proto_ret = rpa_runtime.somente_digitos(r.get("protocolo_pagamento")).lstrip("0")
                    proto_req = rpa_runtime.somente_digitos(proto).lstrip("0")
                    if not proto_ret or not proto_req or proto_ret != proto_req:
                        erros += 1
                        itens_info.append(
                            {
                                "protocoloPagamento": proto,
                                "protocoloRecurso": str(r.get("protocolo_recurso") or "").strip(),
                                "statusConsulta": "erro_protocolo_divergente",
                            }
                        )
                        continue

                    revisao = str(r.get("revisao") or "").strip()
                    proto_rec = str(r.get("protocolo_recurso") or "").strip()
                    situacao = str(r.get("situacao") or "").strip()

                    if not revisao:
                        em_analise += 1
                        itens_info.append(
                            {
                                "protocoloPagamento": proto,
                                "protocoloRecurso": proto_rec,
                                "situacao": situacao,
                                "statusConsulta": "sem_xml_resposta",
                            }
                        )
                        continue

                    dados = await exportar_xml_recurso(
                        page, revisao, str(r.get("data_pagamento") or ""), hosts_permitidos
                    )
                    if not dados:
                        erros += 1
                        itens_info.append(
                            {
                                "protocoloPagamento": proto,
                                "protocoloRecurso": proto_rec,
                                "situacao": situacao,
                                "statusConsulta": "erro_download_xml",
                            }
                        )
                        continue

                    if not validar_xml_cassi_bytes(dados, proto_rec, revisao,
                                                   str(cred.get("codigoPrestadorOperadora") or "").strip(),
                                                   str(cred.get("registroAns") or "").strip()):
                        erros += 1
                        continue
                    proto_seg = rpa_runtime.sanitizar_nome_arquivo(proto, "proto")
                    rec_seg = rpa_runtime.sanitizar_nome_arquivo(proto_rec or revisao, "rec")
                    nome_xml = f"{proto_seg}__recurso_{rec_seg}.xml"
                    destino = rpa_runtime.caminho_unico(output_dir, nome_xml)
                    destino.write_bytes(dados)
                    arquivos_baixados.append(destino.name)
                    itens_info.append(
                        {
                            "protocoloPagamento": proto,
                            "protocoloRecurso": proto_rec,
                            "revisao": revisao,
                            "sha256": hashlib.sha256(dados).hexdigest(),
                            "situacao": situacao,
                            "vlrRecursado": r.get("vlr_recursado", ""),
                            "vlrAcatado": r.get("vlr_acatado", ""),
                            "arquivoXml": destino.name,
                            "statusConsulta": "xml_baixado",
                        }
                    )

                await page.wait_for_timeout(200)

            status_final = "erro" if erros else ("sucesso" if arquivos_baixados else "sem_dados")
            return rpa_runtime.anexar_correlacao({
                "ok": erros == 0,
                "status": status_final,
                "mensagem": (
                    f"CASSI Recursos concluido: {len(arquivos_baixados)} XML(s) de resposta baixado(s) em {len(protocolos)} protocolo(s)."
                    if arquivos_baixados
                    else f"Nenhum XML de resposta disponivel nos {len(protocolos)} protocolo(s) consultados na CASSI."
                ),
                "arquivos": arquivos_baixados,
                "evidencias": evidencias,
                "itens": itens_info,
                "metricas": {
                    "protocolosConsultados": len(protocolos),
                    "comRecurso": com_recurso,
                    "semRecurso": sem_recurso,
                    "semXmlResposta": em_analise,
                    "arquivosBaixados": len(arquivos_baixados),
                    "erros": erros,
                },
            }, correlation_id)

        except ErroCassiLogin as err_login:
            ev = await rpa_runtime.salvar_evidencia(page, output_dir, err_login.status)
            if ev:
                evidencias.append(ev)
            return rpa_runtime.anexar_correlacao({
                "ok": False,
                "status": err_login.status,
                "mensagem": rpa_runtime.sanitizar_mensagem_erro(err_login, (senha, cnpj)),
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
                "mensagem": rpa_runtime.sanitizar_mensagem_erro(err, (senha, cnpj)),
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
