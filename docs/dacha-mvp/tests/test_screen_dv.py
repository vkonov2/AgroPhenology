"""Автономные проверки фильтра, никаких запросов к внешним источникам."""

import unittest
from unittest.mock import patch

import screen_dv as dv


class ScreeningTest(unittest.TestCase):
    def setUp(self):
        self.product = dict(
            name="А", reg_no="1", registrant="Б", form="В", status="Действует",
            reg_date="26.12.2026", reg_until="31.10.2027", has_lph="1",
        )
        self.rule = dict(
            product="А", regulation_id="2", reg_no="1", farm_kind="Л",
            crop_raw="Яблоня, груша", target_raw="Парша", page="42",
        )
        self.component = dict(
            product="А", reg_no="1", ingredient="Вещество", conc_value="1", conc_unit="X",
        )
        self.crop = dict(regulation_id="2", crop="груша", condition="")
        self.target = dict(regulation_id="2", target="парша")
        self.tables = {
            "pesticides": [self.product],
            "pesticide_regulations": [self.rule],
            "product_ingredients": [self.component],
            "pesticide_regulation_crops": [self.crop],
            "pesticide_regulation_targets": [self.target],
        }

    def test_exact_row_and_bounds(self):
        with patch.object(dv, "read", lambda _, name: self.tables[name]):
            self.assertEqual(
                dv.registry(None),
                {("груша", "парша", "вещество"): [("1", "В", "31.10.2027", "2", "42")]},
            )
            for row, changes in [
                (self.product, {"reg_until": "30.10.2027"}),
                (self.product, {"reg_date": ""}),
                (self.product, {"status": "Не действует"}),
                (self.product, {"has_lph": "0"}),
                (self.rule, {"farm_kind": "C"}),
                (self.rule, {"crop_raw": "Груша, защищённый грунт"}),
                (self.rule, {"target_raw": "Другая парша"}),
                (self.target, {"regulation_id": "3"}),
                (self.crop, {"condition": "защищённый грунт"}),
                (self.component, {"product": "Другое"}),
            ]:
                with self.subTest(changes=changes), patch.dict(row, changes):
                    self.assertFalse(dv.registry(None))
            self.tables["product_ingredients"].append(self.component)
            self.assertFalse(dv.registry(None))

    def test_mixtures_and_microorganisms(self):
        text = "Альфа + Бета или Гамма или Bacillus subtilis"
        tokens = [
            {"mention": word, "start": text.index(word), "end": text.index(word) + len(word)}
            for word in ("Альфа", "Бета", "Гамма", "Bacillus subtilis")
        ]
        self.assertEqual(list(dv.standalone({"fragment": text, "ingredients": tokens})), ["гамма"])
