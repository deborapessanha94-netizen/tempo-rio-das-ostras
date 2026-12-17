#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Monitor e Disparador de Alerta de Chuva > 20 mm no Dia — TEMPO em Rio das Ostras

Verifica a chuva observada HOJE (chuva_hoje, desde 00:00 BRT) em todas as estações
da rede (Weather Underground PWS, CEMADEN Palmital e INEA Rio Jundiá).

Quando qualquer estação atinge ou ultrapassa 20,0 mm no dia (com escalonamento
anti-spam em 20 / 30 / 50 / 75 / 100 mm), dispara automaticamente:
  1. WhatsApp local via Baileys (scripts/send_whatsapp_baileys.mjs + .wpp_auth)
  2. Notificação Push urgente gratuita via ntfy.sh (env NTFY_TOPIC ou alert_channels_config.json)
  3. Opcional em nuvem: CallMeBot WhatsApp (CALLMEBOT_PHONE + CALLMEBOT_APIKEY)
  4. Opcional em nuvem: Telegram Bot (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID)

Uso:
  python scripts/rain_alert_20mm.py               # Atualiza estações ao vivo e verifica >= 20 mm
  python scripts/rain_alert_20mm.py --no-fetch    # Usa data/acumulados_estacoes.json já atualizado
  python scripts/rain_alert_20mm.py --test        # Envia alerta de teste imediato (WhatsApp + ntfy)
  python scripts/rain_alert_20mm.py --threshold=20
"""

import json
import os
import shutil
import ssl
import subprocess
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
STATE_DIR = BASE_DIR / "state"
ACUM_PATH = DATA_DIR / "acumulados_estacoes.json"
STATE_PATH = STATE_DIR / "rain_alert_20mm_state.json"
LOCAL_CFG_PATH = BASE_DIR / "alert_channels_config.json"
WPP_CREDS_PATH = BASE_DIR / ".wpp_auth" / "creds.json"
WPP_SCRIPT_PATH = BASE_DIR / "scripts" / "send_whatsapp_baileys.mjs"
PORTAL_URL = "https://deborapessanha94-netizen.github.io/tempo-rio-das-ostras/?tab=chuva"

DEFAULT_THRESHOLD_MM = 20.0
ESCALATION_BANDS = [20, 30, 50, 75, 100]

SSL_CTX = ssl.create_default_context()
SSL_CTX.check_hostname = False
SSL_CTX.verify_mode = ssl.CERT_NONE


def _now_brt():
    return datetime.now(timezone.utc) - timedelta(hours=3)


def _load_json(path, default=None):
    try:
        if path.exists():
            return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {} if default is None else default


def _save_json(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def _get_channel_setting(env_key, cfg_key, local_cfg):
    val = os.environ.get(env_key, "").strip()
    if val:
        return val
    return str((local_cfg or {}).get(cfg_key) or "").strip()


def _fmt_mm(v):
    return f"{float(v):.1f}".replace(".", ",")


def _band_for_mm(mm_val, base_threshold):
    bands = sorted(set([int(round(base_threshold))] + [b for b in ESCALATION_BANDS if b >= base_threshold]))
    hit = 0
    for b in bands:
        if mm_val >= float(b):
            hit = b
    return hit


def _refresh_stations_live():
    script = BASE_DIR / "scripts" / "stations_service.py"
    if not script.exists():
        return False
    try:
        proc = subprocess.run(
            [sys.executable, str(script)],
            cwd=BASE_DIR,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=90,
        )
        return proc.returncode == 0
    except Exception as exc:
        print(f"[AVISO] Falha ao atualizar estações ao vivo: {exc}")
        return False


def _send_whatsapp_baileys(message_text):
    if not WPP_CREDS_PATH.exists() or not WPP_SCRIPT_PATH.exists():
        return False, "sessão Baileys local indisponível"
    try:
        creds = _load_json(WPP_CREDS_PATH, {})
        if not creds.get("registered"):
            return False, "WhatsApp local não pareado"
    except Exception:
        return False, "erro ao ler creds Baileys"

    node_bin = shutil.which("node") or "node"
    try:
        proc = subprocess.run(
            [node_bin, str(WPP_SCRIPT_PATH), f"--message={message_text}"],
            cwd=BASE_DIR,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=120,
        )
        out = (proc.stdout or "") + "\n" + (proc.stderr or "")
        if proc.returncode == 0 and ("[WPP_SENT]" in out or "enviada" in out.lower()):
            return True, "enviado via Baileys local"
        return False, f"rc={proc.returncode}: {out.strip()[-200:]}"
    except Exception as exc:
        return False, str(exc)


def _send_ntfy_push(topic, title, body, urgent=True):
    if not topic:
        return False, "NTFY_TOPIC não configurado"
    url = f"https://ntfy.sh/{urllib.parse.quote(topic.strip('/'), safe='')}"
    headers = {
        "Title": title.encode("utf-8"),
        "Priority": "urgent" if urgent else "default",
        "Tags": "cloud_with_rain,rotating_light" if urgent else "white_check_mark",
        "Click": PORTAL_URL,
        "Content-Type": "text/plain; charset=utf-8",
    }
    try:
        req = urllib.request.Request(url, data=body.encode("utf-8"), headers=headers, method="POST")
        with urllib.request.urlopen(req, context=SSL_CTX, timeout=18) as resp:
            if 200 <= resp.status < 300:
                return True, f"enviado para ntfy.sh/{topic}"
            return False, f"HTTP {resp.status}"
    except Exception as exc:
        return False, str(exc)


def _send_callmebot_whatsapp(phone, apikey, message_text):
    if not phone or not apikey:
        return False, "CallMeBot não configurado"
    params = urllib.parse.urlencode({"phone": phone, "text": message_text, "apikey": apikey})
    url = f"https://api.callmebot.com/whatsapp.php?{params}"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, context=SSL_CTX, timeout=18) as resp:
            return (200 <= resp.status < 300), f"HTTP {resp.status}"
    except Exception as exc:
        return False, str(exc)


def _send_telegram(token, chat_id, message_text):
    if not token or not chat_id:
        return False, "Telegram não configurado"
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    data = urllib.parse.urlencode({"chat_id": chat_id, "text": message_text}).encode("utf-8")
    try:
        req = urllib.request.Request(url, data=data, method="POST")
        with urllib.request.urlopen(req, context=SSL_CTX, timeout=18) as resp:
            return (200 <= resp.status < 300), f"HTTP {resp.status}"
    except Exception as exc:
        return False, str(exc)


def dispatch_all_channels(title, message_text, local_cfg, urgent=True):
    results = {}

    ok_wpp, info_wpp = _send_whatsapp_baileys(message_text)
    results["whatsapp_baileys"] = {"ok": ok_wpp, "info": info_wpp}
    print(f"  [WhatsApp Baileys] {'OK' if ok_wpp else 'SKIP/ERR'} — {info_wpp}")

    ntfy_topic = _get_channel_setting("NTFY_TOPIC", "ntfy_topic", local_cfg)
    ok_ntfy, info_ntfy = _send_ntfy_push(ntfy_topic, title, message_text, urgent=urgent)
    results["ntfy_push"] = {"ok": ok_ntfy, "info": info_ntfy}
    print(f"  [Push ntfy.sh]     {'OK' if ok_ntfy else 'SKIP/ERR'} — {info_ntfy}")

    cmb_phone = _get_channel_setting("CALLMEBOT_PHONE", "callmebot_phone", local_cfg)
    cmb_key = _get_channel_setting("CALLMEBOT_APIKEY", "callmebot_apikey", local_cfg)
    if cmb_phone and cmb_key:
        ok_cmb, info_cmb = _send_callmebot_whatsapp(cmb_phone, cmb_key, message_text)
        results["callmebot_whatsapp"] = {"ok": ok_cmb, "info": info_cmb}
        print(f"  [CallMeBot WPP]    {'OK' if ok_cmb else 'ERR'} — {info_cmb}")

    tg_tok = _get_channel_setting("TELEGRAM_BOT_TOKEN", "telegram_bot_token", local_cfg)
    tg_cid = _get_channel_setting("TELEGRAM_CHAT_ID", "telegram_chat_id", local_cfg)
    if tg_tok and tg_cid:
        ok_tg, info_tg = _send_telegram(tg_tok, tg_cid, message_text)
        results["telegram"] = {"ok": ok_tg, "info": info_tg}
        print(f"  [Telegram]         {'OK' if ok_tg else 'ERR'} — {info_tg}")

    return results


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    args = sys.argv[1:]
    is_test = "--test" in args
    no_fetch = "--no-fetch" in args
    threshold_mm = DEFAULT_THRESHOLD_MM
    for a in args:
        if a.startswith("--threshold="):
            try:
                threshold_mm = float(a.split("=", 1)[1].replace(",", "."))
            except Exception:
                pass

    now_brt = _now_brt()
    today_iso = now_brt.strftime("%Y-%m-%d")
    now_clock = now_brt.strftime("%d/%m/%Y %H:%M")
    local_cfg = _load_json(LOCAL_CFG_PATH, {})

    if not no_fetch:
        _refresh_stations_live()

    acum = _load_json(ACUM_PATH, {})
    estacoes = list(acum.get("estacoes") or [])
    resumo = acum.get("resumo") or {}

    if is_test:
        # Mostra leitura real atual das estações no teste
        top_hoje = sorted(
            [
                (
                    str(s.get("nome_curto") or s.get("nome") or s.get("codigo")),
                    str(s.get("codigo") or ""),
                    float(s.get("chuva_hoje") or 0.0),
                )
                for s in estacoes
                if s.get("chuva_hoje") is not None
            ],
            key=lambda x: -x[2],
        )
        top_str = (
            ", ".join(f"{n}: {_fmt_mm(v)} mm" for n, _, v in top_hoje[:3])
            if top_hoje
            else "Sem chuva registrada hoje"
        )
        title = "TESTE · Alerta de Chuva > 20 mm (Rio das Ostras)"
        msg = (
            f"✅ *TESTE — Monitor de Chuva > {_fmt_mm(threshold_mm)} mm Ativado!*\n"
            f"📍 *TEMPO em Rio das Ostras* ({now_clock} BRT)\n\n"
            f"Assim que qualquer estação ultrapassar *{_fmt_mm(threshold_mm)} mm* de chuva acumulada no dia "
            f"(com avisos de escalonamento em 30, 50, 75 e 100 mm), você receberá um alerta imediato aqui e no push urgente.\n\n"
            f"🌧️ *Leitura atual hoje:* {top_str}\n"
            f"🌊 *Rio Jundiá:* {resumo.get('rio_jundia_cota', '--')} ({resumo.get('rio_jundia_status', '--')})\n"
            f"🔗 {PORTAL_URL}"
        )
        print(f"[ALERTA CHUVA 20mm] Executando envio de TESTE ({now_clock} BRT)...")
        res = dispatch_all_channels(title, msg, local_cfg, urgent=False)
        any_ok = any(v.get("ok") for v in res.values())
        sys.exit(0 if any_ok else 1)

    # Verifica chuva_hoje em todas as estações
    over_list = []
    max_hoje_mm = 0.0
    for st in estacoes:
        ch = st.get("chuva_hoje")
        if ch is None:
            continue
        try:
            mm = float(ch)
        except Exception:
            continue
        if mm > max_hoje_mm:
            max_hoje_mm = mm
        if mm >= threshold_mm:
            over_list.append({
                "codigo": str(st.get("codigo") or ""),
                "nome": str(st.get("nome_curto") or st.get("nome") or "Estação"),
                "chuva_hoje": round(mm, 1),
                "chuva_1h": round(float(st.get("chuva_1h") or 0.0), 1),
                "taxa": round(float(st.get("chuva_taxa_atual") or 0.0), 1),
                "inicio": str(st.get("inicio_chuva_hoje") or ""),
            })

    over_list.sort(key=lambda x: -x["chuva_hoje"])

    state = _load_json(STATE_PATH, {})
    if state.get("date_iso") != today_iso:
        state = {
            "date_iso": today_iso,
            "last_notified_band_mm": 0,
            "notified_stations": {},
            "history": [],
        }

    if not over_list:
        print(
            f"[ALERTA CHUVA 20mm] {now_clock} BRT | Máx hoje: {_fmt_mm(max_hoje_mm)} mm (< {_fmt_mm(threshold_mm)} mm). Nenhum disparo necessário."
        )
        state["last_checked_brt"] = now_clock
        state["max_hoje_mm"] = round(max_hoje_mm, 1)
        _save_json(STATE_PATH, state)
        return

    top = over_list[0]
    current_band = _band_for_mm(top["chuva_hoje"], threshold_mm)
    prev_band = int(state.get("last_notified_band_mm") or 0)

    if current_band <= prev_band:
        print(
            f"[ALERTA CHUVA 20mm] {now_clock} BRT | {top['nome']} em {_fmt_mm(top['chuva_hoje'])} mm "
            f"(patamar {current_band} mm já alertado hoje). Sem duplicata."
        )
        state["last_checked_brt"] = now_clock
        state["max_hoje_mm"] = round(max_hoje_mm, 1)
        _save_json(STATE_PATH, state)
        return

    # Novo patamar ultrapassado -> DISPARA ALERTA!
    linhas_est = []
    for item in over_list[:5]:
        extra = f" (1h: {_fmt_mm(item['chuva_1h'])} mm)" if item["chuva_1h"] > 0 else ""
        linhas_est.append(f"• *{item['nome']} ({item['codigo']}):* {_fmt_mm(item['chuva_hoje'])} mm{extra}")

    title = f"ALERTA CHUVA > {current_band} mm · {top['nome']} ({_fmt_mm(top['chuva_hoje'])} mm)"
    msg = (
        f"🚨 *ALERTA DE CHUVA ACIMA DE {current_band} mm — Rio das Ostras*\n"
        f"🕒 {now_clock} BRT\n\n"
        f"Estações acima de {_fmt_mm(threshold_mm)} mm hoje:\n"
        + "\n".join(linhas_est)
        + f"\n\n🌊 *Rio Jundiá:* {resumo.get('rio_jundia_cota', '--')} ({resumo.get('rio_jundia_status', '--')})\n"
        f"📊 Acompanhe ao vivo: {PORTAL_URL}"
    )

    print(f"[ALERTA CHUVA 20mm] DISPARANDO ALERTA (patamar {current_band} mm · topo {top['nome']} {_fmt_mm(top['chuva_hoje'])} mm)...")
    res = dispatch_all_channels(title, msg, local_cfg, urgent=True)
    any_ok = any(v.get("ok") for v in res.values())

    state["last_checked_brt"] = now_clock
    state["max_hoje_mm"] = round(max_hoje_mm, 1)
    if any_ok:
        state["last_notified_band_mm"] = current_band
        for item in over_list:
            state.setdefault("notified_stations", {})[item["codigo"]] = item["chuva_hoje"]
        state.setdefault("history", []).append({
            "hora_brt": now_clock,
            "band_mm": current_band,
            "top_station": top["nome"],
            "top_mm": top["chuva_hoje"],
            "channels": {k: v["ok"] for k, v in res.items()},
        })
    _save_json(STATE_PATH, state)


if __name__ == "__main__":
    main()
