"""Оракул приёмки для искусственных сигналов. Не модель заболевания."""
from pathlib import Path
from datetime import date, timedelta
import json

ROOT = Path(__file__).resolve().parents[1]
def read(path):
    return json.loads((ROOT / path).read_text(encoding="utf-8"))

def expected(crop_id, cell_id):
    data = read("fixtures/signals.json")
    row = next(r for r in data["rows"] if (r["crop_id"], r["cell_id"]) == (crop_id, cell_id))
    start = date.fromisoformat(data["coverage_start"])
    end = date.fromisoformat(data["coverage_end"])
    anchor = date.fromisoformat(row["first_monday"])
    assert start.weekday() == anchor.weekday() == 0 and end.weekday() == 6
    result = []
    while start <= end:
        i = (start-anchor).days // 7
        mask = row["masks"][i] if 0 <= i < len(row["masks"]) else data["default_mask"]
        assert len(mask) == 5 and set(mask) <= set("01?")
        hit = [y for y, m in zip(data["years"], mask) if m == "1"]
        missing = [y for y, m in zip(data["years"], mask) if m == "?"]
        n, k = 5-len(missing), len(hit)
        level = ("insufficient" if n < 3 else "none" if not k else
                 "rare" if 5*k < 2*n else "recurring" if 5*k < 4*n else "frequent")
        result.append(dict(start=str(start), end=str(start+timedelta(days=6)),
                           hits=k, valid=n, level=level, hit_years=hit, missing_years=missing))
        start += timedelta(days=7)
    return result

if __name__ == "__main__":
    crops = read("fixtures/crops.json")
    cells = read("fixtures/locations.json")
    calendars = read("fixtures/calendars.json")
    assert len({c["crop_id"] for c in crops}) == len(calendars) == 6
    assert len({c["cell_id"] for c in cells}) == 3
    assert len(read("fixtures/signals.json")["rows"]) == 18
    for crop in crops:
        for cell in cells:
            series = expected(crop["crop_id"],cell["cell_id"])
            assert len(series)==30 and series[-1]["end"]=="2027-10-31"
    ref = expected("potato","mo_01")
    assert ref == read("examples/forecast.response.json")["weeks"]
    assert [(w["hits"],w["valid"],w["level"]) for w in ref[13:18]] == [
        (2,5,"recurring"),(4,5,"frequent"),(3,3,"frequent"),(1,2,"insufficient"),(1,5,"rare")]
    print("OK • 18 комбинаций, 540 недель, контрольные границы и полный эталонный ответ")
