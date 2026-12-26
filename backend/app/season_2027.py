"""ДВ и решения по сверке от 26.12.2026. Смена активной версии только явной командой."""

import argparse
import json
import re
from collections import Counter

from .care_2027 import annotated_care
from .catalog_import import BASE, BASE_VERSION, DV, crop_rows, decode, digest, fragments, initial
from .catalog_periods import CROPS, WEATHER, observations, span, stages

VERSION = "season-2027-dv-20261226"
SNAPSHOT = BASE.with_name("dv_2027.json")
# Не публикуем неожиданное изменение в B/D или в разметке питания без новой сверки.
SNAPSHOT_DIGEST = "12c38f64643835be8ed80e8b5fda60ab0b2112a3278b0f985c9204f9ddbd1190"


def read_snapshot():
    patch = decode(SNAPSHOT.read_bytes())
    if digest(patch) != SNAPSHOT_DIGEST:
        raise ValueError("Изменился снимок ДВ. Нужны сверка и новая версия.")
    # Для совпадающих ячеек используем только исходный лист ДВ. ТМ и аналоги не читаем.
    cells = {k: (v or "").strip() for k, v in decode(BASE.read_bytes())["tables"][DV].items()}
    # Правки заданы в координатах исходных строк, применяем справа налево.
    # В E6 фрагмент перенесён из прежней C6, без копирования доз в новую редакцию.
    baseline = cells.copy()
    for ref, edits in patch["replacements"].items():
        value = baseline[ref]
        for start, end, change in reversed(edits):
            if isinstance(change, list):
                source, left, right = change
                change = baseline[source][left:right]
            value = value[:start] + change + value[end:]
        cells[ref] = value
    if digest(cells) != patch["hashes"]["dv"]:
        raise ValueError("Данные листа ДВ не совпадают со сверенным снимком")
    return cells, patch


def _observations(crop, text):
    # Ответы 41, 42, 49, 8, 9 и 52 имеют приоритет над не обновлёнными ячейками D.
    if crop == "strawberry":
        text = text.replace("Пятнистости / клещ", "Мучнистая роса / клещ")
    if crop == "pepper":
        text = text.replace("Фитофтороз, фузариоз", "Фитофтороз")
    removed = {
        "potato": {"early_blight"},
        "currant": {"goblet_rust"},
        "plum": {"shot_hole", "fruit_rot"},
    }
    for issue, layer in observations(crop, text):
        if issue["issue_id"] not in removed.get(crop, ()):
            yield issue, layer


def _protection(crop, text, issues):
    """Только закрытая очередь, не выдача для пользователя. Исходная E хранится отдельно."""
    text = re.sub(r" \+ (?:через 5 дн\. )?Вазелиновое масло \+ малатион", "", text)
    if crop == "cucumber":
        text = text.replace("клещ / тля", "клещ").replace(" 🟢 [СОВМЕСТИМЫ с гуматами]", "")
        text = re.sub(" или Хим: Азоксистробин[^\\n]*", "", text)
    if crop in ("tomato", "pepper"):
        text = re.sub(" От слизней[^\\n]*", "", text)
    if crop == "tomato":
        text = re.sub("; от тли[^\\n]*", ".", text)
        # E6. Ошибочный заголовок относил запись о кальции к фитофторозу.
        text = text.replace(
            "Июль (профилактика фитофторы): (от вершинной гнили)", "Июль (вершинная гниль)"
        )
    if crop == "zucchini":
        text = text.replace("(роса)", "(мучнистая роса)").replace(
            " или Хим: Клофентезин (ожидание 30 дн.).", ""
        )
    if crop == "pepper":
        text = re.sub(" или Брексил[^\\n]*", "", text)
    if crop == "currant":
        text = text.replace("от клеща и росы", "от клеща")
    if crop == "plum":
        text = text.replace(" (безопасен для пчел, без инсектицидов!)", "")
    for entry in fragments(crop, text, [], issues):
        # Упоминание вершинной гнили не образует связи с пестицидом.
        entry["possible_issues"] = [
            key for key in entry["possible_issues"] if key != "blossom_end_rot"
        ]
        yield entry


def _growth(crop, text):
    for layer in stages(crop, text):
        if crop == "tomato" and layer["phase_id"] == "fruiting":
            layer.update(span("июль (1–2 декада)"))
        if crop == "pumpkin" and layer["kind"] == "harvest":
            layer["variant"] = (
                "Поздние сорта"
                if layer["variant"].startswith("Поздний")
                else "Ранние и среднеранние сорта"
            )
        yield layer


def release():
    cells, patch = read_snapshot()
    rows = crop_rows(cells)
    sources, calendars, links, definitions = [], [], [], {}
    for crop, (title, aliases) in CROPS.items():
        row = rows[crop]
        layers = []
        refs = {col: f"{DV}!{col}{row}" for col in "ABCDEF"}
        parsed = {
            col: {"crop_id": crop, "answers": patch["decisions"].get(col + row, [])} for col in refs
        }
        parsed["A"].update(title=title, aliases=aliases)

        def add(col, item, layers=layers, refs=refs):
            layers.append({**item, "source_ref": refs[col], "content_version": VERSION})

        parsed["B"]["role"] = "calendar"
        for stage in _growth(crop, cells["B" + row]):
            add("B", stage)
        parsed["C"]["topics"] = []
        for topic, line in annotated_care(crop, cells["C" + row]):
            add("C", topic)
            parsed["C"]["topics"].append(dict(**topic, fragment=line))

        profile = []
        for issue, layer in _observations(crop, cells["D" + row]):
            key = issue["issue_id"]
            definition = dict(issue_id=key, title=issue["title"], type=issue["type"], aliases=[])
            if definitions.setdefault(key, definition) != definition:
                raise ValueError(f"Дублируется {key}")
            if layer:
                add("D", layer)
            profile.append(issue)
            links.append(
                dict(
                    crop_id=crop,
                    issue_id=key,
                    source_ref=refs["D"],
                    condition=issue.get("condition", ""),
                )
            )
        if crop in WEATHER and not any(i["issue_id"] == WEATHER[crop] for i in profile):
            raise ValueError(f"Отсутствует погодная проблема {crop}")
        parsed["D"]["issues"] = profile
        parsed["E"]["fragments"] = list(_protection(crop, cells["E" + row], profile))
        flags = {
            "C": "Показаны только темы питания и ухода. Дозы и средства не одобрены.",
            "E": "Требуются регистрация для ЛПХ, инструкция точной формы и проверка специалистом.",
            "F": "Проверить последствия отдельно от описания сроков.",
        }
        if crop == "winter_garlic":
            flags["D"] = "В ответе 46 речь о луке. Сохранены исходные сроки чеснока."
        if crop == "potato":
            flags["B"] = "Ответы 17 и 36. Оба варианта сбора сохранены, E4 относится к основному."
        for col, ref in refs.items():
            sources.append(
                dict(
                    source_ref=ref,
                    sha256=patch["hashes"]["dv"],
                    raw=cells[col + row],
                    parsed=parsed[col],
                    status="needs_review" if col in flags else "imported",
                    reason=flags.get(col, ""),
                )
            )
        layers.sort(key=lambda i: (i["start"], i["kind"], i["title"]))
        calendars.append(dict(crop_id=crop, title=title, aliases=aliases, layers=layers))
    counts = Counter(l["kind"] for c in calendars for l in c["layers"])
    return dict(
        version=VERSION,
        hashes=patch["hashes"],
        calendars=calendars,
        issues=list(definitions.values()),
        crop_issues=links,
        candidates=[],
        sources=sources,
        summary=dict(
            crops=len(calendars),
            with_calculation=len(WEATHER),
            pairs=len(links),
            layers=dict(counts),
        ),
    )


def activate(conn, *, rollback=False):
    """Не перезаписывать независимо обновлённый справочник или редакторские проверки."""
    import sqlalchemy as sa

    from . import catalog, catalog_db

    target = initial() if rollback else release()
    expected = VERSION if rollback else BASE_VERSION
    conn.execute(
        sa.text("LOCK TABLE catalog_releases, catalog_reviews IN SHARE ROW EXCLUSIVE MODE")
    )
    active = catalog.active_version(conn)
    if active not in {expected, target["version"]}:
        raise ValueError(f"Неожиданный активный выпуск {active}")
    if active != target["version"]:
        # Изменённую под тем же именем версию нужно сверить вручную.
        prior = release() if rollback else initial()
        current_digest = conn.scalar(
            sa.select(catalog_db.releases.c.digest).where(catalog_db.releases.c.active)
        )
        if current_digest != digest(prior):
            raise ValueError("Текущий справочник отличается от ожидаемой версии")
        if conn.scalar(sa.select(sa.exists().where(catalog_db.reviews.c.status == "reviewed"))):
            raise ValueError("Перед сменой версии проверьте действующие редакционные решения")
    catalog.install(conn, target)
    return catalog.active_version(conn)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    mode = cli.add_mutually_exclusive_group()
    mode.add_argument("--activate", action="store_true")
    mode.add_argument("--rollback", action="store_true")
    args = cli.parse_args()
    if args.activate or args.rollback:
        from .db import engine

        with engine.begin() as conn:
            print(activate(conn, rollback=args.rollback))
    else:
        package = release()
        print(json.dumps(dict(version=VERSION, digest=digest(package), **package["summary"])))
