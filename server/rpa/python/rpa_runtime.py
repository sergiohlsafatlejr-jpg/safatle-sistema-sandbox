"""Runtime compartilhado para workers Python RPA acionados pelo Node via STDIN/STDOUT.

Regras de seguranca e isolamento:
- Credenciais e parametros chegam exclusivamente via JSON em sys.stdin (nunca argv/arquivo/env).
- Logs humanos vao apenas para sys.stderr; sys.stdout emite somente o envelope JSON final.
- Arquivos gravados ou extraidos sao confinados ao outputDir isolado por job.
"""

from __future__ import annotations

import datetime
import json
import logging
import os
from pathlib import Path
import re
import sys
import zipfile
from typing import Any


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
        handler.setFormatter(logging.Formatter("%(asctime)s [%(name)s] [%(levelname)s] %(message)s"))
        log.addHandler(handler)
    return log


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


def extrair_zip_seguro(caminho_zip: Path, pasta_destino: Path, prefixo: str) -> list[Path]:
    """Extrai arquivos regulares de um .zip para pasta_destino bloqueando ZipSlip."""
    if not zipfile.is_zipfile(caminho_zip):
        return [caminho_zip]

    prefixo_limpo = sanitizar_nome_arquivo(prefixo, "item")
    extraidos: list[Path] = []
    with zipfile.ZipFile(caminho_zip, "r") as zf:
        for member in zf.infolist():
            if member.is_dir():
                continue
            nome_interno = sanitizar_nome_arquivo(Path(member.filename).name)
            if not nome_interno:
                continue
            nome_final = (
                nome_interno
                if nome_interno.startswith(f"{prefixo_limpo}__")
                else f"{prefixo_limpo}__{nome_final}"
            )
            destino = caminho_unico(pasta_destino, nome_final)
            with zf.open(member, "r") as src, open(destino, "wb") as dst:
                while True:
                    chunk = src.read(65536)
                    if not chunk:
                        break
                    dst.write(chunk)
            extraidos.append(destino)

    try:
        caminho_zip.unlink()
    except OSError:
        pass
    return extraidos


async def salvar_evidencia(page: Any, pasta_destino: Path, prefixo: str) -> str | None:
    """Salva screenshot PNG diagnostico dentro de pasta_destino e retorna o nome do arquivo."""
    try:
        if page is None:
            return None
        nome = sanitizar_nome_arquivo(
            f"evidencia_{prefixo}_{datetime.datetime.now().strftime('%Y%m%d_%H%M%S')}.png"
        )
        destino = caminho_unico(pasta_destino, nome)
        await page.screenshot(path=str(destino), full_page=True)
        return destino.name
    except Exception:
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
    if canal:
        try:
            return await playwright_obj.chromium.launch(headless=headless, channel=canal)
        except Exception:
            pass
    return await playwright_obj.chromium.launch(headless=headless)
