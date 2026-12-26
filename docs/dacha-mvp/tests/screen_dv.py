"""Локальная сверка закрытой очереди ДВ. Без подключения к БД и без записи решений.

python3 docs/dacha-mvp/tests/screen_dv.py PATH_TO_CSV --out /private/path/check.md
"""

import argparse
import csv
import hashlib
import io
import os
import re
import sys
import unicodedata
from collections import defaultdict
from datetime import date, datetime
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "backend"))

from app.catalog_review import concordance  # noqa: E402
from app.season_2027 import release  # noqa: E402

SOURCE = "https://github.com/agroreglament/pesticide-registry-ru"
REV = "1c5db8f12a4fa8cbaac79ae04d255a42ec978999"
AS_OF = date(2026, 12, 26)
END = date(2027, 10, 31)
# Фиксируем и хеши, и схему. Новую версию необходимо сверить отдельно.
FILES = {
    "pesticides": "cc7e115fc30766493b6d6e3d59959b67f68a20c4f68b2bfd57456f654ac664d7",
    "pesticide_regulations": "fd36769225e20c2003da839162836bacc1379a5abb0bd64bd5beabf5b797547e",
    "product_ingredients": "eff3e9bae83a7f5e616eec575986bb36123a8dafd94c586508433f30f32b71aa",
    "pesticide_regulation_crops": "baf42e2d9b19933013364e0d6691b1bc005a16791d45da364cba5e2d7858e306",
    "pesticide_regulation_targets": "be52e6142fd2abf027ff17096a6aa8ea861e0c6eef8ad90d22ebb9bc7c6bcc80",
}


def read(directory, table):
    raw = (directory / (table + ".csv")).read_bytes()
    if hashlib.sha256(raw).hexdigest() != FILES[table]:
        raise ValueError(f"{table}.csv отличается от снимка 23.09.2026")
    return csv.DictReader(io.StringIO(raw.decode("utf-8-sig"), newline=""))


def normalize(text):
    value = unicodedata.normalize("NFC", text).casefold().replace("ё", "е")
    return " ".join(value.split())


def in_term(product):
    try:
        start, end = (
            datetime.strptime(product[key], "%d.%m.%Y").date()
            for key in ("reg_date", "reg_until")
        )
    except ValueError:
        return False
    return (
        product["status"] == "Действует" and product["has_lph"] == "1"
        and start <= AS_OF <= END <= end
        and all(product[k].strip() for k in ("reg_no", "name", "form", "registrant"))
    )


def standalone(fragment):
    """Отсекаем микроорганизмы и компоненты групп с «+», не переносим свойства между ними."""
    for token in fragment["ingredients"]:
        value = normalize(token["mention"])
        if not re.fullmatch("[а-я -]+", value):
            continue
        left = fragment["fragment"][:token["start"]].rstrip()
        right = fragment["fragment"][token["end"]:].lstrip()
        if left.endswith("+") or right.startswith("+"):
            continue
        yield value


def registry(directory):
    products = {p["reg_no"]: p for p in read(directory, "pesticides") if in_term(p)}
    compounds = defaultdict(list)
    for row in read(directory, "product_ingredients"):
        compounds[row["reg_no"]].append(row)
    crops, targets = defaultdict(set), defaultdict(set)
    for row in read(directory, "pesticide_regulation_crops"):
        if normalize(row["condition"]) in {"", "открытый грунт"}:
            crops[row["regulation_id"]].add(normalize(row["crop"]))
    for row in read(directory, "pesticide_regulation_targets"):
        targets[row["regulation_id"]].add(normalize(row["target"]))
    index = defaultdict(list)
    for row in read(directory, "pesticide_regulations"):
        reg, rid = row["reg_no"], row["regulation_id"]
        if row["farm_kind"] != "Л" or reg not in products or len(compounds[reg]) != 1:
            continue
        product, component = products[reg], compounds[reg][0]
        if not (row["product"] == product["name"] == component["product"]):
            continue
        ingredient = normalize(component["ingredient"])
        if not (ingredient and component["conc_value"] and component["conc_unit"]):
            continue
        # Не используем только справочные теги. Сохраняем ограничения исходного текста.
        raw = normalize(row["crop_raw"])
        if re.search(r"защищ|теплиц|парник|укрыти", raw):
            continue
        raw_crops = {c.strip() for c in raw.removesuffix(" открытого грунта").split(",")}
        raw_targets = {v.strip() for v in normalize(row["target_raw"]).split(",")}
        for crop in crops[rid] & raw_crops:
            for target in targets[rid] & raw_targets:
                index[crop, target, ingredient].append(
                    (reg, product["form"], product["reg_until"], rid, row["page"])
                )
    return index


def report(package, index):
    titles = {r["crop_id"]: r["title"] for r in package["calendars"]}
    issues = {r["issue_id"]: r["title"] for r in package["issues"]}
    addresses = {}
    for row in package["sources"]:
        ref = row["source_ref"].rsplit("!", 1)[-1]
        if re.fullmatch("E[0-9]+", ref):
            addresses[row["parsed"]["crop_id"]] = ref
    queue = concordance([SimpleNamespace(**v) for v in package["sources"]])["protection"]
    pairs, keys, found = defaultdict(set), defaultdict(set), defaultdict(set)
    matched, regs, used = defaultdict(set), set(), set()
    for fragment in queue:
        crop = fragment["crop_id"]
        for issue in fragment["possible_issues"]:
            pairs[crop].add(issue)
            for name in standalone(fragment):
                keys[crop].add((issue, name))
                key = (normalize(titles[crop]), normalize(issues[issue]), name)
                for reg, form, expiry, rid, page in index.get(key, ()):
                    found[crop].add(issue)
                    regs.add(reg)
                    used.add(rid)
                    matched[crop, issue, name, reg, form, expiry].add((rid, page))

    def count(mapping):
        return sum(len(v) for v in mapping.values())

    n_crops = sum(bool(group) for group in found.values())
    lines = [
        "# Сверка действующих веществ для личных подсобных хозяйств",
        "",
        "**Для внутренней проверки.** Совпадение в старой выгрузке не подтверждает "
        "разрешение на применение. В этом отчёте нет назначений и одобренных средств.",
        "",
        f"В календаре {len(titles)} культур и {len(package['crop_issues'])} пар «культура и проблема». "
        f"Для {count(pairs)} пар найдены возможные связи со столбцом E. "
        f"Проверено {count(keys)} сочетаний с отдельными веществами. "
        f"Совпадения есть по **{count(found)} парам** у **{n_crops} культур**.",
        "",
        f"В списке **{len(regs)} разных номеров регистрации** и **{len(used)} строк регламента**. "
        "Один номер может встречаться у разных культур.",
        "",
        "## Все культуры",
        "",
        "«Связи» — число проблем, для которых в столбце E найдены возможные совпадения по тексту. "
        "«Проверено сочетаний» — число разных пар «проблема и отдельное вещество» внутри культуры. "
        "«С совпадением» — число проблем, для которых найден хотя бы один номер.",
        "",
        "| Культура | Ячейка ДВ | Связи | Проверено сочетаний | С совпадением | Разных номеров |",
        "|---|---|---:|---:|---:|---:|",
    ]
    for crop, title in titles.items():
        numbers = {k[3] for k in matched if k[0] == crop}
        lines.append(
            f"| {title} | {addresses[crop]} | {len(pairs[crop])} | {len(keys[crop])} "
            f"| {len(found[crop])} | {len(numbers)} |"
        )
    lines += [
        "",
        "## Кандидаты для ручной проверки",
        "",
        "Форма указана кодом из выгрузки. Несколько строк для одного номера перечислены вместе. "
        "Это ссылки для поиска в источнике. Точные условия каждой строки нужно читать отдельно.",
        "",
        "| Ячейка и культура | Проблема | Вещество | Регистрация | Форма | До | ID строки (стр. PDF) |",
        "|---|---|---|---|---|---|---|",
    ]
    for (crop, issue, name, reg, form, expiry), records in sorted(matched.items()):
        refs = ", ".join(f"{rid} ({page})" for rid, page in sorted(records))
        lines.append(
            f"| {addresses[crop]} · {titles[crop]} | {issues[issue]} | {name} | "
            f"{reg} | {form} | {expiry} | {refs} |"
        )
    lines += ["", "## Связи без совпадений", ""]
    for crop, title in titles.items():
        for issue in sorted(pairs[crop] - found[crop]):
            note = (
                "Нет совпадения с учётом всех фильтров."
                if any(k[0] == issue for k in keys[crop])
                else "После исключения смесей и микроорганизмов отдельных веществ не осталось."
            )
            lines.append(f"- {addresses[crop]} · {title}, {issues[issue].lower()}. {note}")
    lines += [
        "",
        "## Что ещё нужно проверить",
        "",
        "- Для каждого номера открыть действующий реестр Минсельхоза и инструкцию точной формы. "
        "Сверить состав, статус, культуру и её назначение, объект, ЛПХ, грунт, стадию и ограничения. "
        "Сохранить источники и передать специалисту. При расхождении оставить материал закрытым.",
        "- Ноль в таблице не доказывает отсутствие разрешённых средств. Сначала вручную проверить "
        "связь исходной записи E с конкретной проблемой. Затем проверить полные формулировки "
        "в актуальном реестре. Не подбирать замену по сходному названию.",
        "",
        "## Метод и границы",
        "",
        f"Версия календаря `{package['version']}`. Учитываются только связи `possible_issues` "
        "в пределах одного фрагмента листа ДВ, без листа торговых марок. "
        "Названия сравниваются целиком после выравнивания регистра, пробелов и букв е/ё. "
        "Смеси, микроорганизмы без подтверждённого штамма и неполные составы исключены.",
        "",
        "В одной строке регламента требуются пометка «Л», культура и проблема в исходных полях "
        "и в их разборе. Защищённый грунт исключён. Отсутствие уточнения грунта допускается "
        "лишь для дальнейшей сверки. По номеру требуется один компонент, статус «Действует» "
        "и срок, включающий 26.12.2026 и конец сезона 31.10.2027. "
        "Изменения после даты среза неизвестны. Текущий статус и инструкции не подтверждены.",
        "",
        f"Источник — [Агрорегламент]({SOURCE}/tree/{REV}) по реестру Минсельхоза России, "
        "срез 23.09.2026, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). "
        "Производная выборка с фильтрацией и объединением записей. "
        "Контрольные суммы исходных CSV зафиксированы в `screen_dv.py`.",
    ]
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("directory", type=Path)
    cli.add_argument("--out", type=Path, required=True)
    args = cli.parse_args()
    if args.out.resolve().is_relative_to(ROOT):
        cli.error("Для внутренней сверки выберите путь вне репозитория")
    result = report(release(), registry(args.directory))
    with open(args.out, "x", encoding="utf-8", opener=lambda path, flags: os.open(path, flags, 0o600)) as file:
        file.write(result)
    print(*result.splitlines()[4:7], sep="\n")
