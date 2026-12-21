import os
from datetime import timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / "docs" / "dacha-mvp"
STATIC = ROOT / "frontend" / "dist"
# Запуск напрямую должен совпадать с Compose. Условные сигналы разрешены
# только по явной настройке и никогда на входе для внешней аудитории.
MODE = os.getenv("RISK_MODE", "historical")
if MODE == "demo" and os.getenv("DACHA_TRAFFIC_TYPE", "").strip().lower() == "external":
    raise ValueError("Для внешнего трафика требуется RISK_MODE=historical")
TTL = timedelta(minutes=int(os.getenv("SESSION_TTL_MINUTES", "30")))
if MODE not in ("demo", "historical") or TTL <= timedelta(0):
    raise ValueError("Проверьте RISK_MODE и SESSION_TTL_MINUTES")

counter = os.getenv("METRIKA_ID", "").strip()
metrika = (
    os.getenv("METRIKA_ENABLED", "false").lower() == "true"
    and counter.isascii()
    and counter.isdecimal()
    and 0 < len(counter) <= 15
    and int(counter) > 0
)
PUBLIC_CONFIG = {
    "mode": MODE,
    "metrika_enabled": metrika,
    "metrika_id": counter if metrika else "",
    "webvisor_enabled": metrika and os.getenv("WEBVISOR_ENABLED", "false").lower() == "true",
}
