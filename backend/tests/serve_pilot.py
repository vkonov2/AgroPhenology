"""Изолированный стенд Playwright. Только для пустой тестовой БД, без сети к погоде."""

import os
from datetime import date, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

import sqlalchemy as sa


def install_weather(directory: Path):
    # Контрольный ряд заменяет только транспорт и декодирование метеофайла.
    # Модели, окна, маски допустимых дат и агрегация недель — штатные.
    from app.providers import weather

    os.environ.update(WEATHER_ARCHIVE=str(directory), WEATHER_FETCH="true")

    def sample(kind, point, raw):
        rows = {}
        for year in range(2022, 2027):
            for n in range(303):
                day = date(year, 1, 1) + timedelta(days=n)
                wet = (n // 19 + year + round(point[1])) % 5 < (3 if point[1] < 45 else 1)
                if kind == "apple":
                    row = dict(
                        T2M=19,
                        T2M_MIN=14,
                        T2M_MAX=22,
                        RH2M=85 if wet else 40,
                        PRECTOTCORR=2 if wet else 0,
                    )
                elif kind == "potato":
                    row = dict(
                        temperature_mean_c=19,
                        minimum_temperature_c=14,
                        relative_humidity_mean_pct=90 if wet else 40,
                        precipitation_sum_mm=3 if wet else 0,
                        high_humidity_hours=16 if wet else 0,
                    )
                else:
                    row = ((20, 98 if wet else 40, 0),) * 16 + ((20, 60, 0),) * 8
                rows[day] = row
        return rows

    weather.download = lambda url: ("TEST-ONLY:" + url).encode()
    weather.parse = sample


if __name__ == "__main__":
    import argparse

    import uvicorn

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    args = parser.parse_args()
    if (
        not (sa.make_url(os.environ["DATABASE_URL"]).database or "").endswith("_test")
        or args.port == 8080
    ):
        parser.error("Нужны отдельная БД *_test и изолированный порт")
    # Не допускаем обращения к реальному архиву при запуске без переменной режима.
    os.environ.setdefault("RISK_MODE", "demo")
    os.environ.update(DACHA_TRAFFIC_TYPE="test", METRIKA_ENABLED="false", WEBVISOR_ENABLED="false")
    with TemporaryDirectory(prefix="dacha-test-") as directory:
        if os.environ.get("RISK_MODE") == "historical":
            install_weather(Path(directory))
        print("ИЗОЛИРОВАННЫЙ ТЕСТ. Погода искусственная. Для проверки интерфейса.")
        uvicorn.run("app.main:app", host="127.0.0.1", port=args.port, access_log=False)
