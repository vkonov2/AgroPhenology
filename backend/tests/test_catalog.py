"""Проверки закрытого снимка, временной схемы и публичных полей."""

import json
import os
from collections import Counter
from pathlib import Path
from uuid import uuid4

import pytest

from app.catalog_import import (
    BASE,
    BASE_VERSION,
    DV,
    TM,
    compile_snapshot,
    decode,
    digest,
    initial,
    read_sources,
    report,
)
from app.catalog_periods import CROPS, WEATHER, normalize


def test_a01_book_and_json():
    data = initial()
    assert data["hashes"] == {
        "message": "ef7f39cbf0e8ec4f52b9b6bf1695de8ab9af96012092eef429bec9c8b89f7876",
        "xlsx": "3f9653099eba487adf471aa7da0b0814c8b4659b14ffb80b86814b3a91ae2f8e",
    }
    s = data["summary"]
    assert (s["crops"], s["with_calculation"], s["calendar_only"]) == (14, 6, 8)
    assert (s["records"], s["analog_mentions"], s["names"]) == (29, 61, 32)
    assert set(s["discrepancies"]) == {
        sheet + "!" + cell for cell in ("B9", "C9", "C10", "C11") for sheet in (DV, TM)
    }
    refs = {row["source_ref"]: row for row in data["sources"]}
    assert len(refs) == len(data["sources"]) == 2 * 14 * 6 + 3 + 2 * 29
    assert "Кабачок и тыква" in refs[TM + "!C11"]["reason"]
    assert all(not refs[DV + f"!F{r}"]["raw"] for r in range(9, 16))
    assert all("Дополняющие" not in ref for ref in refs)
    assert len([r for r in refs if r.endswith("#comment")]) == 3
    e4 = refs[TM + "!E4"]["parsed"]["fragments"][-1]
    assert e4["possible_issues"] == ["potato_blight"]
    brands = {v["mention"] for v in e4["mentions"]}
    assert "Ордан" in brands and "Фитоспорин-М" not in brands
    assert not any("active_ingredient" in value for value in data["candidates"])
    assert report(data, True)["counts"] == {"unchanged": len(refs)}
    assert digest(data) == digest(initial())


def test_originals_if_supplied():
    if not os.getenv("CATALOG_TEST_XLSX"):
        pytest.skip("Оригинальные файлы доступны по CATALOG_TEST_XLSX и CATALOG_TEST_PRODUCTS")
    assert read_sources(
        Path(os.environ["CATALOG_TEST_XLSX"]), Path(os.environ["CATALOG_TEST_PRODUCTS"])
    ) == decode(BASE.read_bytes())


def test_rows_reordered_rejected_keys_and_review():
    source = decode(BASE.read_bytes())
    table = source["tables"][DV]
    for col in "ABCDEF":
        table[col + "2"], table[col + "3"] = table[col + "3"], table[col + "2"]
    revised = compile_snapshot(source, "reordered")
    assert revised["calendars"][0]["crop_id"] == "apple"
    assert revised["calendars"][0]["layers"][0]["source_ref"].endswith("3")
    table["C3"] = "Текст из новой версии"
    changed = compile_snapshot(source, "new")
    assert all(
        "Текст из новой" not in json.dumps(c, ensure_ascii=False) for c in changed["calendars"]
    )
    assert any("разметка" in s["reason"] for s in changed["sources"])
    table["A3"] = table["A2"]
    with pytest.raises(ValueError, match="повторная"):
        compile_snapshot(source, "rejected")
    with pytest.raises(ValueError, match="Повтор"):
        decode(b'{"name":"a","name":"b"}')


def test_a02_a03_periods_and_alternatives():
    assert normalize("  ОЗИмЫЙ — чеснок  ") == "озимый чеснок"
    assert normalize("севок") == normalize("СЕВОК")
    data = initial()
    profiles = {i["crop_id"]: i["layers"] for i in data["calendars"]}
    assert set(profiles) == set(CROPS)
    for layers in profiles.values():
        assert {layer["kind"] for layer in layers} == {
            "planting",
            "development",
            "harvest",
            "care",
            "observation",
        }
        assert all(
            layer["start"] <= layer["end"] and layer["content_version"] == BASE_VERSION
            for layer in layers
        )

    def periods(crop, kind):
        return [(l["start"], l["end"]) for l in profiles[crop] if l["kind"] == kind]

    assert periods("pepper", "planting")[0] == ("2027-02-20", "2027-03-10")
    assert periods("winter_garlic", "planting") == [
        ("2026-09-25", "2026-10-15"),
        ("2027-09-25", "2027-10-15"),
    ]
    assert ("2027-06-21", "2027-07-20") in periods("zucchini", "development")
    assert ("2027-04-21", "2027-05-10") in periods("pear", "development")
    assert ("2027-08-21", "2027-09-20") in periods("pumpkin", "harvest")
    assert ("2027-05-20", "2027-05-20") in periods("tomato", "planting")
    assert len(periods("apple", "planting")) == len(periods("apple", "harvest")) == 2
    assert len(periods("potato", "harvest")) == 2
    assert len(periods("cucumber", "planting")) == 3
    assert any(
        v["issue_id"] == "anthracnose" and v["crop_id"] == "pumpkin" for v in data["crop_issues"]
    )
    assert not any(l.get("issue_id") == "anthracnose" for l in profiles["pumpkin"])


@pytest.fixture
def database():
    import sqlalchemy as sa
    from alembic.config import Config

    from alembic import command

    if not os.environ.get("TEST_DATABASE_URL"):
        pytest.skip("Требуется PostgreSQL с TEST_DATABASE_URL")
    url = sa.make_url(os.environ["TEST_DATABASE_URL"])
    assert url.get_backend_name() == "postgresql" and url.database.endswith("_test")
    schema = "catalog_" + uuid4().hex
    target = url.update_query_dict({"options": f"-csearch_path={schema}"})
    original = os.environ.get("DATABASE_URL")
    os.environ["DATABASE_URL"] = target.render_as_string(hide_password=False)
    from app import catalog, db, seed

    saved = db.engine
    db.engine = sa.create_engine(target)
    try:
        with db.engine.begin() as conn:
            conn.execute(sa.schema.CreateSchema(schema))
        command.upgrade(Config(str(Path(__file__).resolve().parents[1] / "alembic.ini")), "head")
        with db.engine.begin() as conn:
            seed.seed(conn)
            catalog.seed_catalog(conn)
            yield conn
    finally:
        with db.engine.begin() as conn:
            conn.execute(sa.schema.DropSchema(schema, cascade=True))
        db.engine.dispose()
        db.engine = saved
        if original is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = original


def test_a01_a04_transactions_and_calendar(database):
    import sqlalchemy as sa

    from app import catalog, catalog_db, db

    conn = database
    assert not catalog.install(conn, initial())
    assert len(catalog.crop_meta(conn)) == 14
    assert conn.scalar(sa.select(sa.func.count()).select_from(db.crops)) == 14
    assert conn.scalar(sa.select(sa.func.count()).select_from(catalog_db.candidates)) == 32
    assert conn.scalar(sa.select(sa.func.count()).select_from(db.forecast_support)) == 6
    issue_count = Counter()
    for key in CROPS:
        cal = catalog.calendar(conn, key)
        assert not any(v["can_open_advice"] for v in cal["availability"])
        for issue in cal["issues"]:
            item = catalog.issue(conn, key, issue["issue_id"])
            assert item["type"] == issue["type"]
            assert "advice" not in item
            issue_count[issue["issue_id"]] += 1
            if issue["issue_id"] in WEATHER.values():
                assert WEATHER[key] == issue["issue_id"]
        public = json.dumps(cal, ensure_ascii=False)
        assert all(
            marker not in public
            for marker in ("Ордан", "Престиж", "Фитоспорин", "СОВМЕСТИМЫ", "pending")
        )
    assert sum(issue_count.values()) == 47 and issue_count["spider_mite"] == 2
    assert catalog.issue(conn, "potato", "apple_scab") is None
    broken = initial()
    broken["calendars"][0]["title"] = "Другая редакция"
    with pytest.raises(ValueError, match="верси"):
        catalog.install(conn, broken)
    assert catalog.active_version(conn) == BASE_VERSION
    assert catalog.install(conn, compile_snapshot(decode(BASE.read_bytes()), "next"))
    catalog.seed_catalog(conn)
    assert catalog.active_version(conn) == "next"
