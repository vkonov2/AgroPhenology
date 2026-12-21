"""Импорт справочного календаря. Для работающего сервиса достаточно снимка JSON."""

import argparse
import hashlib
import json
import re
from collections import Counter
from io import BytesIO
from pathlib import Path
from zipfile import BadZipFile

from .catalog_periods import (
    CROPS,
    WEATHER,
    care,
    lines,
    normalize,
    observations,
    stages,
)

BASE = Path(__file__).with_name("content") / "v05" / "sources.json"
BASE_VERSION = "season-2027-v05"
DV, TM = "Полный список культур ( ДВ)", "Полный список культур ( ТМ)"
TRADE = "Таблица соответствия торговых н"
HEADERS = (
    "Культура",
    "Посев / Посадка и Сбор урожая",
    "Схема подкормок по месяцам (Апрель — Октябрь)",
    "Болезни, вредители и прогноз пика",
    "Календарь обработок: Химия vs Био (апрель — октябрь)",
    "Последствия без защиты",
)
GROUPS = {
    "chemical_fungicides": range(3, 14),
    "chemical_insecticides_and_acaricides": range(17, 28),
    "biological_products": range(31, 38),
}
CROP_KEYS = {
    normalize(alias): k for k, (title, aliases) in CROPS.items() for alias in (title, *aliases)
}
CROP_KEYS.update(
    {
        "земляника садовая (клубника)": "strawberry",
        "лук лук репка (из севка)": "onion",
        "чеснок (озимый)": "winter_garlic",
    }
)


def sha(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"Повтор ключа {key!r}")
        result[key] = value
    return result


def decode(raw: bytes):
    return json.loads(raw.decode("utf-8-sig"), object_pairs_hook=unique)


def read_sources(xlsx: Path, products: Path):
    # Отдельная зависимость только для переноса из Excel.
    from openpyxl import load_workbook

    raw, message = xlsx.read_bytes(), products.read_bytes()
    book = load_workbook(BytesIO(raw), data_only=False, keep_links=False)
    tables, notes = {}, {}
    for name in (DV, TM, TRADE):
        if name not in book.sheetnames:
            raise ValueError(f"Нет листа {name!r}")
        sheet = book[name]
        rows = [*range(1, 16)] if name != TRADE else [i for group in GROUPS.values() for i in group]
        table = tables[name] = {}
        for i in rows:
            for col in "ABC" if name == TRADE else "ABCDEF":
                key = f"{col}{i}"
                cell = sheet[key]
                if cell.data_type in ("e", "f") or not isinstance(cell.value, (type(None), str)):
                    raise ValueError(f"{name}!{key}: нужен текст")
                table[key] = cell.value
                if cell.comment:
                    notes[f"{name}!{key}#comment"] = cell.comment.text.split("Comment:\n")[
                        -1
                    ].strip()
    book.close()
    return {
        "hashes": {"xlsx": sha(raw), "message": sha(message)},
        "tables": tables,
        "notes": notes,
        "products": decode(message),
    }


def crop_rows(cells: dict) -> dict:
    if tuple(normalize(cells[c + "1"] or "") for c in "ABCDEF") != tuple(map(normalize, HEADERS)):
        raise ValueError("Неверные заголовки A1:F1")
    rows = {}
    for row in range(2, 16):
        crop = CROP_KEYS.get(normalize(cells["A" + str(row)] or ""))
        if not crop or crop in rows:
            raise ValueError(f"A{row}: неизвестная или повторная культура")
        rows[crop] = str(row)
    if set(rows) != set(CROPS):
        raise ValueError("Не все обязательные культуры")
    return rows


def candidate_id(title):
    return "candidate_" + sha(normalize(title).encode())[:16]


def index_products(snapshot: dict, record):
    root, table = snapshot["products"], snapshot["tables"][TRADE]
    if set(root) != {"plant_protection_products"} or set(root["plant_protection_products"]) != set(
        GROUPS
    ):
        raise ValueError("Проверьте корень JSON и категории")
    items, alias_count, discrepancies = {}, 0, []
    for group, rows in GROUPS.items():
        data = root["plant_protection_products"][group]
        if not isinstance(data, list) or len(data) != len(rows):
            raise ValueError(f"{group}: не совпадает количество записей")
        for idx, (entry, row) in enumerate(zip(data, rows, strict=True)):
            ref = f"$.plant_protection_products.{group}[{idx}]"
            if (
                not isinstance(entry, dict)
                or set(entry) - {"trade_name", "active_ingredient", "analogs", "note"}
                or not isinstance(entry.get("analogs"), list)
                or not all(
                    isinstance(v, str) and v.strip()
                    for v in (
                        entry.get("trade_name"),
                        entry.get("active_ingredient"),
                        entry.get("note", "-"),
                        *entry["analogs"],
                    )
                )
            ):
                raise ValueError(f"{ref}: проверьте поля и типы значений")
            names = [name.strip() for name in entry["trade_name"].split("/")]
            for name in names:
                identity = candidate_id(name)
                if not name or identity in items:
                    raise ValueError(f"{ref}: повтор или пустое название")
                # Не переносим состав группы на отдельные наименования.
                items[identity] = {"product_id": identity, "title": name, "source_ref": ref}
            title = entry["trade_name"]
            if entry.get("note"):
                title += f" ({entry['note']})"
            expected = [title, entry["active_ingredient"], ", ".join(entry["analogs"])]
            actual = [table[f"{c}{row}"] for c in "ABC"]
            source = f"{TRADE}!A{row}:C{row}"
            reason = "Проверить форму, регистрацию, условия и назначение для ЛПХ"
            if expected != actual:
                discrepancies.append(source)
                reason += ". Отличие от JSON"
            record(source, actual, {"json_path": ref}, reason)
            record(ref, entry, {"source": source, "titles": names}, reason)
            alias_count += len(entry["analogs"])
    return list(items.values()), alias_count, discrepancies


def fragments(crop, text, brands, issue_list):
    """Индекс для специалиста. Храним фрагмент целиком, не создаём рецептов."""
    for line in lines(text):
        heading, _, detail = line.partition(":")
        period, _, phase = heading.partition("(")
        # «Фитоспорин» не отождествляем с «Фитоспорином-М».
        matches = []
        if brands:
            for brand in brands:
                key = re.escape(brand["title"])
                for m in re.finditer(rf"(?<![\w-]){key}(?![\w-]|\sДачник)", line, re.IGNORECASE):
                    matches.append(
                        {
                            "product_id": brand["product_id"],
                            "start": m.start(),
                            "end": m.end(),
                            "mention": m[0],
                        }
                    )
        hints = {
            "blight": r"фитофтор",
            "scab": r"парш",
            "strawberry_mould": r"серой гнил",
            "colorado_beetle": r"от жука",
            "blossom_end_rot": r"вершинной гнил",
            "onion_fly": r"мухи",
            "spider_mite": r"клещ",
            "aphid": r"тля|тли",
            "slugs": r"слизн",
            "pear_psylla": r"медяниц",
            "rust": r"ржавчин",
        }
        issues = [
            i["issue_id"]
            for i in issue_list
            if re.search(
                hints.get(i["issue_id"].removeprefix(crop + "_"), r"(?!)"), line, re.IGNORECASE
            )
        ]
        yield {
            "crop_id": crop,
            "period": period.strip("• "),
            "stage": phase.rstrip(")"),
            "representation": "trade" if brands else "ingredient",
            "fragment": line,
            "mentions": matches,
            "possible_issues": issues,
            "unverified_details": detail.strip(),
        }


def compile_snapshot(snapshot: dict, version: str):
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,62}", version):
        raise ValueError("Неверная версия")
    if set(snapshot["hashes"]) != {"xlsx", "message"} or not all(
        re.fullmatch("[0-9a-f]{64}", v) for v in snapshot["hashes"].values()
    ):
        raise ValueError("Нет контрольных сумм")
    sources = {}

    def record(ref, raw, parsed, reason=""):
        if ref in sources:
            raise ValueError(f"Повтор {ref}")
        sources[ref] = {
            "source_ref": ref,
            "sha256": snapshot["hashes"]["message" if ref.startswith("$") else "xlsx"],
            "raw": raw,
            "parsed": parsed,
            "status": "needs_review" if reason else "imported",
            "reason": reason,
        }

    products, aliases, diffs = index_products(snapshot, record)
    for ref, comment in snapshot["notes"].items():
        record(ref, comment, {}, "Только примечание к исходнику")
    tables = snapshot["tables"]
    rows = {name: crop_rows(tables[name]) for name in (DV, TM)}
    # После изменения исходника публичная разметка не подхватывает новый произвольный текст.
    original = decode(BASE.read_bytes())["tables"]
    anchors = {name: crop_rows(original[name]) for name in (DV, TM)}
    calendars, issues, links = [], {}, []
    for crop, (title, synonyms) in CROPS.items():
        dv = rows[DV][crop]
        layers = []

        def add(source, layer, layers=layers):
            if layer:
                layers.append({**layer, "source_ref": source, "content_version": version})

        # B/D — аннотированные поля. Новые форматы и новые условия требуют сверки редактором.
        for col in "BD":
            if tables[DV][col + dv] != original[DV][col + anchors[DV][crop]]:
                raise ValueError(f"{DV}!{col}{dv}: изменено поле публичной разметки, нужна сверка")
        for stage in stages(crop, tables[DV]["B" + dv]):
            add(f"{DV}!B{dv}", stage)
        profile = []
        for issue, layer in observations(crop, tables[DV]["D" + dv]):
            ref = f"{DV}!D{dv}"
            add(ref, layer)
            key = issue["issue_id"]
            definition = {
                "issue_id": key,
                "title": issue["title"],
                "type": issue["type"],
                "aliases": [],
            }
            if issues.setdefault(key, definition) != definition:
                raise ValueError(f"Дублируется {key}")
            profile.append(issue)
            links.append(
                {
                    "crop_id": crop,
                    "issue_id": key,
                    "source_ref": ref,
                    "condition": issue.get("condition", ""),
                }
            )
        if crop in WEATHER and WEATHER[crop] not in {i["issue_id"] for i in profile}:
            raise ValueError(f"Нет обязательной связи {crop}")

        for name, other in ((DV, TM), (TM, DV)):
            row = rows[name][crop]
            for col in "ABCDEF":
                value = tables[name][col + row]
                ref = f"{name}!{col}{row}"
                parsed = {"crop_id": crop}
                flags = []
                if not value:
                    flags.append("Нет исходных сведений")
                if col != "E" and value != tables[other][col + rows[other][crop]]:
                    flags.append("Расхождение ДВ и ТМ")
                    diffs.append(ref)
                if col == "A":
                    parsed.update(title=title, aliases=synonyms)
                if col == "B":
                    parsed.update(role="calendar" if name == DV else "comparison")
                if col == "D":
                    parsed.update(issues=profile if name == DV or not flags else [])
                if col == "C":
                    flags.append("Не публиковать дозы, проверить применимость к культуре")
                    mapped = []
                    known = original[name][col + anchors[name][crop]]
                    if value == known:
                        for item, line in care(crop, value):
                            mapped.append(dict(**item, fragment=line))
                            if name == DV:
                                add(ref, item)
                    else:
                        flags.append("Новая редакция, требуется разметка ухода")
                    parsed.update(topics=mapped)
                    if crop == "pepper" and name == TM:
                        flags.append("Кабачок и тыква в строке перца")
                    if crop in ("zucchini", "pear", "tomato"):
                        flags.append("Проверить фрагменты о другой культуре")
                if col == "E":
                    parsed.update(
                        fragments=list(
                            fragments(crop, value or "", products if name == TM else [], profile)
                        )
                    )
                    flags.append(
                        "Проверить каждое упоминание, включая нераспознанные названия, цели и ограничения"
                    )
                if col == "F" and value:
                    flags.append("Проверить последствия и подтверждение оценок")
                record(ref, value, parsed, ". ".join(flags))
        layers.sort(key=lambda i: (i["start"], i["kind"], i["title"]))
        calendars.append({"crop_id": crop, "title": title, "aliases": synonyms, "layers": layers})
    return {
        "version": version,
        "hashes": snapshot["hashes"],
        "calendars": calendars,
        "issues": list(issues.values()),
        "crop_issues": links,
        "sources": list(sources.values()),
        "candidates": products,
        "summary": {
            "crops": len(calendars),
            "with_calculation": len(WEATHER),
            "calendar_only": len(calendars) - len(WEATHER),
            "records": sum(map(len, GROUPS.values())),
            "analog_mentions": aliases,
            "names": len(products),
            "pairs": len(links),
            "discrepancies": diffs,
        },
    }


def digest(package):
    return sha(
        json.dumps(package, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    )


def initial():
    return compile_snapshot(decode(BASE.read_bytes()), BASE_VERSION)


def report(package, unchanged=False, dry_run=False):
    items = [
        {
            "source_ref": row["source_ref"],
            "status": "unchanged" if unchanged else row["status"],
            "review": row["status"],
            "reason": row["reason"]
            or ("Та же версия" if unchanged else "Готово к загрузке" if dry_run else "Загружено"),
        }
        for row in package["sources"]
    ]
    return dict(
        version=package["version"],
        sha256=digest(package),
        hashes=package["hashes"],
        **package["summary"],
        counts=Counter(r["status"] for r in items),
        items=items,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--xlsx", type=Path)
    parser.add_argument("--products", type=Path)
    parser.add_argument("--version", default=BASE_VERSION)
    parser.add_argument("--dry-run", action="store_true", help="Проверка без подключения к БД")
    parser.add_argument(
        "--snapshot", type=Path, help="Записать закрытый снимок для воспроизведения"
    )
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    if bool(args.xlsx) != bool(args.products):
        parser.error("Нужны оба файла")
    if args.report and any(
        p
        and (
            args.report.resolve() == p.resolve()
            or (args.report.exists() and p.exists() and args.report.samefile(p))
        )
        for p in (args.xlsx, args.products, args.snapshot, BASE)
    ):
        parser.error("Файл отчёта должен отличаться от исходников и снимка")
    try:
        snapshot = (
            read_sources(args.xlsx, args.products) if args.xlsx else decode(BASE.read_bytes())
        )
        if args.version == BASE_VERSION and snapshot != decode(BASE.read_bytes()):
            raise ValueError("Используйте новую версию для изменённого комплекта")
        package = compile_snapshot(snapshot, args.version)
        if args.snapshot:
            with args.snapshot.open("x", encoding="utf-8") as f:
                json.dump(snapshot, f, ensure_ascii=False, indent=2)
                f.write("\n")
        changed = True
        if not args.dry_run:
            from .catalog import install
            from .db import engine

            with engine.begin() as conn:
                changed = install(conn, package)
        data = dict(dry_run=args.dry_run, **report(package, not changed, args.dry_run))
    except (ValueError, TypeError, KeyError, OSError, BadZipFile) as exc:
        data = {"status": "rejected", "reason": str(exc)}
    result = json.dumps(data, ensure_ascii=False, indent=2)
    if args.report:
        args.report.write_text(result + "\n", encoding="utf-8")
    print(
        result
        if not args.report
        else json.dumps({k: v for k, v in data.items() if k != "items"}, ensure_ascii=False)
    )
    if data.get("status") == "rejected":
        raise SystemExit(1)


if __name__ == "__main__":
    main()
