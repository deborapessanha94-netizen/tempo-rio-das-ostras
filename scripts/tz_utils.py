"""
Utilitários padronizados de fuso horário (UTC e America/Sao_Paulo / BRT = UTC-3)
para todos os coletores e geradores do portal TEMPO em Rio das Ostras.

Regras:
- Horários internos devem sempre carregar offset explícito (UTC 'Z'/' +00:00' ou BRT '-03:00').
- Carimbos legados sem offset (YYYY-MM-DD HH:MM:SS ou DD/MM/YYYY HH:MM) são tratados como BRT (UTC-3),
  nunca como hora local do servidor (que no GitHub Actions é UTC).
- 'Hoje' operacional em Rio das Ostras é sempre calculado em BRT, evitando virada de dia às 21h BRT.
"""

from __future__ import annotations

import re
from datetime import date, datetime, timedelta, timezone
from typing import Optional, Union

BRT = timezone(timedelta(hours=-3))
UTC = timezone.utc


def now_utc() -> datetime:
    return datetime.now(UTC)


def now_brt() -> datetime:
    return datetime.now(BRT)


def today_brt_date() -> date:
    return now_brt().date()


def today_brt_iso() -> str:
    return now_brt().strftime("%Y-%m-%d")


def to_utc(dt: datetime) -> datetime:
    """Converte datetime para UTC. Se for naive, assume BRT (horário oficial de Rio das Ostras)."""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=BRT)
    return dt.astimezone(UTC)


def to_brt(dt: datetime) -> datetime:
    """Converte datetime para BRT (UTC-3). Se for naive, assume BRT (evita conversão dupla)."""
    if dt.tzinfo is None:
        return dt.replace(tzinfo=BRT)
    return dt.astimezone(BRT)


def parse_timestamp_to_utc(val: Optional[Union[str, datetime]]) -> Optional[datetime]:
    """
    Analisa carimbos ISO 8601 (com ou sem offset), formato brasileiro (DD/MM/YYYY HH:MM[:SS])
    ou data isolada (YYYY-MM-DD) e retorna datetime timezone-aware em UTC.
    """
    if val is None:
        return None
    if isinstance(val, datetime):
        return to_utc(val)

    s = str(val).strip()
    if not s:
        return None

    # Remove sufixo textual "BRT" ou "UTC" no final (ex.: "21/12/2026 15:30 BRT" ou "21/12/2026 às 15:30 BRT")
    explicit_tz = None
    s_clean = re.sub(r"\s+às\s+", " ", s, flags=re.IGNORECASE)
    if re.search(r"\bUTC\s*$", s_clean, re.IGNORECASE):
        explicit_tz = UTC
        s_clean = re.sub(r"\s*\bUTC\s*$", "", s_clean, flags=re.IGNORECASE).strip()
    elif re.search(r"\bBRT\s*$", s_clean, re.IGNORECASE):
        explicit_tz = BRT
        s_clean = re.sub(r"\s*\bBRT\s*$", "", s_clean, flags=re.IGNORECASE).strip()

    # Formato brasileiro: DD/MM/YYYY [HH:MM[:SS]]
    m_br = re.match(r"^(\d{2})/(\d{2})/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$", s_clean)
    if m_br:
        dd, mm, yyyy = int(m_br.group(1)), int(m_br.group(2)), int(m_br.group(3))
        hh = int(m_br.group(4) or 0)
        mi = int(m_br.group(5) or 0)
        ss = int(m_br.group(6) or 0)
        tz = explicit_tz or BRT
        try:
            return datetime(yyyy, mm, dd, hh, mi, ss, tzinfo=tz).astimezone(UTC)
        except ValueError:
            return None

    # Data isolada: YYYY-MM-DD (meia-noite BRT se sem TZ explícito)
    m_d = re.match(r"^(\d{4})-(\d{2})-(\d{2})$", s_clean)
    if m_d:
        tz = explicit_tz or BRT
        try:
            return datetime(int(m_d.group(1)), int(m_d.group(2)), int(m_d.group(3)), 0, 0, 0, tzinfo=tz).astimezone(UTC)
        except ValueError:
            return None

    # ISO 8601 (com Z, +HH:MM, -HH:MM ou sem offset)
    iso_cand = s_clean.replace(" ", "T", 1) if (" " in s_clean and "T" not in s_clean) else s_clean
    if iso_cand.endswith("Z") or iso_cand.endswith("z"):
        iso_cand = iso_cand[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(iso_cand)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=explicit_tz or BRT)
        return dt.astimezone(UTC)
    except ValueError:
        return None


def format_utc_iso(dt: datetime) -> str:
    return to_utc(dt).strftime("%Y-%m-%dT%H:%M:%SZ")


def format_brt_iso(dt: datetime) -> str:
    return to_brt(dt).isoformat(timespec="seconds")


def format_brt_display(dt: datetime, include_seconds: bool = False) -> str:
    fmt = "%d/%m/%Y %H:%M:%S BRT" if include_seconds else "%d/%m/%Y %H:%M BRT"
    return to_brt(dt).strftime(fmt)


def format_utc_and_brt_round(dt: datetime) -> str:
    """Formata horário de carta/rodada mostrando UTC e equivalente exato em BRT."""
    u = to_utc(dt)
    b = u.astimezone(BRT)
    if b.date() == u.date():
        return f"{u.strftime('%d/%m %H:%M UTC')} ({b.strftime('%H:%M BRT')})"
    return f"{u.strftime('%d/%m %H:%M UTC')} ({b.strftime('%d/%m %H:%M BRT')})"


def compute_age_minutes(
    ts_val: Optional[Union[str, datetime]],
    ref_utc: Optional[datetime] = None,
) -> Optional[float]:
    """Calcula a idade em minutos (>= 0) de um carimbo em relação a ref_utc (ou agora em UTC)."""
    dt_u = parse_timestamp_to_utc(ts_val)
    if dt_u is None:
        return None
    now_ref = to_utc(ref_utc) if ref_utc is not None else now_utc()
    return round(max(0.0, (now_ref - dt_u).total_seconds() / 60.0), 1)


def format_age_pt(age_minutes: Optional[float]) -> str:
    if age_minutes is None:
        return "idade desconhecida"
    m = int(round(max(0.0, age_minutes)))
    if m < 60:
        return f"{m} min"
    h, rem = divmod(m, 60)
    if h < 48:
        return f"{h}h {rem:02d}min" if rem else f"{h}h"
    days, rem_h = divmod(h, 24)
    return f"{days}d {rem_h}h" if rem_h else f"{days}d"
