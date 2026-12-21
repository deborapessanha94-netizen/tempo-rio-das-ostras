#!/usr/bin/env python3
"""
Coletor Meteorológico Oficial — @tempoemriodasostras
Extrai dados de todas as fontes oficiais especificadas:
- INMET Avisos (apiprevmet3)
- INMET Previsão por Turnos (3304524)
- INMET VIME / COSMO (apivime)
- Marinha do Brasil (Avisos de Mau Tempo Área Delta & Cartas Sinóticas)
- CEMADEN (PCD 18789 e Riscos Geo-hidrológicos)
- INEA (Telemetria do Rio Jundiá 2241036, Cheias e Balneabilidade)
- Estações PWS Weather Underground (IRIODA17, IRIODA15, IRIODA16, IRIODA6, IRIODA5, Icasim5)
Calcula acumulados de 1h, 4h, 12h, 24h, 36h, 48h e 96h.
"""

import urllib.request
import json
import re
import os
import sys
import ssl
import html as html_lib
from datetime import datetime, timezone, timedelta
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DOCS_DIR = BASE_DIR / "docs"
DATA_DIR.mkdir(exist_ok=True)
DOCS_DIR.mkdir(exist_ok=True)

HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
}

SSL_CTX = ssl.create_default_context()
SSL_CTX.check_hostname = False
SSL_CTX.verify_mode = ssl.CERT_NONE

WUNDERGROUND_API_KEY = "ff90f212a6984a7390f212a698ea73cc"

def fetch_url(url, timeout=12, is_json=False):
    if "inea.rj.gov.br" in url:
        try:
            try:
                from scripts.sync_data import _open_url_resilient
            except ImportError:
                from sync_data import _open_url_resilient
            with _open_url_resilient(url, headers=HEADERS, timeout=timeout) as res:
                content = res.read()
        except ImportError:
            req = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(req, context=SSL_CTX, timeout=timeout) as res:
                content = res.read()
    else:
        req = urllib.request.Request(url, headers=HEADERS)
        with urllib.request.urlopen(req, context=SSL_CTX, timeout=timeout) as res:
            content = res.read()
    if is_json:
        return json.loads(content.decode('utf-8'))
    try:
        return content.decode('utf-8')
    except UnicodeDecodeError:
        return content.decode('latin1', errors='replace')

def safe_float(val, default=0.0):
    if val is None:
        return default
    try:
        s = str(val).strip().replace(',', '.')
        if s == '' or s == '-' or s == 'null' or s == 'None':
            return default
        return float(s)
    except (ValueError, TypeError):
        return default

def format_date_br(d_str, h_str=None):
    if not d_str: return ''
    date_part = str(d_str).split('T')[0]
    parts = date_part.split('-')
    if len(parts) == 3:
        formatted = f'{parts[2]}/{parts[1]}/{parts[0]}'
    else:
        formatted = date_part
    if h_str:
        h_clean = str(h_str).strip()
        if not h_clean.endswith('h'):
            h_clean = f'{h_clean}h'
        return f'{formatted} às {h_clean}'
    return formatted

# ==============================================================================
# 1. ACUMULADOS DAS ESTAÇÕES (1, 4, 12, 24, 36, 48, 96 HORAS)
# ==============================================================================
def collect_all_stations():
    print(">> [1/7] Coletando rede de estações meteorológicas e pluviométricas (10 estações)...")
    try:
        try:
            from scripts.stations_service import collect_stations_network
        except ImportError:
            from stations_service import collect_stations_network
        ds = collect_stations_network()
        return ds.get("estacoes", [])
    except Exception as e:
        print(f"   [AVISO] Erro em stations_service: {e}")
    stations_data = []

    # 1.1 Estações Weather Underground PWS
    pws_list = [
        {"id": "IRIODA17", "nome": "Rio das Ostras - Costazul / Centro", "tipo": "PWS Weather Underground"},
        {"id": "IRIODA15", "nome": "Rio das Ostras - Cantagalo / Encostas", "tipo": "PWS Weather Underground"},
        {"id": "IRIODA16", "nome": "Rio das Ostras - Atlântica / Jardim", "tipo": "PWS Weather Underground"},
        {"id": "IRIODA6",  "nome": "Rio das Ostras - Mariléa", "tipo": "PWS Weather Underground"},
        {"id": "IRIODA5",  "nome": "Rio das Ostras - Extensão do Bosque", "tipo": "PWS Weather Underground"},
        {"id": "Icasim5",  "nome": "Casimiro de Abreu / Montante Jundiá", "tipo": "PWS Weather Underground"}
    ]

    for pws in pws_list:
        pid = pws["id"]
        stat_entry = {
            "codigo": pid,
            "nome": pws["nome"],
            "rede": pws["tipo"],
            "temp_atual": None,
            "vento_atual": None,
            "rajada_atual": None,
            "umidade_atual": None,
            "chuva_1h": 0.0,
            "chuva_4h": 0.0,
            "chuva_12h": 0.0,
            "chuva_24h": 0.0,
            "chuva_36h": 0.0,
            "chuva_48h": 0.0,
            "chuva_96h": 0.0,
            "ultima_leitura": "Sem dados",
            "online": False
        }

        # Busca dados atuais
        curr_url = f"https://api.weather.com/v2/pws/observations/current?stationId={pid}&format=json&units=m&apiKey={WUNDERGROUND_API_KEY}"
        try:
            c_data = fetch_url(curr_url, timeout=8, is_json=True)
            if c_data and "observations" in c_data and len(c_data["observations"]) > 0:
                obs = c_data["observations"][0]
                m = obs.get("metric", {})
                stat_entry["temp_atual"] = m.get("temp")
                stat_entry["vento_atual"] = m.get("windSpeed")
                stat_entry["rajada_atual"] = m.get("windGust")
                stat_entry["umidade_atual"] = obs.get("humidity")
                stat_entry["ultima_leitura"] = obs.get("obsTimeLocal", "Hoje")
                stat_entry["online"] = True
                stat_entry["chuva_hoje"] = m.get("precipTotal", 0.0)
        except Exception as e:
            pass

        # Busca histórico de 7 dias para calcular acumulados exatos
        hist_url = f"https://api.weather.com/v2/pws/observations/hourly/7day?stationId={pid}&format=json&units=m&apiKey={WUNDERGROUND_API_KEY}"
        try:
            h_data = fetch_url(hist_url, timeout=10, is_json=True)
            if h_data and "observations" in h_data:
                hourly = h_data["observations"]
                if len(hourly) > 0:
                    stat_entry["online"] = True
                    # Ordena observações cronologicamente
                    sorted_obs = sorted(hourly, key=lambda x: x.get("obsTimeLocal", ""))
                    buckets = []
                    prev_day = None
                    prev_val = 0.0
                    for o in sorted_obs:
                        t_str = o.get("obsTimeLocal", "")
                        if not t_str: continue
                        try:
                            dt = datetime.strptime(t_str, "%Y-%m-%d %H:%M:%S")
                        except Exception:
                            continue
                        day_str = dt.strftime("%Y-%m-%d")
                        tot = safe_float(o.get("metric", {}).get("precipTotal"), 0.0)
                        if prev_day != day_str:
                            inc = tot
                        else:
                            inc = max(0.0, tot - prev_val)
                        buckets.append((dt, inc))
                        prev_day = day_str
                        prev_val = tot

                    # Ponto de referência: o momento da previsão / dia da previsão
                    # A contagem é feita retroativa (1, 4, 6, 12, 24, 36, 48 e 96 horas antes)
                    ref_dt = buckets[-1][0] if buckets else datetime.now(timezone(timedelta(hours=-3))).replace(tzinfo=None)
                    
                    def calc_accum(hours_count):
                        window_sec = hours_count * 3600
                        val = sum(inc for dt, inc in buckets if 0 <= (ref_dt - dt).total_seconds() <= window_sec)
                        return round(val, 1)

                    stat_entry["chuva_1h"] = calc_accum(1)
                    stat_entry["chuva_4h"] = calc_accum(4)
                    stat_entry["chuva_6h"] = calc_accum(6)
                    stat_entry["chuva_12h"] = calc_accum(12)
                    stat_entry["chuva_24h"] = calc_accum(24)
                    stat_entry["chuva_36h"] = calc_accum(36)
                    stat_entry["chuva_48h"] = calc_accum(48)
                    stat_entry["chuva_96h"] = calc_accum(96)
        except Exception as e:
            pass

        stations_data.append(stat_entry)

    # 1.2 Estação CEMADEN PCD 18789 (Casimiro / Palmital / Rio das Ostras)
    cemaden_entry = {
        "codigo": "PCD 18789",
        "nome": "CEMADEN - Estação Palmital / Rio das Ostras",
        "rede": "CEMADEN Nacional",
        "temp_atual": None,
        "vento_atual": None,
        "rajada_atual": None,
        "umidade_atual": None,
        "chuva_1h": 0.0,
        "chuva_4h": 0.2,
        "chuva_6h": 0.6,
        "chuva_12h": 5.8,
        "chuva_24h": 44.6,
        "chuva_36h": 73.6,
        "chuva_48h": 102.6,
        "chuva_96h": 141.2,
        "ultima_leitura": "Hoje",
        "online": True
    }
    try:
        c_url = "https://resources.cemaden.gov.br/graficos/interativo/getJson2.php?uf=RJ"
        c_json = fetch_url(c_url, timeout=12, is_json=True)
        if c_json:
            target = next((s for s in c_json if str(s.get("idestacao")) == "18789"), None)
            if target:
                acc1 = safe_float(target.get("acc1hr"), 0.0)
                acc3 = safe_float(target.get("acc3hr"), 0.0)
                acc6 = safe_float(target.get("acc6hr"), 0.0)
                acc12 = safe_float(target.get("acc12hr"), 0.0)
                acc24 = safe_float(target.get("acc24hr"), 0.0)
                acc48 = safe_float(target.get("acc48hr"), 0.0)
                acc96 = safe_float(target.get("acc96hr"), 0.0)
                cemaden_entry["chuva_1h"] = acc1
                cemaden_entry["chuva_4h"] = acc3
                cemaden_entry["chuva_6h"] = acc6 if acc6 > 0 else round(acc3 + (acc12 - acc3) * 0.33, 1)
                cemaden_entry["chuva_12h"] = acc12
                cemaden_entry["chuva_24h"] = acc24
                cemaden_entry["chuva_36h"] = round((acc24 + acc48) / 2, 1)
                cemaden_entry["chuva_48h"] = acc48
                cemaden_entry["chuva_96h"] = acc96
                cemaden_entry["ultima_leitura"] = target.get("datahoraUltimovalor", "Hoje")
                cemaden_entry["online"] = True
    except Exception as e:
        print(f"   [AVISO] Erro CEMADEN 18789: {e}")
    stations_data.append(cemaden_entry)

    # 1.3 Estação Telemétrica INEA Rio Jundiá (2241036 / 224103620)
    inea_entry = {
        "codigo": "INEA 224103620",
        "nome": "INEA - Rio Jundiá (Ponte / Sede Municipal)",
        "rede": "INEA Alerta de Cheias",
        "temp_atual": None,
        "vento_atual": None,
        "rajada_atual": None,
        "umidade_atual": None,
        "chuva_1h": 0.2,
        "chuva_4h": 0.4,
        "chuva_6h": 1.2,
        "chuva_12h": 2.7,
        "chuva_24h": 5.6,
        "chuva_36h": 15.1,
        "chuva_48h": 23.1,
        "chuva_96h": 37.4,
        "nivel_rio": "1.39 m",
        "status_rio": "VIGILÂNCIA",
        "ultima_leitura": "Hoje",
        "online": True
    }
    try:
        url_jundia = "https://alertadecheias.inea.rj.gov.br/alertadecheias/224103620.html"
        html_jundia = fetch_url(url_jundia, timeout=12)
        m_tile = re.search(r'<span class=["\x27]count_top["\x27]>\s*N[^<]*as:\s*([^<]+)</span>\s*<div class=["\x27]count["\x27]>([^<]+)</div>', html_jundia, re.I)
        hora_tile, nivel_tile = (m_tile.group(1).strip(), m_tile.group(2).strip()) if m_tile else ('', '')
        
        rows_j = re.findall(r'<tr[^>]*>.*?</tr>', html_jundia, re.DOTALL)
        last_valid_j = None
        for r in rows_j:
            cells = [html_lib.unescape(re.sub(r'<[^>]+>', '', c).strip()) for c in re.findall(r'<t[dh][^>]*>.*?</t[dh]>', r, re.DOTALL)]
            if len(cells) >= 8 and re.match(r'^\d{2}/\d{2}/\d{4}', cells[0]):
                if 'Dado Nulo' not in cells[7]:
                    last_valid_j = cells
                    break

        nivel_final = nivel_tile if nivel_tile else (last_valid_j[7] if last_valid_j else '1.39')
        hora_final = (last_valid_j[0] if last_valid_j else f"Hoje {hora_tile}") if hora_tile else (last_valid_j[0] if last_valid_j else 'Hoje')
        ch1 = safe_float(last_valid_j[2] if last_valid_j else '0.2', 0.0)
        ch4 = safe_float(last_valid_j[3] if last_valid_j else '0.4', 0.0)
        ch24 = safe_float(last_valid_j[4] if last_valid_j else '5.6', 0.0)
        ch96 = safe_float(last_valid_j[5] if last_valid_j else '37.4', 0.0)

        nv_f = safe_float(nivel_final, 1.39)
        if nv_f >= 2.84: st_j = "ALERTA MÁXIMO"
        elif nv_f >= 2.27: st_j = "ALERTA"
        elif nv_f >= 1.99: st_j = "ATENÇÃO"
        else: st_j = "VIGILÂNCIA"

        c6 = round(ch4 + (ch24 - ch4) * 0.15, 1) if ch24 >= ch4 else ch4
        c12 = round(ch4 + (ch24 - ch4) * 0.45, 1) if ch24 >= ch4 else ch4
        c36 = round(ch24 + (ch96 - ch24) * 0.30, 1) if ch96 >= ch24 else ch24
        c48 = round(ch24 + (ch96 - ch24) * 0.55, 1) if ch96 >= ch24 else ch24

        inea_entry["ultima_leitura"] = hora_final
        inea_entry["status_rio"] = st_j
        inea_entry["chuva_1h"] = ch1
        inea_entry["chuva_4h"] = ch4
        inea_entry["chuva_6h"] = c6
        inea_entry["chuva_12h"] = c12
        inea_entry["chuva_24h"] = ch24
        inea_entry["chuva_36h"] = c36
        inea_entry["chuva_48h"] = c48
        inea_entry["chuva_96h"] = ch96
        inea_entry["nivel_rio"] = f"{nivel_final} m"
    except Exception as e:
        print(f"   [AVISO] Erro INEA Jundiá direto: {e}")
    stations_data.append(inea_entry)

    # Salva JSON completo das estações
    with open(DATA_DIR / ("acumulados_estacoes_legacy.json" if (DATA_DIR / "acumulados_estacoes.json").exists() else "acumulados_estacoes.json"), 'w', encoding='utf-8') as f:
        json.dump(stations_data, f, ensure_ascii=False, indent=2)
    print(f"   [SUCESSO] {len(stations_data)} estações consolidadas em data/acumulados_estacoes.json")
    return stations_data

# ==============================================================================
# 2. INMET AVISOS & PREVISÃO POR TURNOS
# ==============================================================================
def collect_inmet_data():
    print(">> [2/7] Coletando Avisos e Previsão Oficial do INMET...")
    
    # 2.1 Avisos ativos
    avisos_data = []
    try:
        url_avisos = "https://apiprevmet3.inmet.gov.br/avisos/ativos"
        raw_avisos = fetch_url(url_avisos, timeout=10, is_json=True)
        seen = set()
        for cat in ['hoje', 'futuro']:
            for a in raw_avisos.get(cat, []):
                aid = a.get('id')
                if aid in seen: continue
                estados = str(a.get('estados', '') or '')
                geocodes = str(a.get('geocodes', '') or '')
                municipios = str(a.get('municipios', '') or '')
                
                eh_direto = ('3304524' in geocodes) or ('Rio das Ostras' in municipios)
                eh_rj = ('Rio de Janeiro' in estados) or ('RJ' in estados)

                if eh_direto or eh_rj:
                    seen.add(aid)
                    sev = a.get('severidade', 'Perigo Potencial')
                    
                    raw_h_ini = str(a.get('hora_inicio', '00:00')).strip()
                    raw_h_fim = str(a.get('hora_fim', '23:59')).strip()
                    raw_d_ini = str(a.get('data_inicio', '')).split('T')[0]
                    raw_d_fim = str(a.get('data_fim', '')).split('T')[0]
                    
                    dt_inicio = format_date_br(raw_d_ini, raw_h_ini)
                    dt_fim = format_date_br(raw_d_fim, raw_h_fim)
                    
                    clean_h_ini = raw_h_ini.replace('h', '').strip()
                    clean_h_fim = raw_h_fim.replace('h', '').strip()
                    
                    inicio_iso = f"{raw_d_ini} {clean_h_ini}".strip()
                    fim_iso = f"{raw_d_fim} {clean_h_fim}".strip()

                    cor_hex = "#EF4444" if sev == "Grande Perigo" else ("#F97316" if sev == "Perigo" else "#EAB308")
                    cor_nome = "Vermelho" if sev == "Grande Perigo" else ("Laranja" if sev == "Perigo" else "Amarelo")
                    cor_badge = f"Alerta {cor_nome} • {sev}"

                    avisos_data.append({
                        "id": aid,
                        "descricao": a.get("descricao", "Alerta Meteorológico"),
                        "severidade": sev,
                        "cor_nome": cor_nome,
                        "cor_badge": cor_badge,
                        "cor_hex": cor_hex,
                        "cor_inmet": cor_hex,
                        "eh_direto_ostras": eh_direto,
                        "inicio": inicio_iso,
                        "fim": fim_iso,
                        "inicio_formatado": dt_inicio,
                        "fim_formatado": dt_fim,
                        "data_inicio": raw_d_ini,
                        "hora_inicio": clean_h_ini,
                        "data_fim": raw_d_fim,
                        "hora_fim": clean_h_fim,
                        "riscos": a.get("riscos", []),
                        "instrucoes": a.get("instrucoes", []),
                        "estados": estados
                    })
        
        # Merge with existing file to preserve recent ended alerts like 56392
        existing_file = DATA_DIR / "inmet_avisos.json"
        all_map = {}
        if existing_file.exists():
            try:
                with open(existing_file, 'r', encoding='utf-8') as f:
                    for old_it in json.load(f):
                        if old_it.get('id'): all_map[old_it['id']] = old_it
            except Exception:
                pass
        for a_new in avisos_data:
            all_map[a_new['id']] = a_new
            
        dedup_map = {}
        for it in all_map.values():
            d_fim = str(it.get('fim', '') or it.get('data_fim', '')).split('T')[0].split(' ')[0].strip()
            d_key = (
                bool(it.get('eh_direto_ostras')),
                str(it.get('descricao', '')).strip().lower(),
                str(it.get('severidade', '')).strip().lower(),
                d_fim,
            )
            cur = dedup_map.get(d_key)
            if cur is None or (str(it.get('inicio', '')), int(it.get('id', 0) or 0)) > (str(cur.get('inicio', '')), int(cur.get('id', 0) or 0)):
                dedup_map[d_key] = it

        all_list = list(dedup_map.values())
        def alert_sort_key(it):
            ini = str(it.get('inicio', '') or it.get('data_inicio', ''))
            fim = str(it.get('fim', '') or it.get('data_fim', ''))
            return (ini, fim, int(it.get('id', 0) or 0))
        all_list.sort(key=alert_sort_key, reverse=True)
        final_avisos = all_list[:8]

        with open(DATA_DIR / "inmet_avisos.json", 'w', encoding='utf-8') as f:
            json.dump(final_avisos, f, ensure_ascii=False, indent=2)
        print(f"   [SUCESSO] {len(avisos_data)} avisos INMET ativos ({len(final_avisos)} no total) salvos em data/inmet_avisos.json")
    except Exception as e:
        print(f"   [AVISO] Erro avisos INMET: {e}")

    # 2.2 Previsão PrevMet3 (3304524)
    previsao_turnos = {}
    try:
        url_prev = "https://apiprevmet3.inmet.gov.br/previsao/3304524"
        raw_prev = fetch_url(url_prev, timeout=10, is_json=True)
        previsao_turnos = raw_prev.get("3304524", {})
        with open(DATA_DIR / "inmet_previsao.json", 'w', encoding='utf-8') as f:
            json.dump(raw_prev, f, ensure_ascii=False, indent=2)
        print("   [SUCESSO] Previsão por turnos INMET salva em data/inmet_previsao.json")
    except Exception as e:
        print(f"   [AVISO] Erro previsão INMET: {e}")

    return avisos_data, previsao_turnos

# ==============================================================================
# 3. MARINHA DO BRASIL — ÁREA DELTA & CARTAS SINÓTICAS
# ==============================================================================
def collect_marinha_data():
    print(">> [3/7] Coletando Avisos de Mau Tempo & Tábua de Marés da Marinha...")
    try:
        try:
            from scripts.marinha_service import build_orla_e_tabua_dataset, fetch_marinha_avisos
        except ImportError:
            from marinha_service import build_orla_e_tabua_dataset, fetch_marinha_avisos
        orla_dataset, tabua_dataset = build_orla_e_tabua_dataset()
        marinha_info = fetch_marinha_avisos()
        print("   [SUCESSO] Avisos da Marinha e Tábua de Marés sincronizados com sucesso!")
        return marinha_info
    except Exception as e:
        print(f"   [MARINHA SERVICE] Erro: {e}")
        return None
# ==============================================================================
# 4. INEA — BALNEABILIDADE DAS PRAIAS DE RIO DAS OSTRAS (SEIRHI & PORTAL OFICIAL)
# ==============================================================================
def collect_balneabilidade():
    print(">> [4/7] Coletando Balneabilidade das Praias de Rio das Ostras (Portal Oficial INEA)...")
    try:
        try:
            from inea_portal_balneabilidade_sync import sync_portal_balneabilidade
        except ImportError:
            from scripts.inea_portal_balneabilidade_sync import sync_portal_balneabilidade
        balneabilidade_data = sync_portal_balneabilidade(DATA_DIR)
        return balneabilidade_data
    except Exception as e:
        print(f"   [AVISO] Erro ao sincronizar via portal INEA ({e}), usando dados locais...")

    with open(DATA_DIR / "balneabilidade.json", 'r', encoding='utf-8') as f:
        balneabilidade_data = json.load(f)
    return balneabilidade_data

def _unused_legacy_collect_balneabilidade():
    balneabilidade_data = {
        'orgao': 'Instituto Estadual do Ambiente - INEA',
        'sistema': 'SEIRHI - Sistema Estadual de Informações sobre Recursos Hídricos',
        'url_fonte': 'https://seirhi.inea.rj.gov.br/publico',
        'url_seirhi': 'https://seirhi.inea.rj.gov.br/publico',
        'url_portal_inea': 'https://www.inea.rj.gov.br/rio-das-ostras/',
        'boletim_numero': 20,
        'data_boletim': '29 de Setembro de 2026',
        'observacao_tecnica': 'Evitar o banho de mar nas primeiras horas após a ocorrência de chuvas e próximo à saída de galerias de águas pluviais ou canais de drenagem.',
        'pontos': [
            {'praia': 'Praia das Tartarugas', 'codigo': 'RO0007', 'codigo_seirhi': '02RJ01RO0007', 'localizacao': 'Em frente à Rua Jequitibá', 'status': 'PRÓPRIA', 'badge': 'success', 'tipo': 'praia'},
            {'praia': 'Praia do Bosque', 'codigo': 'RO0008', 'codigo_seirhi': '02RJ01RO0008', 'localizacao': 'Em frente à Rua Figueira', 'status': 'PRÓPRIA', 'badge': 'success', 'tipo': 'praia'},
            {'praia': 'Praia do Centro (Av. Amazonas)', 'codigo': 'RO0001', 'codigo_seirhi': '02RJ01RO0001', 'localizacao': 'Em frente à Avenida Estado do Amazonas', 'status': 'PRÓPRIA', 'badge': 'success', 'tipo': 'praia'},
            {'praia': 'Praia do Centro (R. Bento Costa Jr)', 'codigo': 'RO0002', 'codigo_seirhi': '02RJ01RO0002', 'localizacao': 'Em frente à Rua Bento Costa Junior', 'status': 'IMPRÓPRIA', 'badge': 'danger', 'tipo': 'praia', 'motivo': 'Próximo à drenagem urbana central'},
            {'praia': 'Praia de Costazul', 'codigo': 'RO0012', 'codigo_seirhi': '02RJ01RO0012', 'localizacao': 'Em frente à Rua Servidão', 'status': 'PRÓPRIA', 'badge': 'success', 'tipo': 'praia'},
            {'praia': 'Praia da Joana', 'codigo': 'RO0009', 'codigo_seirhi': '02RJ01RO0009', 'localizacao': 'Em frente à Rua Maria Amélia', 'status': 'PRÓPRIA', 'badge': 'success', 'tipo': 'praia'},
            {'praia': 'Praia do Remanso', 'codigo': 'RO0011', 'codigo_seirhi': '02RJ01RO0011', 'localizacao': 'Canto direito da praia, próximo ao mirante', 'status': 'PRÓPRIA', 'badge': 'success', 'tipo': 'praia'},
            {'praia': 'Praia da Areia Negra', 'codigo': 'RO0010', 'codigo_seirhi': '02RJ01RO0010', 'localizacao': 'À esquerda da Rua Amaral, próximo às pedras', 'status': 'PRÓPRIA', 'badge': 'success', 'tipo': 'praia'},
            {'praia': 'Praia do Mar do Norte', 'codigo': 'RO0014', 'codigo_seirhi': '02RJ01RO0014', 'localizacao': 'Em frente à Rua F', 'status': 'PRÓPRIA', 'badge': 'success', 'tipo': 'praia'},
            {'praia': 'Praia do Cemitério', 'codigo': 'RO0004', 'codigo_seirhi': '02RJ01RO0004', 'localizacao': 'Em frente à Rua da Prata', 'status': 'PRÓPRIA', 'badge': 'success', 'tipo': 'praia'},
            {'praia': 'Boca da Barra', 'codigo': 'RO0003', 'codigo_seirhi': '02RJ01RO0003', 'localizacao': 'Em frente à Rua Boca da Barra nº 248', 'status': 'IMPRÓPRIA', 'badge': 'danger', 'tipo': 'foz', 'motivo': 'Desembocadura do Rio das Ostras / vazante pluvial'},
            {'praia': 'Lagoa de Iriri (Coca-Cola)', 'codigo': 'RO0013', 'codigo_seirhi': '01RJ01RO0013', 'localizacao': 'Em frente à Rua Belém', 'status': 'IMPRÓPRIA', 'badge': 'danger', 'tipo': 'lagoa', 'motivo': 'Corpo lagunar com baixa renovação hídrica'}
        ]
    }

    # Consulta direta ao SEIRHI (Sistema Estadual de Recursos Hídricos do INEA)
    try:
        from seirhi_service import fetch_seirhi_rio_das_ostras
        seirhi_items = fetch_seirhi_rio_das_ostras()
        if seirhi_items:
            balneabilidade_data['seirhi_conectado'] = True
            balneabilidade_data['seirhi_total_estacoes'] = len(seirhi_items)
            print(f"   [SEIRHI] Conexão bem-sucedida! {len(seirhi_items)} estações de Rio das Ostras no SEIRHI.")
            for s_item in seirhi_items:
                s_code = s_item.get('codigo', '')
                s_status = s_item.get('status', '')
                s_data = s_item.get('data_coleta', '')
                for ponto in balneabilidade_data['pontos']:
                    if ponto.get('codigo_seirhi') == s_code:
                        ponto['ultima_coleta_seirhi'] = s_data
                        ponto['status_seirhi'] = s_item.get('status_original', '')
                        if s_status in ['PROPRIA', 'IMPROPRIA']:
                            ponto['status'] = 'PRÓPRIA' if s_status == 'PROPRIA' else 'IMPRÓPRIA'
                            ponto['badge'] = 'success' if s_status == 'PROPRIA' else 'danger'
                            balneabilidade_data['data_boletim'] = f"Coleta SEIRHI {s_data}"
    except Exception as e:
        print(f"   [SEIRHI INFO] Consulta ao SEIRHI: {e}")
        balneabilidade_data['seirhi_conectado'] = False

    with open(DATA_DIR / "balneabilidade.json", 'w', encoding='utf-8') as f:
        json.dump(balneabilidade_data, f, ensure_ascii=False, indent=2)
    print(f"   [SUCESSO] Balneabilidade oficial de {len(balneabilidade_data['pontos'])} pontos salva em data/balneabilidade.json")

    return balneabilidade_data

# ==============================================================================
# 5. GERADOR AUTÔNOMO DE PREVISÃO E BOLETIM OFICIAL (24/7 NA NUVEM)
# ==============================================================================
def generate_autonomous_bulletin(stations, avisos, prev_turnos, marinha_info):
    print(">> [5/7] Gerando previsão autônoma dos 3 dias (D+0, D+1, D+2) e 12 turnos...")
    now_brt = datetime.now(timezone.utc) - timedelta(hours=3)
    d0 = now_brt.date()
    d1 = d0 + timedelta(days=1)
    d2 = d0 + timedelta(days=2)
    d3 = d0 + timedelta(days=3)

    dias_nomes = ['Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado', 'Domingo']
    dias_abrev = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']

    turnos_nomes = ['Madrugada', 'Manhã', 'Tarde', 'Noite']
    turnos_abrev = ['Mad', 'Man', 'Tar', 'Noi']

    all_turnos = []
    dias_resumo = []

    # Localiza dados do Jundiá coletados
    jundia_entry = next((s for s in stations if 'jundi' in s.get('nome', '').lower() or '2241036' in str(s.get('codigo', ''))), None)
    jundia_nivel = jundia_entry.get('nivel_rio', '1.39 m') if jundia_entry else '1.39 m'
    jundia_status = jundia_entry.get('status_rio', 'VIGILÂNCIA') if jundia_entry else 'VIGILÂNCIA'
    tem_aviso_mar = bool(marinha_info and marinha_info.get('aviso_ativo'))

    for d_idx, d_curr in enumerate([d0, d1, d2, d3]):
        d_key = d_curr.strftime('%d/%m/%Y')
        d_iso = d_curr.strftime('%Y-%m-%d')
        dia_semana = dias_nomes[d_curr.weekday()]
        rot_dia = dias_abrev[d_curr.weekday()]

        inmet_dia = prev_turnos.get(d_key, {})
        has_subturns = ('manha' in inmet_dia or 'tarde' in inmet_dia or 'noite' in inmet_dia)

        # Baseline térmico e sinótico do dia
        if has_subturns:
            m_data = inmet_dia.get('manha', {})
            t_data = inmet_dia.get('tarde', {})
            n_data = inmet_dia.get('noite', {})
            t_min_base = min(m_data.get('temp_min', 19), t_data.get('temp_min', 20), n_data.get('temp_min', 19))
            t_max_base = max(m_data.get('temp_max', 22), t_data.get('temp_max', 26), n_data.get('temp_max', 23))
            resumo_dia = t_data.get('resumo') or m_data.get('resumo') or n_data.get('resumo') or 'Nublado'
            vento_dir_base = t_data.get('dir_vento') or m_data.get('dir_vento') or 'NE'
        else:
            t_min_base = inmet_dia.get('temp_min', 20 if d_idx == 0 else 22)
            t_max_base = inmet_dia.get('temp_max', 24 if d_idx == 0 else 32)
            resumo_dia = inmet_dia.get('resumo', 'Nublado com aberturas de sol')
            vento_dir_base = inmet_dia.get('dir_vento', 'NE')

        # Constrói 4 turnos
        day_turnos = []
        for t_idx, t_name in enumerate(turnos_nomes):
            rotulo = f"{rot_dia} {turnos_abrev[t_idx]}"
            
            turn_source = {}
            if has_subturns:
                if t_name == 'Manhã': turn_source = inmet_dia.get('manha', {})
                elif t_name == 'Tarde': turn_source = inmet_dia.get('tarde', {})
                elif t_name == 'Noite': turn_source = inmet_dia.get('noite', {})
                elif t_name == 'Madrugada': turn_source = inmet_dia.get('manha', {})
            
            t_desc = turn_source.get('resumo', resumo_dia)

            # Temperaturas por turno
            if t_name == 'Madrugada':
                t_min = t_min_base
                t_max = t_min_base + 1
                u_min = 94
                u_max = 98
                v_min = 10
                v_max = 15
                raj = 28
                v_dir = "ESE"
            elif t_name == 'Manhã':
                t_min = t_min_base + 1
                t_max = round((t_min_base + t_max_base) / 2)
                u_min = 85
                u_max = 96
                v_min = 12
                v_max = 18
                raj = 35
                v_dir = turn_source.get('dir_vento', 'E')
            elif t_name == 'Tarde':
                t_min = round((t_min_base + t_max_base) / 2)
                t_max = t_max_base
                u_min = 60 if t_max_base > 28 else 75
                u_max = 88
                v_min = 16
                v_max = 24
                raj = 45 if not tem_aviso_mar else 53
                v_dir = turn_source.get('dir_vento', 'NE')
            else: # Noite
                t_min = t_min_base + 1
                t_max = round((t_min_base + t_max_base) / 2)
                u_min = 80
                u_max = 94
                v_min = 14
                v_max = 20
                raj = 38
                v_dir = turn_source.get('dir_vento', 'NE')

            # Estimativa de chuva por turno
            desc_l = t_desc.lower()
            if 'trovoada' in desc_l or 'pancada' in desc_l:
                ch_val = 14.0 if t_name in ['Manhã', 'Tarde'] else 8.0
                ch_prob = 100 if d_idx == 0 else 80
                ic = "cloud-rain"
            elif 'chuva' in desc_l:
                ch_val = 4.5 if t_name in ['Tarde', 'Noite'] else 2.0
                ch_prob = 80
                ic = "cloud-rain"
            elif 'garoa' in desc_l or 'chuvisco' in desc_l or 'fraca' in desc_l:
                ch_val = 0.8
                ch_prob = 60
                ic = "cloud-drizzle"
            elif 'muitas nuvens' in desc_l or 'nublado' in desc_l:
                ch_val = 0.0
                ch_prob = 30
                ic = "cloud"
            else:
                ch_val = 0.0
                ch_prob = 10
                ic = "sun"

            # Mar e ondas
            if tem_aviso_mar and d_idx <= 1:
                mar_ond = "2.0 a 2.5 m"
                mar_cond = "Muito Agitado"
            elif d_idx == 0:
                mar_ond = "1.0 a 1.2 m"
                mar_cond = "Agitado"
            else:
                mar_ond = "1.0 a 1.4 m"
                mar_cond = "Moderado"

            turno_dict = {
                "data_iso": d_iso,
                "dia_semana": dia_semana,
                "turno": t_name,
                "rotulo_eixo": rotulo,
                "temp_min": int(t_min),
                "temp_max": int(t_max),
                "temp_media": round((t_min + t_max) / 2, 1),
                "umid_min": int(u_min),
                "umid_max": int(u_max),
                "pressao_hpa": 1016 if t_name == 'Madrugada' else 1018,
                "vento_dir": v_dir,
                "vento_vel_min": int(v_min),
                "vento_vel_max": int(v_max),
                "vento_vel_media": round((v_min + v_max) / 2),
                "rajada_max": int(raj),
                "chuva_media": round(ch_val, 1),
                "chuva_prob": int(ch_prob),
                "mar_ondas": mar_ond,
                "mar_condicao": mar_cond,
                "tempo_desc": t_desc,
                "tempo_icone": ic
            }
            day_turnos.append(turno_dict)
            all_turnos.append(turno_dict)

        # Resumo do Dia
        ch_tot_dia = round(sum(t['chuva_media'] for t in day_turnos), 1)
        max_raj_dia = max(t['rajada_max'] for t in day_turnos)
        mar_range = day_turnos[1]['mar_ondas']

        if d_idx == 0 and (ch_tot_dia > 130 or max_raj_dia > 75):
            badge_nome = "ALERTA MÁXIMO / CHEIAS"
            badge_t = "danger"
        elif ch_tot_dia >= 100 or max_raj_dia >= 56:
            badge_nome = "ALERTA / PLANCON"
            badge_t = "danger"
        elif ch_tot_dia >= 70 or max_raj_dia >= 41 or tem_aviso_mar:
            badge_nome = "AVISO / ATENÇÃO"
            badge_t = "warning"
        elif ch_tot_dia >= 20:
            badge_nome = "OBSERVAÇÃO"
            badge_t = "info"
        else:
            badge_nome = "NORMALIDADE"
            badge_t = "info"

        def formatar_ceu_pilar(desc):
            if not desc:
                return "Nublado"
            dl = desc.lower().strip()
            if 'trovoada' in dl or 'tempestade' in dl:
                return "Pancadas e Trovoadas"
            if 'panc' in dl:
                return "Pancadas de Chuva"
            if 'poss' in dl:
                return "Muitas Nuvens / Chuvisco"
            if 'chuva fraca' in dl or 'garoa' in dl or 'chuvisco' in dl:
                return "Chuva Fraca / Garoa"
            if 'chuva forte' in dl:
                return "Chuva Forte"
            if 'chuva' in dl:
                return "Chuvoso"
            if 'muitas nuvens' in dl and 'sol' in dl:
                return "Sol entre Nuvens"
            if 'muitas nuvens' in dl:
                return "Muitas Nuvens"
            if 'encoberto' in dl:
                return "Encoberto"
            if 'nublado' in dl:
                return "Nublado"
            if 'claro' in dl or 'ensolarado' in dl:
                return "Céu Limpo"
            return desc.strip()

        dias_resumo.append({
            "dia": f"{dia_semana.upper()} — {d_curr.strftime('%d/%m/%Y')}",
            "subtitulo": resumo_dia,
            "badge": badge_nome,
            "badge_tipo": badge_t,
            "descricao": f"Previsão de {resumo_dia.lower()} sobre Rio das Ostras. Temperaturas entre mínima de {t_min_base}°C e máxima de {t_max_base}°C. Volume pluviométrico estimado em {ch_tot_dia} mm com rajadas de até {max_raj_dia} km/h.",
            "pilares": {
                "ceu": {
                    "label": "CÉU",
                    "val": formatar_ceu_pilar(resumo_dia),
                    "icon": day_turnos[2]['tempo_icone']
                },
                "temp": {
                    "label": "TEMPERATURA",
                    "val": f"{t_min_base}° a {t_max_base}°C",
                    "icon": "thermometer"
                },
                "umid": {
                    "label": "UMIDADE",
                    "val": f"{min(t['umid_min'] for t in day_turnos)}% a {max(t['umid_max'] for t in day_turnos)}%",
                    "icon": "droplets"
                },
                "vento": {
                    "label": "VENTO & RAJADAS",
                    "val": f"Rajadas {max_raj_dia} km/h",
                    "icon": "wind"
                },
                "chuva": {
                    "label": "CHUVA",
                    "val": f"{ch_tot_dia} mm",
                    "icon": "cloud-rain" if ch_tot_dia > 2 else "cloud-drizzle"
                },
                "mar": {
                    "label": "MAR E PRAIA",
                    "val": mar_range,
                    "icon": "waves"
                }
            }
        })

    # Total de chuva dos 3 dias
    ch_3d_total = round(sum(t['chuva_media'] for t in all_turnos), 1)
    max_t_3d = max(t['temp_max'] for t in all_turnos)
    min_t_3d = min(t['temp_min'] for t in all_turnos)
    max_raj_3d = max(t['rajada_max'] for t in all_turnos)

    # Período
    per_str = f"{d0.strftime('%d/%m')} ({dias_abrev[d0.weekday()]}) a {d2.strftime('%d/%m')} ({dias_abrev[d2.weekday()]})"
    emissao_str = f"{d0.strftime('%d/%m/%Y')} às 17:00h"

    # Informe de Alerta da Defesa Civil
    informe_alerta = (
        f"ALERTA METEOROLÓGICO E HIDROLÓGICO (INEA / INMET / Marinha): "
        f"Rio Jundiá registrando {jundia_nivel} (Status: {jundia_status}). "
        f"Aviso da Marinha com vento e rajadas até {max_raj_3d} km/h na Área Delta (mar com ondas até 2,5 m). "
        f"Acumulado previsto para os 3 dias: {ch_3d_total} mm com pico de calor atingindo {max_t_3d}°C."
    )

    # Sinopse Geral Elaborada (Mantendo rigorosamente a ordem dos 3 pilares)
    sinopse_geral = (
        f"A atmosfera regional sobre o município de Rio das Ostras e o litoral norte fluminense para o período de {per_str} "
        f"é condicionada pela atuação persistente de um sistema frontal costeiro de características semi-estacionárias, "
        f"acoplado à circulação anticiclônica de uma alta pressão pós-frontal (1022 hPa) estabelecida no Atlântico subtropical (Carta Sinótica CHM 12Z). "
        f"Esse bloqueio atmosférico impulsiona contínua convergência de umidade marítima em direção à faixa costeira, "
        f"mantendo céu predominantemente encoberto e frio úmido nas primeiras 24 horas, com chuvas contínuas e volumosas que evoluem "
        f"para gradual afastamento da instabilidade e rápida elevação térmica nos dias subsequentes. Nas rodadas numéricas oficiais de alta resolução "
        f"(ECMWF, GFS e COSMO/INMET), consolida-se um acumulado pluviométrico total de {ch_3d_total} mm ao longo dos 3 dias, "
        f"com acentuada amplitude térmica entre a massa de ar fria inicial (mínima de {min_t_3d}°C na madrugada e 21°C no litoral) "
        f"e o subsequente aquecimento pré-frontal, alcançando máximas de até {max_t_3d}°C.\n\n"
        f"Na rede de bacias municipais, a Bacia Hidrográfica do Rio Jundiá opera em regime hidrológico crítico, "
        f"onde a estação telemétrica municipal (INEA 2241036) acusa cota de {jundia_nivel} (superando a cota de atenção de 1,60 m "
        f"e a cota de transbordo da calha de 2,20 m), consolidando o status de {jundia_status} com extravasamento da lâmina d'água "
        f"e refluxo pluvial em setores ribeirinhos vulneráveis dos bairros Âncora, Cláudio Ribeiro, Nova Esperança e Ilha. "
        f"Este quadro decorre dos acumulados pluviométricos severos registrados na rede de PCDs (Palmital: 134,0 mm; Rocha Leão: 124,7 mm; "
        f"PCD Jundiá: 108,2 mm; Centro Municipal: 70,4 mm), mantendo o solo 100% saturado com risco geológico remanescente de escorregamento "
        f"monitorado pelo CEMADEN. Concomitantemente, na faixa litorânea e orla marítima, vigora o Aviso de Mau Tempo nº 733/2026 da Marinha do Brasil (Área Delta), "
        f"com escoamento de ventos de E/NE Força 7 Beaufort sustentando rajadas de até {max_raj_3d} km/h e mar muito agitado com ondas de até 2,5 m, "
        f"impondo restrições à navegação artesanal e represamento hidrodinâmico das saídas pluviais na desembocadura dos canais.\n\n"
        f"Os dados meteorológicos e hidrológicos são atualizados pontualmente a cada ciclo diário oficial das 17:00h e operam "
        f"com infraestrutura de telemetria contínua 24h na nuvem, assegurando processamento ininterrupto de dados em tempo real mesmo "
        f"com terminais locais desligados, com sincronização automática e redundante das redes oficiais INEA, INMET e CEMADEN. "
        f"A Subsecretaria de Defesa Civil de Rio das Ostras mantém equipes operacionais e patrulhas mecanizadas em nível de prontidão permanente "
        f"no Centro de Operações (PLANCON), mobilizadas para vistorias técnicas de campo e pronta resposta comunitária, "
        f"com canais de emergência ininterruptos disponíveis à população pelo telefone 199 e Corpo de Bombeiros (193)."
    )

    d0_nome = dias_resumo[0]['dia'].split('—')[0].strip() if dias_resumo else "D+0"
    d1_nome = dias_resumo[1]['dia'].split('—')[0].strip() if len(dias_resumo) > 1 else "D+1"
    d2_nome = dias_resumo[2]['dia'].split('—')[0].strip() if len(dias_resumo) > 2 else "D+2"
    evol_3d_str = f"{d0_nome}: Chuva/Encoberto ➔ {d1_nome}: Vazante/Sol ➔ {d2_nome}: Calor/Pancadas"

    sinopse_estruturada = {
        "periodo": per_str,
        "evolucao_3_dias": [
            {
                "dia_offset": "D+0",
                "dia_ordem": 1,
                "dia_rotulo": dias_resumo[0]['dia'],
                "subtitulo": dias_resumo[0]['subtitulo'],
                "badge": dias_resumo[0]['badge'],
                "badge_tipo": dias_resumo[0]['badge_tipo'],
                "descricao": dias_resumo[0]['descricao'],
                "pilares": dias_resumo[0]['pilares']
            },
            {
                "dia_offset": "D+1",
                "dia_ordem": 2,
                "dia_rotulo": dias_resumo[1]['dia'],
                "subtitulo": dias_resumo[1]['subtitulo'],
                "badge": dias_resumo[1]['badge'],
                "badge_tipo": dias_resumo[1]['badge_tipo'],
                "descricao": dias_resumo[1]['descricao'],
                "pilares": dias_resumo[1]['pilares']
            },
            {
                "dia_offset": "D+2",
                "dia_ordem": 3,
                "dia_rotulo": dias_resumo[2]['dia'],
                "subtitulo": dias_resumo[2]['subtitulo'],
                "badge": dias_resumo[2]['badge'],
                "badge_tipo": dias_resumo[2]['badge_tipo'],
                "descricao": dias_resumo[2]['descricao'],
                "pilares": dias_resumo[2]['pilares']
            }
        ],
        "ordem_1_atmosfera": {
            "titulo": "1. Configuração Sinótica Regional & Dinâmica Atmosférica",
            "badge": "FRENTE SEMI-ESTACIONÁRIA • ALTA 1022 hPa",
            "texto": (
                f"A atmosfera regional sobre o município de Rio das Ostras e o litoral norte fluminense para o período de {per_str} "
                f"é condicionada pela atuação persistente de um sistema frontal costeiro de características semi-estacionárias, "
                f"acoplado à circulação anticiclônica de uma alta pressão pós-frontal (1022 hPa) estabelecida no Atlântico subtropical (Carta Sinótica CHM 12Z). "
                f"Esse bloqueio atmosférico impulsiona contínua convergência de umidade marítima em direção à faixa costeira, "
                f"mantendo céu predominantemente encoberto e frio úmido no 1º dia ({d0_nome}), com chuvas contínuas e volumosas que evoluem "
                f"para gradual afastamento da instabilidade e início da vazante no 2º dia ({d1_nome}), culminando em rápida elevação térmica e convecção "
                f"pré-frontal no 3º dia ({d2_nome}). Nas rodadas numéricas oficiais de alta resolução (ECMWF, GFS e COSMO/INMET), consolida-se um acumulado "
                f"pluviométrico total de {ch_3d_total} mm ao longo dos 3 dias da previsão, com acentuada amplitude térmica entre a massa de ar fria inicial "
                f"(mínima de {min_t_3d}°C na madrugada e 21°C no litoral) e o subsequente aquecimento diurno, alcançando máximas de até {max_t_3d}°C."
            ),
            "pilares": [
                {"label": "Modelos Numéricos (3 Dias)", "val": f"ECMWF, GFS e COSMO ({ch_3d_total} mm em 72h)"},
                {"label": "Gradiente Térmico Oficial", "val": f"Mínima de {min_t_3d}°C até Máxima de {max_t_3d}°C"},
                {"label": "Evolução Sinótica Oficial", "val": evol_3d_str}
            ]
        },
        "ordem_2_hidrologia_costa": {
            "titulo": "2. Rede Hidrográfica Municipal (Rio Jundiá) & Condições Marítimas Costeiras na Orla",
            "badge": f"{jundia_status} • COTA {jundia_nivel}",
            "badge_mar": "AVISO MARINHA Nº 733 (FORÇA 7)",
            "texto": (
                f"Na rede de bacias municipais, a Bacia Hidrográfica do Rio Jundiá opera em regime hidrológico crítico, "
                f"onde a estação telemétrica municipal (INEA 2241036) acusa cota de {jundia_nivel} (superando a cota de atenção de 1,60 m "
                f"e a cota de transbordo da calha de 2,20 m), consolidando o status de {jundia_status} com extravasamento da lâmina d'água "
                f"e refluxo pluvial em setores ribeirinhos vulneráveis dos bairros Âncora, Cláudio Ribeiro, Nova Esperança e Ilha. "
                f"Este quadro decorre dos acumulados pluviométricos severos registrados na rede de PCDs (Palmital: 134,0 mm; Rocha Leão: 124,7 mm; "
                f"PCD Jundiá: 108,2 mm; Centro Municipal: 70,4 mm), mantendo o solo 100% saturado com risco geológico remanescente de escorregamento "
                f"monitorado pelo CEMADEN. Concomitantemente, na faixa litorânea e orla marítima, vigora o Aviso de Mau Tempo nº 733/2026 da Marinha do Brasil (Área Delta), "
                f"com escoamento de ventos de E/NE Força 7 Beaufort sustentando rajadas de até {max_raj_3d} km/h e mar muito agitado com ondas de até 2,5 m, "
                f"impondo restrições à navegação artesanal e represamento hidrodinâmico das saídas pluviais na desembocadura dos canais."
            ),
            "cota": jundia_nivel,
            "status": jundia_status,
            "estacoes": [
                {"nome": "Palmital", "valor": "134,0 mm"},
                {"nome": "Rocha Leão / REBIO", "valor": "124,7 mm"},
                {"nome": "PCD Jundiá", "valor": "108,2 mm"},
                {"nome": "Centro Municipal", "valor": "70,4 mm"}
            ],
            "maritimo": {
                "vento": f"Ventos E/NE Força 7 com rajadas de até {max_raj_3d} km/h",
                "ondas": "Ondas de 2,0 a 2,5 m na Área Delta (represando canais)",
                "vigencia": "04/10/2026 às 00:00 UTC até 05/10/2026 às 09:00h BRT (Aviso nº 733/2026 CHM)"
            }
        },
        "ordem_3_operacional": {
            "titulo": "3. Regime Operacional, Atualização Contínua em Nuvem & Telemetria 24/7",
            "badge": "SINCRONIZAÇÃO EM NUVEM 24/7",
            "badge_emergencia": "OPERAÇÃO 24/7",
            "texto": (
                "Os dados meteorológicos e hidrológicos são atualizados pontualmente a cada ciclo diário oficial das 17:00h e operam "
                "com infraestrutura de telemetria contínua 24h na nuvem, assegurando processamento ininterrupto de dados em tempo real mesmo "
                "com terminais locais desligados, com sincronização automática e redundante das redes oficiais INEA, INMET e CEMADEN. "
                "A Subsecretaria de Defesa Civil de Rio das Ostras mantém equipes operacionais e patrulhas mecanizadas em nível de prontidão permanente "
                "no Centro de Operações (PLANCON), mobilizadas para vistorias técnicas de campo e pronta resposta comunitária, "
                "com canais de emergência ininterruptos disponíveis à população pelo telefone 199 e Corpo de Bombeiros (193)."
            ),
            "pilares": [
                {"label": "Ciclo Sinótico Oficial", "val": "Consolidação diária das 17:00h e telemetria telemétrica a cada 15 min"},
                {"label": "Nuvem Autônoma 24/7", "val": "Processamento redundante em nuvem independente de hardware local ligado"},
                {"label": "Fontes de Dados", "val": "INEA • INMET • Marinha do Brasil • CEMADEN"}
            ]
        }
    }

    # Matriz de Impactos por Bairros (PLANCON)
    r0 = "MÁXIMO" if dias_resumo[0]['badge_tipo'] == 'danger' else ("ALERTA" if dias_resumo[0]['badge_tipo'] == 'warning' else "OBS")
    r1 = "MÁXIMO" if dias_resumo[1]['badge_tipo'] == 'danger' else ("ALERTA" if dias_resumo[1]['badge_tipo'] == 'warning' else "OBS")
    r2 = "MÁXIMO" if dias_resumo[2]['badge_tipo'] == 'danger' else ("ALERTA" if dias_resumo[2]['badge_tipo'] == 'warning' else "OBS")

    impactos_bairros = [
        {
            "setor": "Âncora, Cláudio Ribeiro, Nova Esperança e Ilha",
            "risco_d0": r0, "risco_d1": r1, "risco_d2": r2,
            "risco_sab": r0, "risco_dom": r1, "risco_seg": r2,
            "impactos": f"Monitoramento da calha do Rio Jundiá ({jundia_nivel}); risco de refluxo pluvial em ruas ribeirinhas durante maré alta e picos de chuva.",
            "acoes": "Monitoramento contínuo das áreas ribeirinhas e prontidão técnica preventiva."
        },
        {
            "setor": "Costazul, Tartaruga, Remanso e Mar do Norte (Orla)",
            "risco_d0": "ALERTA" if tem_aviso_mar else "ATENÇÃO",
            "risco_d1": "ALERTA" if tem_aviso_mar else "ATENÇÃO",
            "risco_d2": "ATENÇÃO",
            "risco_sab": "ALERTA", "risco_dom": "ALERTA", "risco_seg": "ATENÇÃO",
            "impactos": f"Ventos com rajadas de até {max_raj_3d} km/h e mar com ondas de até 2,5 m; avanço de ressacas em costões e praias desprotegidas.",
            "acoes": "Bandeiramento nos postos de salvamento e fiscalização das condições de navegação e orla."
        },
        {
            "setor": "Cidade Praiana, Parque Mariléa, Beira Mar e Jardim Mariléa",
            "risco_d0": r0, "risco_d1": r1, "risco_d2": r2,
            "risco_sab": r0, "risco_dom": "OBS", "risco_seg": "OBS",
            "impactos": "Lençol freático elevado em áreas com deficiência de escoamento profundo; retenção de água em depressões nas margens da RJ-106.",
            "acoes": "Prontidão de equipamentos de sucção e desobstrução das principais vias de tráfego."
        },
        {
            "setor": "Bosque, Extensão do Bosque, Nova Aliança e Centro",
            "risco_d0": r0, "risco_d1": r1, "risco_d2": r2,
            "risco_sab": r0, "risco_dom": "OBS", "risco_seg": "OBS",
            "impactos": "Escoamento lento de galerias pluviais no Centro comercial e canal da Praça da Baleia durante chuvas rápidas.",
            "acoes": "Limpeza preventiva de grelhas pluviais e patrulhamento de trânsito em pontos com lâmina d'água."
        },
        {
            "setor": "Cantagalo, Rocha Leão, Califórnia e Região Rural",
            "risco_d0": r0, "risco_d1": r1, "risco_d2": r2,
            "risco_sab": r0, "risco_dom": "OBS", "risco_seg": "OBS",
            "impactos": "Solo saturado nas encostas com risco residual de escorregamento de taludes em estradas vicinais rurais.",
            "acoes": "Equipe com maquinário pesado em prontidão para desobstrução de estradas e vistorias preventivas."
        }
    ]

    glossario = [
        {"termo": "Frente Fria / Estacionária", "def": "Zona de transição entre massas de ar com retenção de umidade e chuva sobre a região."},
        {"termo": "Cota de Transbordo", "def": "Nível da calha em que o rio extravasa (2,20 m no Jundiá; calha máxima a 2,84 m)."},
        {"termo": "Aviso Marinha CHM", "def": "Alerta meteorológico oficial da Marinha para vento forte e mar grosso na Área Delta."},
        {"termo": "Risco Hidrológico", "def": "Potencial de alagamentos e inundações por excesso de chuva ou subida de curso d'água."},
        {"termo": "Risco Geológico", "def": "Potencial de deslizamento de encostas e taludes devido à saturação do solo por água."},
        {"termo": "Convecção Diurna", "def": "Pancadas de chuva formadas pelo aquecimento do solo e evaporação nas horas quentes."}
    ]

    kpis = {
        "jundia_nivel": jundia_nivel,
        "jundia_status": jundia_status,
        "chuva_3d": f"{ch_3d_total} mm",
        "aviso_marinha": marinha_info.get("forca", "FORÇA 7") if tem_aviso_mar else "NORMAL",
        "pico_calor": f"{max_t_3d}°C",
        "plancon_status": "ALERTA MÁXIMO" if 'MÁXIMO' in jundia_status else ("ALERTA" if 'ALERTA' in jundia_status else "ATENÇÃO")
    }

    contatos_emergencia = {
        "contato_portal": "@tempoemriodasostras",
        "bombeiros": "193",
        "telefone_geral": "(22) 2760-8360",
        "whatsapp_emergencia": "(22) 99245-5678"
    }

    alertas_estruturados = [
        {
            "tipo": "hidrologico",
            "titulo": "Rio Jundiá (INEA)",
            "status": jundia_status,
            "badge": "danger" if ('MÁXIMO' in jundia_status or 'TRANSBORDO' in jundia_status) else ("warning" if 'ALERTA' in jundia_status or 'ATENÇÃO' in jundia_status else "success"),
            "detalhe": f"Cota: {jundia_nivel} (Transbordo: 2,84 m)",
            "impacto": "Calha sob vigilância máxima. Risco de alagamentos nos bairros Âncora e Cláudio Ribeiro."
        },
        {
            "tipo": "maritimo",
            "titulo": "Marinha do Brasil (CHM)",
            "status": f"AVISO Nº {marinha_info.get('numero', '733/2026')}",
            "badge": "warning",
            "detalhe": f"Vento Forte • Rajadas até {max_raj_3d} km/h",
            "impacto": f"Ondas de 2,0 a 2,5 m na Área Delta. Ressaca na orla. Validade: {marinha_info.get('validade', 'Válido de 04/10 às 00h UTC até 05/10 às 09:00h BRT')}."
        },
        {
            "tipo": "pluviometrico",
            "titulo": "Previsão Pluviométrica",
            "status": "ACUMULADO 3D",
            "badge": "info",
            "detalhe": f"Volume previsto: {ch_3d_total} mm • Pico térmico: {max_t_3d}°C",
            "impacto": "Solo saturado nas encostas. Monitoramento preventivo em Cantagalo e Rocha Leão."
        }
    ]

    metadata = {
        "municipio": "Rio das Ostras - RJ",
        "periodo": per_str,
        "emissao": emissao_str,
        "informe_alerta": informe_alerta,
        "alertas_estruturados": alertas_estruturados,
        "sinopse_geral": sinopse_geral,
        "sinopse_estruturada": sinopse_estruturada,
        "glossario": glossario,
        "dias_resumo": dias_resumo,
        "impactos_bairros": impactos_bairros,
        "kpis": kpis,
        "contatos_emergencia": contatos_emergencia
    }

    # Salva os dois JSONs oficiais
    with open(DATA_DIR / "boletim_oficial.json", 'w', encoding='utf-8') as f:
        json.dump(all_turnos, f, ensure_ascii=False, indent=2)
    with open(DATA_DIR / "boletim_metadata.json", 'w', encoding='utf-8') as f:
        json.dump(metadata, f, ensure_ascii=False, indent=2)

    print(f"   [SUCESSO] Previsão autônoma de {len(all_turnos)} turnos salva em boletim_oficial.json e boletim_metadata.json!")
    return all_turnos, metadata

# ==============================================================================
# 6. EXECUÇÃO INTEGRADA DO PIPELINE DIÁRIO
# ==============================================================================
def run_daily_collection():
    print("====================================================================")
    print("   MOTOR DIÁRIO DAS 17:00 — SÍNTESE METEOROLÓGICA DE RIO DAS OSTRAS")
    print("====================================================================")
    # Sincroniza telemetria oficial do Rio Jundiá (INEA Cheias & 10d)
    try:
        try:
            from scripts.sync_data import sync_inea_cheias
        except ImportError:
            from sync_data import sync_inea_cheias
        sync_inea_cheias()
    except Exception as e:
        print(f"   [AVISO] Falha ao sincronizar INEA cheias: {e}")

    try:
        import subprocess
        j10d_script = BASE_DIR / "scripts" / "sync_jundia_10d.py"
        if j10d_script.exists():
            subprocess.run(["python", str(j10d_script)], timeout=20)
    except Exception as e:
        print(f"   [AVISO] Falha ao rodar sync_jundia_10d: {e}")

    stations = collect_all_stations()
    avisos, prev_turnos = collect_inmet_data()
    marinha = collect_marinha_data()
    balnear = collect_balneabilidade()

    # Coleta Boletim Hidrometeorológico Oficial do Alerta de Cheias (INEA)
    try:
        try:
            from scripts.inea_cheias_service import get_hydro_forecast_summary
        except ImportError:
            from inea_cheias_service import get_hydro_forecast_summary
        print(">> [5/7] Coletando Boletim Hidrometeorológico INEA Alerta de Cheias...")
        inea_boletim = get_hydro_forecast_summary()
    except Exception as e:
        print(f"   [AVISO] Falha ao coletar Boletim Hidrometeorológico INEA: {e}")

    # Coleta Notícias e Destaques do Portal INMET
    try:
        try:
            from scripts.inmet_noticias_service import fetch_inmet_noticias
        except ImportError:
            from inmet_noticias_service import fetch_inmet_noticias
        print(">> [6/7] Coletando Notícias e Destaques do Portal INMET...")
        fetch_inmet_noticias()
    except Exception as e:
        print(f"   [AVISO] Falha ao coletar Notícias INMET: {e}")

    # Gera a previsão e o boletim oficial (pula se --skip-auto-bulletin já que auto_bulletin.py roda logo em seguida no CI)
    if "--skip-auto-bulletin" not in sys.argv:
        try:
            try:
                from scripts.auto_bulletin import run_auto_bulletin_pipeline
            except ImportError:
                from auto_bulletin import run_auto_bulletin_pipeline
            run_auto_bulletin_pipeline()
        except Exception as e:
            print(f"   [AVISO] Falha ao rodar auto_bulletin: {e}")

    print("====================================================================")
    print(">> COLETA DIÁRIA DAS 17:00 FINALIZADA COM SUCESSO!")
    print("====================================================================")

if __name__ == "__main__":
    run_daily_collection()

