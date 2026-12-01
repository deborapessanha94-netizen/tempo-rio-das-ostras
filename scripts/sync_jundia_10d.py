import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE_DIR))
DATA_DIR = BASE_DIR / "data"

try:
    from scripts.jundia_telemetry import fetch_jundia_realtime
except ImportError:
    from jundia_telemetry import fetch_jundia_realtime

res = fetch_jundia_realtime(DATA_DIR, save_10d=True)
if res:
    print(
        f"Synced Jundia ({res.get('fonte')}): {res.get('ultima_leitura')} | "
        f"Nivel={res.get('nivel_dot')}m | 24h={res.get('chuva_24h')}mm | 96h={res.get('chuva_96h')}mm"
    )
else:
    print("Error: Could not sync Jundia 10d telemetry from INEA/Alerta de Cheias")
