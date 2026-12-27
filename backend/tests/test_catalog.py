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


def test_dry_run_protects_sources(tmp_path, monkeypatch, capsys):
    from app.catalog_import import main

    path = tmp_path / "message.txt"
    path.write_text("test", encoding="utf-8")
    monkeypatch.setattr(
        "sys.argv",
        [
            "catalog_import",
            "--dry-run",
            "--xlsx",
            str(tmp_path / "data.xlsx"),
            "--products",
            str(path),
            "--report",
            str(path),
        ],
    )
    with pytest.raises(SystemExit) as exc:
        main()
    assert exc.value.code == 2 and path.read_text(encoding="utf-8") == "test"
    monkeypatch.setattr("sys.argv", ["catalog_import", "--dry-run"])
    main()
    output = json.loads(capsys.readouterr().out)
    assert output["dry_run"] and output["counts"] == {"imported": 82, "needs_review": 147}
    assert not any(i["reason"] == "Загружено" for i in output["items"])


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
def database(monkeypatch):
    import sqlalchemy as sa
    from alembic.config import Config

    from alembic import command

    if not os.environ.get("TEST_DATABASE_URL"):
        pytest.skip("Требуется PostgreSQL с TEST_DATABASE_URL")
    monkeypatch.setenv("DACHA_TRAFFIC_TYPE", "test")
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
            # Эти сценарии отдельно проверяют исходный выпуск с ТМ и проверками по его ключам.
            catalog.install(conn, initial())
            catalog.seed_catalog(conn)
        with db.engine.begin() as conn:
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
        dated = {l["issue_id"] for l in cal["layers"] if "issue_id" in l}
        assert not any(v["has_description"] for v in cal["availability"])
        assert {v["issue_id"] for v in cal["availability"] if v["can_open_issue"]} == dated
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


def test_public_labels_preserve_source_precision_and_version(database):
    from app import catalog, public

    for crop, issue, label in (
        ("potato", "potato_blight", "перепады температуры"),
        ("pepper", "pepper_blight", "перепады температуры"),
        ("tomato", "blossom_end_rot", "жара и нехватка кальция"),
        ("pepper", "blossom_end_rot", "жара и дефицит кальция"),
        ("onion", "onion_fly", "цветение одуванчика или вишни"),
    ):
        calendar = catalog.calendar(database, crop)
        layer = next(l for l in calendar["layers"] if l.get("issue_id") == issue)
        description = next(i for i in calendar["issues"] if i["issue_id"] == issue)
        detail = public.IssueDetails.model_validate(catalog.issue(database, crop, issue))
        assert label in layer["condition"] and label in description["condition"]
        assert label in detail.summary and label in detail.condition
    for crop in ("zucchini", "cucumber"):
        summary = catalog.issue(database, crop, "spider_mite")["summary"]
        assert "конец июня – июль" in summary and "21 июня" not in summary
    assert digest(initial()) == "3c5fe37b69957c3e2f94deaaebc109de7ac8ab06772825fd27e5d7db2bcdb480"


def test_care_markers_match_the_dates_in_the_public_conditions(database):
    from app import catalog

    def period(crop, condition):
        layers = catalog.calendar(database, crop)["layers"]
        row, = [l for l in layers if l["kind"] == "care" and l["condition"] == condition]
        return row["start"], row["end"], row["precision"]

    for crop in ("onion", "winter_garlic"):
        assert period(crop, "С середины июня, при формировании головки") == (
            "2027-06-11", "2027-06-30", "середина месяца — конец месяца"
        )
    for crop in ("gooseberry", "currant"):
        assert period(crop, "В конце июля, после сбора ягод") == (
            "2027-07-21", "2027-07-31", "конец месяца"
        )
        assert period(crop, "В октябре, мульчирование и полив") == (
            "2027-10-01", "2027-10-31", "месяц"
        )
    for crop in ("plum", "pear"):
        assert period(crop, "В октябре, полив, мульчирование и побелка") == (
            "2027-10-01", "2027-10-31", "месяц"
        )
    # Без фактической даты высадки нет оснований назначать конкретный день.
    assert period("tomato", "Через 10 дней после высадки") == (
        "2027-06-01", "2027-06-30", "месяц"
    )


def test_care_window_requires_the_reviewed_version_source_and_period():
    from app import catalog

    onion = next(c for c in initial()["calendars"] if c["crop_id"] == "onion")
    row = next(l for l in onion["layers"] if l.get("condition") == "Формирование головки")
    assert catalog._readable(row, "onion")["start"] == "2027-06-11"
    assert row["start"] == "2027-06-01"
    for change in (
        {"content_version": "new"},
        {"source_ref": TM + "!C7"},
        {"start": "2027-06-15"},
        {"precision": "дни"},
    ):
        changed = {**row, **change}
        assert catalog._readable(changed, "onion") == changed


def example(data_version="qa", crop="potato", revision=1, **overrides):
    """Только *_test. Все значения, включая состав, вымышлены."""
    from datetime import timedelta

    from app.materials import Batch, today

    target = {"crop_id": crop, "issue_id": WEATHER[crop]}
    source = {
        "url": "https://registry.invalid/test",
        "version": "test_only",
        "section": "test_only",
    }

    def ref(key):
        return {"item_id": "test_only_" + key, "revision": revision}

    bodies = {
        "ingredient": {"title": "[ТЕСТ] Демонстрационное вещество", "aliases": []},
        "product": {
            "title": "[ТЕСТ] Образец",
            "category": "chemical",
            "form": "[ТЕСТ] Форма",
            "composition": [
                {"substance": ref("ingredient"), "quantity": 1.0, "unit": "тестовая единица"}
            ],
            "registrant": "[ТЕСТ]",
            "registration": "[ТЕСТ]",
            "registered": True,
            "valid_from": "2020-01-01",
            "valid_until": "2099-01-01",
            "registry": source,
            "instruction": {**source, "url": "https://instruction.invalid/example"},
            "source_ref": "test_only",
        },
        "use": dict(
            **target,
            product=ref("product"),
            lph=True,
            ground="open",
            purpose_id=crop,
            requires_variety=False,
            requires_actual_phase=False,
            **dict.fromkeys(
                [
                    "purpose",
                    "stages",
                    "method",
                    "rate",
                    "unit",
                    "frequency",
                    "intervals",
                    "waiting",
                    "reentry",
                    "people",
                    "pollinators",
                    "environment",
                ],
                "[ТЕСТ]",
            ),
        ),
        "advice": dict(
            **target,
            context="historical",
            compatible_data_versions=[data_version],
            checks=["[ТЕСТ] Осмотр"],
            actions=["[ТЕСТ] Запишите дату"],
            uses=[ref("use")],
        ),
        "reference": dict(
            **target,
            context="reference",
            compatible_data_versions=[],
            checks=["[ТЕСТ] Справка"],
            actions=["[ТЕСТ] Отметьте наблюдение"],
            uses=[],
        ),
        "issue": dict(**target, summary="[ТЕСТ] Описание", symptoms=["[ТЕСТ] Признак"]),
    }
    decisions = []
    for name, value in bodies.items():
        value.update(overrides.get(name, {}))
        key = dict(
            **ref(name),
            kind="advice" if name == "reference" else name,
            reviewer="test_only",
            reason="[ТЕСТ]",
        )
        decisions.extend(
            [
                dict(**key, status="draft", body=value),
                dict(**key, status="needs_review"),
                dict(
                    **key,
                    status="reviewed",
                    checked_at=today() - timedelta(days=1),
                    next_check="2099-01-01",
                    sources=[source],
                ),
            ]
        )
    return Batch(version=BASE_VERSION, decisions=decisions)


def fixtures(data_version, crop="potato", *, revision=1, withdraw=None):
    """Фикстура для изолированных проверок UI. Не включается в Docker-образ."""
    from app import db, materials

    if not db.engine.url.database.endswith("_test"):
        raise ValueError("Только изолированный стенд *_test")
    batch = example(data_version, crop, revision)
    if withdraw:
        selections = [
            materials.Decision(
                item_id=item.item_id,
                kind=item.kind,
                revision=revision,
                reviewer="test_only",
                reason="[ТЕСТ] Отзыв",
                status="withdrawn",
            )
            for item in batch.decisions
            if item.status == "reviewed"
            and (withdraw == "all" or item.item_id == "test_only_" + withdraw)
        ]
        batch = materials.Batch(version=BASE_VERSION, decisions=selections)
    with db.engine.begin() as conn:
        return materials.apply_decisions(conn, batch)


def snapshot():
    return {
        "crop_id": "potato",
        "disease_id": "potato_blight",
        "mode": "historical",
        "data_version": "qa",
        "weeks": [
            {"start": "2027-07-12", "end": "2027-07-18", "valid": 5, "hits": 1, "level": "rare"}
        ],
    }


def test_a06_a07_approval_and_revocation(database):
    from app import catalog, materials, public

    conn = database
    result = snapshot()
    week = result["weeks"][0]["start"]
    demo = example()
    assert catalog.availability(conn, result)[0]["reason"] == "not_reviewed"
    queue = materials.review_queue(conn)
    assert len(queue["pairs"]) == 47
    assert len(queue["index"]["analog_mentions"]["клубнещит"]) == 2
    assert sum(map(len, queue["index"]["analog_mentions"].values())) == 61
    assert all(
        r["period"] and not r["period"].startswith(("🟢", "🔴"))
        for r in queue["index"]["protection"]
    )
    july = [
        r
        for r in queue["index"]["protection"]
        if r["crop_id"] == "potato" and r["period"] == "Июль — август"
    ]
    assert {q["mention"] for r in july for q in r["ingredients"]} >= {
        "Мандипропамид",
        "Фамоксадон",
        "цимоксанил",
    }
    assert "Фитоспорин" in next(r["unresolved"] for r in july if r["representation"] == "trade")
    assert all(ref in queue["sources"] for pair in queue["pairs"] for ref in pair["source_refs"])
    assert materials.apply_decisions(conn, demo) == 18
    assert materials.apply_decisions(conn, demo) == 0
    assert catalog.availability(conn, result)[0]["can_open_advice"]
    public.ReviewedAdvice.model_validate(catalog.advice(conn, result, week))
    option = catalog.advice(conn, result, week)["products"][0]
    assert (
        option["title"].startswith("[ТЕСТ]") and "instruction.invalid" in option["instruction_url"]
    )
    assert "advice" not in catalog.issue(conn, "potato", "potato_blight")
    reference = catalog.issue(conn, "potato", "potato_blight", True)
    public.IssueDetails.model_validate(reference)
    assert reference["summary"] == "[ТЕСТ] Описание" and reference["advice"]["products"] == []
    assert reference["advice"]["actions"]
    for change, reason in [
        ({"data_version": "unknown"}, "version_mismatch"),
        ({"mode": "demo"}, "unavailable"),
    ]:
        advice = catalog.advice(conn, {**result, **change}, week)
        assert not advice["products"] and advice["reason"] == reason
    assert catalog.advice(conn, result, "2027-01-01")["status"] == "unavailable"
    for level, hits, valid, reason in (
        ("none", 0, 5, "no_signal"),
        ("insufficient", 1, 2, "insufficient_data"),
    ):
        modified = snapshot()
        modified["weeks"][0].update(level=level, valid=valid, hits=hits)
        assert catalog.advice(conn, modified, week)["reason"] == reason
    for target in ("product", "advice"):
        decision = materials.Decision(
            kind=target,
            item_id="test_only_" + target,
            revision=1,
            status="withdrawn",
            reviewer="test_only",
            reason="[ТЕСТ] Отзыв",
        )
        materials.apply_decisions(conn, materials.Batch(version=BASE_VERSION, decisions=[decision]))
        data = catalog.advice(conn, result, week)
        assert not data["products"] and not data["active_substances"]
        assert bool(data["actions"]) == (target == "product")
        assert "Образец" not in json.dumps(data, ensure_ascii=False)
        if target == "product":
            assert data["note"] and data["reason"] == "available"
        else:
            assert not catalog.availability(conn, result)[0]["can_open_advice"]
    assert materials.apply_decisions(conn, demo) == 0
    assert not catalog.availability(conn, result)[0]["can_open_advice"]


def test_reviewed_description_is_distinct_from_period_and_advice(database):
    from app import catalog, materials

    def flags(crop="potato", issue="potato_blight"):
        calendar = catalog.calendar(database, crop)
        row = next(item for item in calendar["availability"] if item["issue_id"] == issue)
        if crop == "potato":
            weekly = catalog.availability(database, snapshot())[0]
            assert row["has_description"] == weekly["has_description"]
            assert row["can_open_issue"] == weekly["can_open_issue"]
        return row["can_open_issue"], row["has_description"], row["can_open_advice"]

    assert flags() == (True, False, False)
    materials.apply_decisions(database, example())
    assert flags() == (True, True, True)
    withdrawal = materials.Decision(
        kind="issue",
        item_id="test_only_issue",
        revision=1,
        status="withdrawn",
        reviewer="test_only",
        reason="Отзыв описания",
    )
    materials.apply_decisions(
        database, materials.Batch(version=BASE_VERSION, decisions=[withdrawal])
    )
    assert flags() == (True, False, True)

    # У антракноза тыквы в исходнике нет срока. Одобрение одного совета
    # не должно создавать пустую кнопку для описания проблемы.
    pair = {"crop_id": "pumpkin", "issue_id": "anthracnose"}
    related = example(reference=pair, issue=pair, revision=2)
    for kind, expected in (("advice", (False, False, True)), ("issue", (True, True, True))):
        edits = [r for r in related.decisions if r.kind == kind and r.item_id != "test_only_advice"]
        materials.apply_decisions(
            database, materials.Batch(version=BASE_VERSION, decisions=edits)
        )
        assert flags("pumpkin", "anthracnose") == expected


def test_a06_independent_product_checks(database):
    from app import catalog, materials

    cases = [
        {"use": {"crop_id": "apple", "issue_id": "apple_scab"}},
        {"use": {"issue_id": "colorado_beetle"}},
        {"use": {"purpose_id": "winter_garlic"}},
        {"use": {"lph": False}},
        {"use": {"ground": "protected"}},
        {"use": {"requires_variety": True}},
        {"use": {"requires_actual_phase": True}},
        {"product": {"registered": False}},
        {"product": {"valid_until": "2026-01-01"}},
        {"product": {"valid_until": "2027-07-15"}},
    ]
    for values in cases:
        save = database.begin_nested()
        materials.apply_decisions(database, example(**values))
        item = catalog.advice(database, snapshot(), "2027-07-12")
        assert item["products"] == [] and item["actions"]
        assert "Образец" not in json.dumps(item, ensure_ascii=False)
        save.rollback()

    batch = example()
    batch.decisions = [r for r in batch.decisions if r.kind != "product" or r.status == "draft"]
    materials.apply_decisions(database, batch)
    item = catalog.advice(database, snapshot(), "2027-07-12")
    assert item["products"] == [] and item["actions"]
    assert "Образец" not in json.dumps(item, ensure_ascii=False)
    with pytest.raises(ValueError, match="Изменения требуют"):
        materials.apply_decisions(database, example(product={"form": "Изменено"}))


def test_ambiguous_regulations_do_not_replace_one_another(database):
    """Два различных разрешённых применения не дают выбрать одно по порядку строк."""
    from app import catalog, materials

    batch = example().model_dump(mode="json")
    extra_use = []
    for row in batch["decisions"]:
        if row["kind"] == "use":
            other = {**row, "item_id": "test_only_alternative"}
            if row["body"]:
                other["body"] = {**row["body"], "waiting": "[ТЕСТ] Второй срок"}
            extra_use.append(other)
        if row["item_id"] == "test_only_advice" and row["body"]:
            row["body"]["uses"].append({"item_id": "test_only_alternative", "revision": 1})
    first_advice = next(i for i, row in enumerate(batch["decisions"]) if row["kind"] == "advice")
    batch["decisions"][first_advice:first_advice] = extra_use
    for reverse in (False, True):
        save = database.begin_nested()
        decisions = materials.Batch.model_validate(batch)
        if reverse:
            for decision in decisions.decisions:
                if isinstance(decision.body, materials.Advice):
                    decision.body.uses.reverse()
        materials.apply_decisions(database, decisions)
        advice = catalog.advice(database, snapshot(), "2027-07-12")
        assert advice["actions"] and advice["reason"] == "available"
        assert advice["products"] == [] and advice["active_substances"] == []
        assert "Второй срок" not in json.dumps(advice, ensure_ascii=False)
        save.rollback()


def test_duplicate_link_and_precise_component_on_reviewed_product(database):
    from app import catalog, materials

    batch = example()
    for row in batch.decisions:
        if isinstance(row.body, materials.Product):
            row.body.composition[0].quantity = 0.12345678
        if isinstance(row.body, materials.Advice) and row.body.uses:
            row.body.uses.append(row.body.uses[0])
    materials.apply_decisions(database, batch)
    advice = catalog.advice(database, snapshot(), "2027-07-12")
    assert len(advice["products"]) == len(advice["active_substances"]) == 1
    assert "0.12345678 " in advice["products"][0]["composition"]


def test_review_integrity(database):
    from app import materials

    with pytest.raises(ValueError):
        example(reference={"uses": [{"item_id": "t", "revision": 1}]})
    with pytest.raises(ValueError):
        example(use={"lph": None})
    with pytest.raises(ValueError):
        example(advice={"issue_id": "apple_scab"})
    with pytest.raises(ValueError):
        example(
            product={"instruction": {"url": "javascript:test", "version": "abc", "section": "1"}}
        )
    batch = example()
    batch.decisions = batch.decisions[:1] + batch.decisions[2:3]
    with pytest.raises(ValueError, match="переход"):
        materials.apply_decisions(database, batch)


def test_review_demo_labels_and_real_words_are_distinct():
    from app.materials import only_for_test

    for label in (
        "ТЕСТОВЫЕ ДАННЫЕ",
        "Тестовые\nматериалы",
        "В демо-режиме",
        "Демо‑режим",
        "В деморежиме",
        "Демоверсия",
        "Учебный пример",
        "Демонстрационные сведения",
        "Условные данные",
        "Данные для примера",
        "[Тест]",
        "[demo]",
        "fixture-v1",
        "mock",
        "Example",
        "test_only_advice",
        "Test data",
        "sample_data",
        "Placeholder",
        "https://sub.example.com/instruction",
        "https://registry.invalid/test",
        "https://registry.test/sheet",
        "https://localhost:9000/",
    ):
        assert only_for_test({"checks": ["Осмотр", label]}), label
    for label in (
        "Растение демонстрирует признаки увядания.",
        "Тестовый контроль почвы",
        "Найдите примеры на сайте.",
        "https://example.ru/",
        "https://myexample.com/",
        "https://archive.ru/test-results",
    ):
        assert not only_for_test(label), label


def test_external_never_publishes_test_copy_and_allows_withdrawal(database, monkeypatch):
    from app import catalog, materials

    batch = example()
    monkeypatch.setenv("DACHA_TRAFFIC_TYPE", "test")
    materials.apply_decisions(database, batch)
    assert catalog.availability(database, snapshot())[0]["can_open_advice"]
    monkeypatch.setenv("DACHA_TRAFFIC_TYPE", "external")
    assert not catalog.availability(database, snapshot())[0]["can_open_advice"]
    assert not catalog.advice(database, snapshot(), "2027-07-12")["actions"]
    detail = catalog.issue(database, "potato", "potato_blight", include_advice=True)
    assert "[ТЕСТ]" not in json.dumps(detail, ensure_ascii=False)
    assert not detail["advice"]["actions"]
    with pytest.raises(ValueError, match="Тестовые материалы"):
        materials.apply_decisions(database, example(revision=2))
    withdrawal = materials.Decision(
        kind="advice",
        item_id="test_only_advice",
        revision=1,
        status="withdrawn",
        reviewer="test_only",
        reason="Отзыв тестовых данных",
    )
    assert materials.apply_decisions(
        database, materials.Batch(version=BASE_VERSION, decisions=[withdrawal])
    ) == 1
    monkeypatch.setenv("DACHA_TRAFFIC_TYPE", "test")
    assert not catalog.availability(database, snapshot())[0]["can_open_advice"]


def test_external_distinguishes_editorial_content_from_synthetic_draft(database, monkeypatch):
    from app import catalog, materials

    def description(text, revision):
        body = example().model_dump(mode="json")
        body["decisions"] = [row for row in body["decisions"] if row["kind"] == "issue"]
        for row in body["decisions"]:
            row.update(item_id="description", revision=revision, reviewer="qa", reason="Сверка")
            if row["body"]:
                row["body"].update(summary=text, symptoms=["Осмотрите листья"])
            if row["sources"]:
                row["sources"] = [{"url": "https://example.ru/", "version": "1", "section": "2"}]
        return materials.Batch.model_validate(body)

    monkeypatch.setenv("DACHA_TRAFFIC_TYPE", "external")
    accepted = description("Тестовый контроль почвы", 1)
    materials.apply_decisions(database, accepted)
    assert catalog.issue(database, "potato", "potato_blight")["summary"] == "Тестовый контроль почвы"
    marked = description("Демонстрационный режим", 2)
    with pytest.raises(ValueError, match="Тестовые материалы"):
        materials.apply_decisions(database, marked)
    monkeypatch.setenv("DACHA_TRAFFIC_TYPE", "test")
    decisions = marked.decisions
    materials.apply_decisions(
        database, materials.Batch(version=BASE_VERSION, decisions=decisions[:-1])
    )
    monkeypatch.setenv("DACHA_TRAFFIC_TYPE", "external")
    with pytest.raises(ValueError, match="Тестовые материалы"):
        materials.apply_decisions(
            database, materials.Batch(version=BASE_VERSION, decisions=decisions[-1:])
        )
    assert catalog.issue(database, "potato", "potato_blight")["summary"] == "Тестовый контроль почвы"


def test_a06_a07_restored_snapshot(database):
    """Тот же снимок после отзыва, в том числе повторно в новой транзакции."""
    from datetime import UTC, datetime, timedelta

    import sqlalchemy as sa

    from app import db, public, service

    data_version = "era5-msk-v1:80cbe6fd9f581bf57c24bcf2ec4c7ce568d162146d02db4de2bccb6a8351dcc3"
    week = "2027-07-12"
    user, other, fid = uuid4(), uuid4(), uuid4()
    for visitor in (user, other):
        database.execute(
            db.visits.insert().values(
                id=visitor,
                token_hash=visitor.hex,
                mode="historical",
                expires_at=datetime.now(UTC) + timedelta(minutes=30),
            )
        )
    result = snapshot()
    result.update(data_version=data_version, forecast_id=str(fid))
    result["weeks"][0].update(level="recurring", hits=3)
    database.execute(
        db.forecasts.insert().values(
            visit_id=user,
            id=fid,
            request_id=uuid4(),
            crop_id=result["crop_id"],
            disease_id=result["disease_id"],
            cell_id="mo_01",
            year=2027,
            mode="historical",
            model_version="test_only",
            data_version=data_version,
            result=result,
        )
    )
    assert fixtures(data_version) == 18
    assert service.lookup(database, user, fid)["availability"][0]["can_open_advice"]
    material = public.PublicAdvice.model_validate(
        service.recommendations(database, user, fid, week)
    )
    assert material.products and material.events
    with pytest.raises(service.ApiError) as err:
        service.recommendations(database, other, fid, week)
    assert err.value.status == 404
    assert fixtures(data_version, withdraw="product") == 1
    assert not service.recommendations(database, user, fid, week)["products"]
    assert fixtures(data_version, withdraw="all") == 5
    assert not service.lookup(database, user, fid)["availability"][0]["can_open_advice"]
    assert not service.recommendations(database, user, fid, week)["events"]
    assert database.scalar(sa.select(db.forecasts.c.result)) == result
    assert fixtures(data_version, revision=2) == 18
    assert service.recommendations(database, user, fid, week)["products"]


def test_dv_release_uses_only_priority_source_and_never_promotes_products():
    from app.public import CalendarLayer
    from app.season_2027 import VERSION, read_snapshot, release

    data = release()
    _, patch = read_snapshot()
    assert len(patch["replacements"]) == 28
    assert {i for ids in patch["decisions"].values() for i in ids} == set(range(1, 63))
    assert {c["crop_id"] for c in data["calendars"]} == set(CROPS)
    assert not data["candidates"]
    assert len(data["crop_issues"]) == 39
    refs = {s["source_ref"] for s in data["sources"]}
    assert len(refs) == 84 and all(ref.startswith(DV + "!") for ref in refs)
    assert all(r["source_ref"] in refs for r in data["crop_issues"])
    assert digest(data) == digest(release())
    care = []
    for c in data["calendars"]:
        assert any(l["kind"] == "care" and "nutrients" in l for l in c["layers"])
        if c["crop_id"] in WEATHER:
            assert any(l.get("issue_id") == WEATHER[c["crop_id"]] for l in c["layers"])
        for layer in c["layers"]:
            CalendarLayer.model_validate(layer)
            assert layer["source_ref"] in refs and layer["content_version"] == VERSION
            assert layer["start"] <= layer["end"]
            if layer["kind"] == "care":
                care.append(layer)
                assert layer["guidance"]
                if layer["phase_id"] == "skip":
                    assert "nutrients" not in layer
            else:
                assert "guidance" not in layer and "nutrients" not in layer
    assert len(care) == 75
    assert sum("nutrients" in l for l in care) == 57
    copy = json.dumps(data["calendars"], ensure_ascii=False).lower()
    for word in ("эпин", "маг-бор", "брексил", "препарат", "фунгицид", " г/", " л/", "метальдегид"):
        assert word not in copy


def test_dv_scoped_decisions_and_calendar_boundaries():
    from app.season_2027 import release

    data = release()
    layers = {c["crop_id"]: c["layers"] for c in data["calendars"]}

    def periods(crop, kind):
        return [(l["start"][5:], l["end"][5:]) for l in layers[crop] if l["kind"] == kind]

    assert periods("potato", "harvest") == [("07-15", "07-31"), ("08-20", "09-15")]
    assert periods("pumpkin", "harvest") == [("08-21", "09-30"), ("09-01", "10-31")]
    assert ("07-01", "07-20") in periods("tomato", "development")
    for crop in ("tomato", "pepper"):
        assert not any(start.startswith("07") for start, _ in periods(crop, "care"))
    for crop in ("gooseberry", "currant", "plum", "pear"):
        assert ("09-01", "10-31") in periods(crop, "care")
    for crop in ("currant", "gooseberry"):
        assert ("07-21", "07-31") in periods(crop, "care")
    for crop in ("plum", "pear"):
        assert ("09-11", "09-20") in periods(crop, "care")
    for crop in ("winter_garlic", "onion"):
        assert ("06-11", "06-30") in periods(crop, "care")
    for crop in ("pumpkin", "cucumber", "zucchini"):
        assert any("сразу в грунт" in l.get("guidance", "") for l in layers[crop])
    pairs = {(l["crop_id"], l["issue_id"]) for l in data["crop_issues"]}
    assert ("strawberry", "powdery_mildew") in pairs
    assert ("strawberry", "leaf_spots") not in pairs
    assert ("potato", "early_blight") not in pairs
    assert ("pepper", "fusarium") not in pairs
    assert ("winter_garlic", "fusarium") in pairs
    assert ("06-15", "07-15") in periods("winter_garlic", "observation")
    assert ("onion", "fusarium") not in pairs
    assert all((c, i) not in pairs for c, i in [
        ("currant", "goblet_rust"), ("gooseberry", "septoria"), ("plum", "shot_hole"),
        ("plum", "fruit_rot"), ("pumpkin", "bacteriosis"), ("pumpkin", "anthracnose")
    ])


def test_dv_release_switch_and_private_queue(database):
    import sqlalchemy as sa
    from app import catalog, catalog_db, materials
    from app.season_2027 import VERSION, activate

    assert catalog.active_version(database) == BASE_VERSION
    assert activate(database) == activate(database) == VERSION
    assert activate(database, rollback=True) == BASE_VERSION
    catalog.seed_catalog(database)
    assert catalog.active_version(database) == BASE_VERSION
    assert activate(database) == VERSION
    assert database.scalar(sa.select(sa.func.count()).select_from(catalog_db.releases)) == 2
    queue = materials.review_queue(database)
    assert not queue["public"] and not queue["candidates"]
    assert not queue["index"]["analog_mentions"]
    assert len(queue["pairs"]) == 39
    assert len(queue["index"]["care"]) == 75
    records = queue["index"]["protection"]
    assert all(f["representation"] == "ingredient" and f["status"] == "needs_review" for f in records)
    for f in records:
        text = f["fragment"].lower()
        assert "метальдегид" not in text and "клофентезин" not in text
        assert "брексил" not in text and "вазелиновое масло" not in text
        if f["crop_id"] == "cucumber":
            assert "азоксистробин" not in text and "тля" not in text
        if "вершинной гнили" in text or "вершинная гниль" in text:
            assert not f["possible_issues"]
    assert "Брексил" in queue["sources"][DV + "!E11"]["raw"]
    for crop in CROPS:
        public = catalog.calendar(database, crop)
        assert not any(row["can_open_advice"] for row in public["availability"])
        assert "fragment" not in json.dumps(public)
    assert catalog.install(database, compile_snapshot(decode(BASE.read_bytes()), "other"))
    with pytest.raises(ValueError, match="Неожиданный активный выпуск"):
        activate(database)
    assert catalog.active_version(database) == "other"


def test_dv_guide_fails_closed_on_rollback_or_changed_source(database):
    from app import catalog, catalog_db, substance_guide
    from app.season_2027 import activate

    def guide(crop):
        cal = catalog.calendar(database, crop)
        return substance_guide.for_crop(database, cal["content_version"], crop, cal["issues"])

    assert not guide("potato")
    activate(database)
    assert guide("potato")
    activate(database, rollback=True)
    assert not guide("potato")
    version = activate(database)
    source = catalog_db.sources
    update = source.update().where(
        source.c.version == version, source.c.source_ref == DV + "!E4"
    )
    database.execute(update.values(status="rejected"))
    assert not guide("potato") and guide("apple")
    database.execute(update.values(status="needs_review", parsed={"fragments": []}))
    assert not guide("potato")
    database.execute(catalog_db.releases.update().where(
        catalog_db.releases.c.active
    ).values(digest="unverified"))
    assert not guide("apple")


def test_dv_week_does_not_expose_trade_names_even_with_an_editorial_record(database):
    from app import catalog, materials
    from app.season_2027 import activate

    version = activate(database)
    batch = example().model_copy(update={"version": version})
    assert materials.apply_decisions(database, batch) == 18
    data = snapshot()
    advice = catalog.advice(database, data, data["weeks"][0]["start"])
    assert advice["status"] == "reviewed" and advice["active_substances"]
    assert advice["products"] == []
    assert "Образец" not in json.dumps(advice, ensure_ascii=False)
