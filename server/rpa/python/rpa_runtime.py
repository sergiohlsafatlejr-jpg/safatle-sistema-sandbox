"""Runtime compartilhado para workers Python RPA acionados pelo Node via STDIN/STDOUT.

Regras de seguranca e isolamento:
- Credenciais e parametros chegam exclusivamente via JSON em sys.stdin (nunca argv/arquivo/env).
- Logs humanos vao apenas para sys.stderr; sys.stdout emite somente o envelope JSON final.
- Arquivos gravados ou extraidos sao confinados ao outputDir isolado por job.
"""

from __future__ import annotations

import datetime
import asyncio
import http.client
import ssl
import ipaddress
import json
import logging
import os
from pathlib import Path, PurePosixPath
import re
import socket
import stat
import sys
import threading
from typing import Any, Callable, Iterable
from urllib.parse import urljoin, urlparse
import zipfile


RESULT_BEGIN = "__RPA_RESULT_BEGIN__"
RESULT_END = "__RPA_RESULT_END__"


def garantir_utf8_stdio() -> None:
    """Evita UnicodeEncodeError/UnicodeDecodeError no console cp1252 do Windows."""
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        try:
            if hasattr(stream, "reconfigure"):
                stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


def configurar_logger(nome: str) -> logging.Logger:
    """Configura logger escrevendo exclusivamente em stderr."""
    garantir_utf8_stdio()
    log = logging.getLogger(nome)
    log.setLevel(logging.INFO)
    log.propagate = False
    if not log.handlers:
        handler = logging.StreamHandler(sys.stderr)
        class FormatoMinimo(logging.Formatter):
            def format(self, record: Any) -> str:
                return "RPA_EVENTO_" + record.levelname
        handler.setFormatter(FormatoMinimo())
        log.addHandler(handler)
    return log


class OrcamentoDownload:
    """Orcamento bruto cumulativo, cobrado antes de armazenar cada chunk."""
    def __init__(self, limite: int = 64 * 1024 * 1024) -> None:
        self.restante = limite
        self._lock = threading.Lock()

    def consumir(self, quantidade: int) -> None:
        with self._lock:
            if quantidade > self.restante:
                raise ValueError("Orcamento bruto do job excedido.")
            self.restante -= quantidade


def requisicao_https_confinada(url: str, hosts: Iterable[str], *, metodo: str = "GET",
                              headers: dict[str, str] | None = None, corpo: bytes | None = None,
                              limite: int = 16 * 1024 * 1024,
                              orcamento: OrcamentoDownload | None = None) -> tuple[int, dict[str, str], bytes]:
    """Sem proxy/redirect implicito: conecta APENAS ao IP publico validado, TLS/SNI do host original."""
    ips: list[str] = []
    def resolver(host: str) -> list[str]:
        ips.extend(_resolver_ips_dns_padrao(host))
        return ips
    validar_url_destino_portal(url, hosts, resolver_dns=resolver)
    parsed = urlparse(url)
    class ConexaoPresa(http.client.HTTPSConnection):
        def connect(self) -> None:
            raw = socket.create_connection((ips[0], 443), timeout=self.timeout)
            try:
                self.sock = self._context.wrap_socket(raw, server_hostname=parsed.hostname)
            except BaseException:
                raw.close()
                raise
    conn = ConexaoPresa(parsed.hostname, 443, timeout=30, context=ssl.create_default_context())
    try:
        if corpo and len(corpo) > limite:
            raise ValueError("Requisicao excede limite bruto.")
        seguros = {k: v for k, v in (headers or {}).items()
                   if k.lower() not in ("host", "connection", "content-length", "accept-encoding", "proxy-authorization")}
        seguros["Accept-Encoding"] = "identity"
        conn.request(metodo, parsed.path or "/" if not parsed.query else (parsed.path or "/") + "?" + parsed.query,
                     body=corpo, headers=seguros)
        resposta = conn.getresponse()
        tamanho = resposta.getheader("Content-Length")
        if tamanho is not None and (not tamanho.isdigit() or int(tamanho) > limite):
            raise ValueError("Resposta excede limite bruto.")
        if resposta.getheader("Content-Encoding", "identity").lower() not in ("identity", ""):
            raise ValueError("Codificacao comprimida nao autorizada.")
        chunks: list[bytes] = []
        total = 0
        while True:
            chunk = resposta.read(min(65536, limite - total + 1))
            if not chunk:
                break
            total += len(chunk)
            if total > limite:
                raise ValueError("Resposta excede limite bruto.")
            if orcamento:
                orcamento.consumir(len(chunk))
            chunks.append(chunk)
        cabecalhos: dict[str, str] = {}
        for k, v in resposta.getheaders():
            chave = k.lower()
            if chave in ("transfer-encoding", "content-length", "connection"):
                continue
            cabecalhos[chave] = cabecalhos[chave] + "\n" + v if chave in cabecalhos else v
        return resposta.status, cabecalhos, b"".join(chunks)
    finally:
        conn.close()


def ler_payload_stdin() -> dict[str, Any]:
    """Le e valida o JSON de entrada enviado pelo Node via stdin."""
    garantir_utf8_stdio()
    bruto = sys.stdin.read()
    if not bruto or not bruto.strip():
        raise ValueError("Payload JSON nao recebido via stdin.")
    dados = json.loads(bruto)
    if not isinstance(dados, dict):
        raise ValueError("Payload stdin deve ser um objeto JSON.")
    return dados


def emitir_resultado(payload: dict[str, Any]) -> None:
    """Emite o JSON estruturado final delimitado em stdout."""
    garantir_utf8_stdio()
    sys.stdout.write(f"\n{RESULT_BEGIN}\n")
    sys.stdout.write(json.dumps(payload, ensure_ascii=False))
    sys.stdout.write(f"\n{RESULT_END}\n")
    sys.stdout.flush()


def mascarar_segredo(valor: Any) -> str:
    """Nunca expoe senha ou tokens completos em logs."""
    texto = str(valor or "")
    if len(texto) <= 4:
        return "***"
    return f"{texto[:2]}***{texto[-2:]}"


def somente_digitos(valor: Any) -> str:
    return re.sub(r"\D", "", str(valor or ""))


def sanitizar_nome_arquivo(nome: str, fallback: str = "arquivo") -> str:
    base = Path(str(nome or "")).name.strip()
    limpo = re.sub(r"[^A-Za-z0-9._-]", "_", base)
    limpo = re.sub(r"\.{2,}", ".", limpo).strip("._")
    return limpo or fallback


def garantir_diretorio_seguro(caminho: str | Path) -> Path:
    """Valida e garante existencia de diretorio dedicado para o job."""
    texto = str(caminho or "").strip()
    if not texto:
        raise ValueError("outputDir obrigatorio para execucao do worker Python.")
    pasta = Path(texto).resolve()
    pasta.mkdir(parents=True, exist_ok=True)
    if not pasta.is_dir():
        raise ValueError("outputDir invalido.")
    return pasta


def resolver_caminho_seguro(pasta_base: Path, nome_arquivo: str) -> Path:
    """Garante que nome_arquivo permaneca estritamente dentro de pasta_base."""
    base_resolvida = pasta_base.resolve()
    nome_seguro = sanitizar_nome_arquivo(nome_arquivo)
    alvo = (base_resolvida / nome_seguro).resolve()
    if alvo.parent != base_resolvida or not alvo.is_relative_to(base_resolvida):
        raise ValueError(f"Caminho fora do diretorio isolado do job: {nome_arquivo}")
    return alvo


def caminho_unico(pasta_base: Path, nome_arquivo: str) -> Path:
    """Retorna Path seguro sem sobrescrever arquivos existentes."""
    alvo = resolver_caminho_seguro(pasta_base, nome_arquivo)
    if not alvo.exists():
        return alvo
    stem = alvo.stem
    suffix = alvo.suffix
    idx = 2
    while True:
        candidato = resolver_caminho_seguro(pasta_base, f"{stem}_{idx}{suffix}")
        if not candidato.exists():
            return candidato
        idx += 1


MAX_ZIP_ENTRIES = 100
MAX_ZIP_ENTRY_BYTES = 16 * 1024 * 1024
MAX_ZIP_TOTAL_BYTES = 64 * 1024 * 1024
MAX_ZIP_RATIO = 100
MAX_DOWNLOAD_BYTES = 16 * 1024 * 1024
MAX_REDIRECT_HOPS = 3
EXTENSOES_ARQUIVO_PERMITIDAS = (".xml", ".xlsx", ".xls")

DOMAIN_ALLOWLIST_POR_PORTAL: dict[str, tuple[str, ...]] = {
    "BRADESCO": ("bradescosaude.com.br", "orizon.com.br", "orizonbrasil.com.br"),
    "CASSI": ("cassi.com.br",),
}

_REDE_CGNAT_V4 = ipaddress.ip_network("100.64.0.0/10")
_REDE_TEST_V4_1 = ipaddress.ip_network("192.0.2.0/24")
_REDE_TEST_V4_2 = ipaddress.ip_network("198.51.100.0/24")
_REDE_TEST_V4_3 = ipaddress.ip_network("203.0.113.0/24")
_REDE_BENCH_V4 = ipaddress.ip_network("198.18.0.0/15")


def resolver_hosts_permitidos(portal: str) -> tuple[str, ...]:
    chave = str(portal or "").strip().upper()
    if chave not in DOMAIN_ALLOWLIST_POR_PORTAL:
        raise ValueError(f"Portal RPA nao reconhecido na allowlist: {portal}")
    return DOMAIN_ALLOWLIST_POR_PORTAL[chave]


def _host_corresponde_allowlist(hostname: str, hosts_permitidos: Iterable[str]) -> bool:
    host = hostname.strip().lower().rstrip(".")
    if not host:
        return False
    for permitido in hosts_permitidos:
        dom = str(permitido or "").strip().lower().lstrip(".").rstrip(".")
        if dom and (host == dom or host.endswith(f".{dom}")):
            return True
    return False


def ip_eh_publico(ip_str: str) -> bool:
    """Retorna True apenas para IPs globais roteaveis (bloqueando privados/loopback/CGNAT/link-local)."""
    texto = str(ip_str or "").split("%", 1)[0].strip()
    try:
        ip_obj = ipaddress.ip_address(texto)
    except ValueError:
        return False
    if isinstance(ip_obj, ipaddress.IPv6Address):
        if ip_obj.ipv4_mapped is not None:
            return ip_eh_publico(str(ip_obj.ipv4_mapped))
        primeiro = int(ip_obj) >> 112
        segundo = (int(ip_obj) >> 96) & 0xFFFF
        if primeiro < 0x2000 or primeiro > 0x3FFF:
            return False
        if primeiro == 0x2002 or (primeiro == 0x2001 and (segundo < 0x0200 or segundo == 0x0DB8)):
            return False
        return bool(
            ip_obj.is_global and not ip_obj.is_private and not ip_obj.is_reserved and not ip_obj.is_multicast
        )
    if (
        not ip_obj.is_global
        or ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_reserved
        or ip_obj.is_unspecified
        or ip_obj in _REDE_CGNAT_V4
        or ip_obj in _REDE_BENCH_V4
        or ip_obj in _REDE_TEST_V4_1
        or ip_obj in _REDE_TEST_V4_2
        or ip_obj in _REDE_TEST_V4_3
    ):
        return False
    return True


def _resolver_ips_dns_padrao(hostname: str) -> list[str]:
    infos = socket.getaddrinfo(hostname, None, type=socket.SOCK_STREAM)
    ips: list[str] = []
    for info in infos:
        sockaddr = info[4]
        if sockaddr and sockaddr[0]:
            ips.append(str(sockaddr[0]))
    return ips


def validar_url_destino_portal(
    url: str,
    hosts_permitidos: Iterable[str],
    verificar_dns: bool = True,
    resolver_dns: Callable[[str], Iterable[str]] | None = None,
) -> str:
    """Valida URL HTTPS de portal TISS contra allowlist oficial e anti-SSRF (sem userinfo/IP/privado)."""
    bruto = str(url or "").strip()
    if not bruto:
        raise ValueError("URL do portal vazia.")
    parsed = urlparse(bruto)
    if parsed.scheme.lower() != "https":
        raise ValueError("Politica RPA exige esquema HTTPS para navegacao e downloads.")
    if parsed.port not in (None, 443):
        raise ValueError("Porta nao autorizada na politica RPA.")
    if parsed.username or parsed.password:
        raise ValueError("URL com credenciais embutidas (userinfo) e proibida.")
    hostname = (parsed.hostname or "").strip().lower().rstrip(".")
    if not hostname:
        raise ValueError("URL sem hostname valido.")
    try:
        ipaddress.ip_address(hostname.strip("[]"))
        raise ValueError("Politica RPA bloqueia acesso direto por endereco IP literal.")
    except ValueError as err_ip:
        if "Politica RPA bloqueia" in str(err_ip):
            raise
    if hostname in ("localhost", "localhost.localdomain") or hostname.endswith(
        (".local", ".internal", ".localhost", ".arpa", ".home")
    ):
        raise ValueError("Hostname interno bloqueado pela politica SSRF.")
    if not _host_corresponde_allowlist(hostname, hosts_permitidos):
        raise ValueError(f"Host '{hostname}' fora da allowlist oficial do portal.")
    if verificar_dns:
        func_dns = resolver_dns or _resolver_ips_dns_padrao
        try:
            ips = list(func_dns(hostname))
        except Exception as err:
            raise ValueError(f"Falha ao resolver DNS do host '{hostname}'.") from err
        if not ips:
            raise ValueError(f"Nenhum endereco DNS resolvido para '{hostname}'.")
        for ip_addr in ips:
            if not ip_eh_publico(ip_addr):
                raise ValueError(f"Destino '{hostname}' resolveu para IP nao publico.")
    return bruto


def validar_url_download_ou_blob(
    url: str,
    hosts_permitidos: Iterable[str],
    verificar_dns: bool = True,
    resolver_dns: Callable[[str], Iterable[str]] | None = None,
) -> None:
    """Valida URL de download direto: HTTPS na allowlist ou blob: com origem HTTPS na allowlist."""
    bruto = str(url or "").strip()
    if not bruto:
        raise ValueError("URL de download vazia.")
    if bruto.lower().startswith("blob:"):
        origem_interna = bruto[5:].split("#", 1)[0]
        validar_url_destino_portal(
            origem_interna, hosts_permitidos, verificar_dns=verificar_dns, resolver_dns=resolver_dns
        )
        return
    validar_url_destino_portal(bruto, hosts_permitidos, verificar_dns=verificar_dns, resolver_dns=resolver_dns)


async def configurar_politica_navegacao_contexto(context: Any, hosts_permitidos: Iterable[str]) -> None:
    """Todas as requisicoes usam transporte preso ao IP; Chromium nunca conecta ao destino."""
    permitidos = tuple(hosts_permitidos)
    orcamento = OrcamentoDownload()
    context._rpa_orcamento = orcamento
    context._rpa_downloads = asyncio.Queue()

    async def _interceptar(route: Any) -> None:
        req = route.request
        url = str(getattr(req, "url", "") or "")
        try:
            validar_url_destino_portal(url, permitidos)
            status, headers, body = await asyncio.to_thread(
                requisicao_https_confinada, url, permitidos,
                metodo=req.method, headers=await req.all_headers(),
                corpo=req.post_data_buffer, orcamento=orcamento,
            )
            if status in (301, 302, 303, 307, 308):
                validar_url_destino_portal(urljoin(url, headers.get("location", "")), permitidos)
            if "attachment" in headers.get("content-disposition", "").lower():
                if status != 200:
                    raise ValueError("Download falhou.")
                nome = "download.zip" if zipfile.is_zipfile(__import__("io").BytesIO(body)) else "download.xml"
                context._rpa_downloads.put_nowait(("limitado", (nome, body)))
                await route.fulfill(status=204, body=b"")
                return
            await route.fulfill(status=status, headers=headers, body=body)
        except Exception:
            await route.abort("blockedbyclient")

    await context.route("**/*", _interceptar)
    async def fechar_websocket(ws: Any) -> None:
        await ws.close()
    await context.route_web_socket("**/*", fechar_websocket)


async def validar_formulario_efetivo(page: Any, campo: Any, submitter: Any,
                                    hosts: Iterable[str]) -> None:
    """Lê form owner e override do submitter após waits/cookies e antes de cada efeito."""
    validar_contexto_antes_de_credenciais(page, hosts)
    info = await campo.evaluate("el => el.form ? ({action: el.form.action, id: el.form.id}) : null")
    botao = await submitter.evaluate("el => el.form ? ({action: el.hasAttribute('formaction') ? el.formAction : el.form.action, id: el.form.id}) : null")
    if not isinstance(info, dict) or not isinstance(botao, dict) or not info.get("id") or info.get("id") != botao.get("id"):
        raise ValueError("Formulario efetivo de autenticacao nao comprovado.")
    for acao in (info.get("action"), botao.get("action")):
        if not isinstance(acao, str) or not acao:
            raise ValueError("Destino efetivo de autenticacao ausente.")
        validar_contexto_antes_de_credenciais(page, hosts, form_action=acao)


def validar_contexto_antes_de_credenciais(
    page: Any,
    hosts_permitidos: Iterable[str],
    form_action: str | None = None,
    verificar_dns: bool = True,
    resolver_dns: Callable[[str], Iterable[str]] | None = None,
) -> None:
    """Garante antes de preencher login/senha/acao que URL atual e frames pertencem ao portal autorizado."""
    permitidos = tuple(hosts_permitidos)
    validar_url_destino_portal(
        str(getattr(page, "url", "") or ""), permitidos, verificar_dns=verificar_dns, resolver_dns=resolver_dns
    )
    for fr in getattr(page, "frames", []) or []:
        fr_url = str(getattr(fr, "url", "") or "").strip()
        if not fr_url or fr_url.lower().startswith(("about:", "chrome-error://")):
            continue
        validar_url_destino_portal(
            fr_url, permitidos, verificar_dns=verificar_dns, resolver_dns=resolver_dns
        )
    if form_action is not None:
        action_url = urljoin(str(getattr(page, "url", "") or ""), str(form_action or "").strip())
        validar_url_destino_portal(
            action_url, permitidos, verificar_dns=verificar_dns, resolver_dns=resolver_dns
        )


def extrair_correlacao_payload(payload: dict[str, Any]) -> str | None:
    valor = str(payload.get("correlationId") or "").strip()
    return valor or None


def anexar_correlacao(resposta: dict[str, Any], correlation_id: str | None) -> dict[str, Any]:
    mensagens = {
        "sucesso": "Execucao RPA concluida.", "sem_dados": "Nenhum arquivo disponivel.",
        "erro": "Falha na execucao do worker RPA.", "captcha": "Desafio de autenticacao exigido.",
        "login_falhou": "Autenticacao nao concluida.",
    }
    resposta["mensagem"] = mensagens.get(resposta.get("status"), mensagens["erro"])
    resposta["evidencias"] = []
    chaves_manifesto = ("arquivoXml", "protocoloPagamento", "protocoloRecurso", "revisao", "sha256")
    resposta["itens"] = [{k: item[k] for k in chaves_manifesto if k in item}
                         for item in resposta.get("itens", []) if item.get("arquivoXml")]
    chaves_metricas = ("protocolosConsultados", "comRecurso", "semRecurso", "semXmlResposta", "arquivosBaixados",
                      "erros", "codigosProcessados", "protocolosEncontrados", "operadorasConsultadas")
    resposta["metricas"] = {k: v for k, v in resposta.get("metricas", {}).items()
                            if k in chaves_metricas and type(v) is int and 0 <= v <= 1_000_000}
    if correlation_id:
        resposta["correlationId"] = correlation_id
    return resposta


def sanitizar_mensagem_erro(err: Any, segredos: Iterable[Any] = ()) -> str:
    """Erro externo nunca é diagnóstico público (inclusive segredos incidentais/curtos)."""
    return "Falha na execucao do worker RPA."


def extrair_zip_seguro(
    caminho_zip: Path,
    pasta_destino: Path,
    prefixo: str,
    extensoes_permitidas: tuple[str, ...] = EXTENSOES_ARQUIVO_PERMITIDAS,
    max_entries: int = MAX_ZIP_ENTRIES,
    max_entry_bytes: int = MAX_ZIP_ENTRY_BYTES,
    max_total_bytes: int = MAX_ZIP_TOTAL_BYTES,
    max_ratio: int = MAX_ZIP_RATIO,
) -> list[Path]:
    """Extrai arquivos regulares de um .zip para pasta_destino bloqueando ZipSlip, symlinks e ZipBomb."""
    if caminho_zip.stat().st_size > MAX_DOWNLOAD_BYTES:
        caminho_zip.unlink()
        raise ValueError("Download excede o limite bruto permitido.")
    if not zipfile.is_zipfile(caminho_zip):
        ext_simples = caminho_zip.suffix.lower()
        if ext_simples not in extensoes_permitidas:
            try:
                caminho_zip.unlink()
            except OSError:
                pass
            raise ValueError(f"Extensao de arquivo nao permitida no download: {ext_simples or '(sem extensao)'}")
        if caminho_zip.exists() and caminho_zip.stat().st_size > max_entry_bytes:
            try:
                caminho_zip.unlink()
            except OSError:
                pass
            raise ValueError(f"Arquivo excede o limite maximo de {max_entry_bytes} bytes.")
        return [caminho_zip]

    pasta_resolvida = pasta_destino.resolve()
    prefixo_limpo = sanitizar_nome_arquivo(prefixo, "item")
    extraidos: list[Path] = []
    criado_atual: Path | None = None
    total_lido = 0
    try:
        with zipfile.ZipFile(caminho_zip, "r") as zf:
            membros = zf.infolist()
            if len(membros) > max_entries:
                raise ValueError(f"Arquivo ZIP excede limite maximo de {max_entries} entradas.")
            for member in membros:
                if member.is_dir():
                    continue
                modo_unix = (member.external_attr >> 16) & 0o170000
                if stat.S_ISLNK(member.external_attr >> 16) or modo_unix == stat.S_IFLNK:
                    raise ValueError(f"Entrada symlink nao permitida no ZIP: {member.filename}")

                caminho_bruto = str(member.filename or "").replace("\\", "/")
                posix_rel = PurePosixPath(caminho_bruto)
                if posix_rel.is_absolute() or ".." in posix_rel.parts or caminho_bruto.startswith("/"):
                    raise ValueError(f"Entrada ZipSlip detectada no ZIP: {member.filename}")

                nome_interno = sanitizar_nome_arquivo(posix_rel.name)
                if not nome_interno:
                    continue
                ext = Path(nome_interno).suffix.lower()
                if ext not in extensoes_permitidas:
                    raise ValueError(f"Extensao nao permitida dentro do ZIP: {nome_interno}")
                if member.file_size > max_entry_bytes:
                    raise ValueError(f"Entrada ZIP excede limite de {max_entry_bytes} bytes.")

                nome_final = (
                    nome_interno
                    if nome_interno.startswith(f"{prefixo_limpo}__")
                    else f"{prefixo_limpo}__{nome_interno}"
                )
                destino = caminho_unico(pasta_resolvida, nome_final)
                if not destino.resolve().is_relative_to(pasta_resolvida):
                    raise ValueError(f"Destino fora da pasta isolada: {member.filename}")

                lido_entrada = 0
                criado_atual = destino
                with zf.open(member, "r") as src, open(destino, "wb") as dst:
                    while True:
                        chunk = src.read(65536)
                        if not chunk:
                            break
                        lido_entrada += len(chunk)
                        total_lido += len(chunk)
                        if lido_entrada > max_entry_bytes:
                            raise ValueError("Entrada ZIP excedeu o tamanho maximo permitido durante leitura.")
                        if total_lido > max_total_bytes:
                            raise ValueError("ZIP excedeu o tamanho total maximo permitido na extracao.")
                        if member.compress_size > 0 and (lido_entrada / member.compress_size) > max_ratio:
                            raise ValueError("Razao de compressao suspeita (ZipBomb) detectada no ZIP.")
                        dst.write(chunk)
                extraidos.append(destino)
                criado_atual = None
    except Exception:
        for arq in ([criado_atual] if criado_atual else []) + extraidos:
            try:
                arq.unlink()
            except OSError:
                pass
        raise
    finally:
        try:
            caminho_zip.unlink()
        except OSError:
            pass
    return extraidos


async def salvar_evidencia(page: Any, pasta_destino: Path, prefixo: str) -> str | None:
    """Screenshot autenticada desabilitada: redigir uma página inteira não é comprovável."""
    return None


def interpretar_competencia(competencia: str | None) -> tuple[str, str]:
    """Converte MM/AAAA ou DD/MM/AAAA-DD/MM/AAAA em (data_inicial, data_final) DD/MM/AAAA.

    Se omitida ou invalida, retorna o mes corrente ate hoje (ou ultimo mes fechado nos
    primeiros 5 dias do mes) para busca segura sem datas futuras.
    """
    import calendar

    hoje = datetime.date.today()
    raw = str(competencia or "").strip()

    m_range = re.match(
        r"^(\d{2}/\d{2}/\d{4})\s*[-a–]\s*(\d{2}/\d{2}/\d{4})$",
        raw,
    )
    if m_range:
        return m_range.group(1), m_range.group(2)

    m_comp = re.match(r"^(\d{2})/(\d{4})$", raw)
    if m_comp:
        mes = int(m_comp.group(1))
        ano = int(m_comp.group(2))
        if 1 <= mes <= 12 and 2000 <= ano <= 2100:
            ult_dia = calendar.monthrange(ano, mes)[1]
            dt_ini = datetime.date(ano, mes, 1)
            dt_fim = datetime.date(ano, mes, ult_dia)
            if dt_ini > hoje:
                dt_ini = hoje.replace(day=1)
                dt_fim = hoje
            elif dt_fim > hoje:
                dt_fim = hoje
            return dt_ini.strftime("%d/%m/%Y"), dt_fim.strftime("%d/%m/%Y")

    # Padrao: ultimo mes fechado caso inicio do mes, ou mes corrente ate hoje.
    if hoje.day <= 5:
        ultimo_anterior = hoje.replace(day=1) - datetime.timedelta(days=1)
        ini = ultimo_anterior.replace(day=1)
        fim = ultimo_anterior
    else:
        ini = hoje.replace(day=1)
        fim = hoje
    return ini.strftime("%d/%m/%Y"), fim.strftime("%d/%m/%Y")


def resolver_headless(payload: dict[str, Any]) -> bool:
    """Resolve boolean headless a partir do payload ou variavel de ambiente."""
    if isinstance(payload.get("headless"), bool):
        return bool(payload["headless"])
    env_flag = os.getenv("RPA_HEADLESS", "").strip().lower()
    if env_flag == "true":
        return True
    if env_flag == "false":
        return False
    return os.getenv("NODE_ENV", "").strip().lower() == "production"


async def iniciar_browser_playwright(playwright_obj: Any, headless: bool) -> Any:
    """Inicia Chromium/Edge no Windows ou Chromium padrao no Linux."""
    canal = os.getenv("BROWSER_CHANNEL", "msedge" if os.name == "nt" else "").strip() or None
    args = ["--host-resolver-rules=MAP * ~NOTFOUND", "--disable-quic", "--disable-background-networking",
            "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"]
    proxy = {"server": "http://127.0.0.1:9", "bypass": "<-loopback>"}
    if canal:
        try:
            return await playwright_obj.chromium.launch(headless=headless, channel=canal, args=args, proxy=proxy)
        except Exception:
            pass
    return await playwright_obj.chromium.launch(headless=headless, args=args, proxy=proxy)
