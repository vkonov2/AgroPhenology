"""A12. Проверяем изменение схемы на данных v1 и границу безопасного отката."""

import os
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import pytest
import sqlalchemy as sa
from alembic.config import Config
from alembic.script import ScriptDirectory

from alembic import command


@pytest.fixture
def isolated_engine(monkeypatch):
    if not os.environ.get("TEST_DATABASE_URL"):
        pytest.skip("Требуется PostgreSQL с TEST_DATABASE_URL")
    url = sa.make_url(os.environ["TEST_DATABASE_URL"])
    if url.get_backend_name() != "postgresql" or not (url.database or "").endswith("_test"):
        raise ValueError("Разрешена только отдельная база PostgreSQL с суффиксом _test")
    schema = "migration_" + uuid4().hex
    target = url.update_query_dict({"options": f"-csearch_path={schema}"})
    monkeypatch.setenv("DATABASE_URL", target.render_as_string(hide_password=False))
    from app import db

    engine = sa.create_engine(target)
    # При запуске всего набора app.db уже мог быть загружен тестами API.
    monkeypatch.setattr(db, "engine", engine)
    with engine.begin() as conn:
        conn.execute(sa.schema.CreateSchema(schema))
    try:
        yield engine
    finally:
        with engine.begin() as conn:
            conn.execute(sa.schema.DropSchema(schema, cascade=True))
        engine.dispose()


def test_a12_upgrade_preserves_v1_and_refuses_lossy_downgrade(isolated_engine):
    from app import db, seed

    engine = isolated_engine
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    head = ScriptDirectory.from_config(config).get_current_head()
    command.upgrade(config, "0001")
    visit_id, forecast_id = uuid4(), uuid4()
    expires = datetime.now(UTC) + timedelta(minutes=30)
    crops, _, _, diseases = seed.catalogue()
    expected = {(c.crop_id, c.disease_id) for c in crops}

    # Читаем фактические столбцы прежней схемы, не подставляя значения из v2.
    legacy = sa.MetaData()
    legacy.reflect(
        bind=engine, resolve_fks=False, only=["visits", "forecasts", "events", "interests"]
    )

    def rows(conn):
        return {name: conn.execute(sa.select(table)).one() for name, table in legacy.tables.items()}

    with engine.begin() as conn:
        conn.execute(
            db.diseases.insert(), [dict(d.model_dump(), version="demo-v1") for d in diseases]
        )
        conn.execute(
            db.crops.insert(),
            [
                {"crop_id": c.crop_id, "disease_id": c.disease_id, "title": c.title, "position": i}
                for i, c in enumerate(crops)
            ],
        )
        conn.execute(db.cells.insert().values(cell_id="mo_01", region="mo"))
        conn.execute(
            legacy.tables["visits"]
            .insert()
            .values(id=visit_id, token_hash=uuid4().hex, mode="historical", expires_at=expires)
        )
        conn.execute(
            legacy.tables["forecasts"]
            .insert()
            .values(
                id=forecast_id,
                visit_id=visit_id,
                request_id=uuid4(),
                mode="historical",
                year=2027,
                crop_id="potato",
                disease_id="potato_blight",
                cell_id="mo_01",
                model_version="v1",
                data_version="test_only",
                result={"weeks": [{"start": "2027-07-12", "hits": 3, "valid": 5}]},
            )
        )
        conn.execute(
            legacy.tables["events"]
            .insert()
            .values(
                event_id=uuid4(),
                visit_id=visit_id,
                name="forecast_view",
                forecast_id=forecast_id,
                crop_id="potato",
            )
        )
        conn.execute(
            legacy.tables["interests"]
            .insert()
            .values(visit_id=visit_id, forecast_id=forecast_id, choice="interested")
        )
        before = rows(conn)

    command.upgrade(config, "head")
    with engine.begin() as conn:
        # Обязательные связи должны быть перенесены самой миграцией, ещё до повторного seed.
        assert set(conn.execute(sa.select(db.forecast_support))) == expected
        seed.seed(conn)
        assert seed.ready(conn)
        assert rows(conn) == before
        assert conn.execute(
            sa.select(
                db.visits.c.traffic_type, db.visits.c.analytics_version, db.visits.c.app_version
            )
        ).one() == ("unknown", 1, "legacy")
        assert conn.execute(
            sa.select(
                db.events.c.analytics_version, db.events.c.calendar_id, db.events.c.occurred_at
            )
        ).one() == (1, None, None)
        assert conn.execute(
            sa.select(
                db.interests.c.answer_context, db.interests.c.version, db.interests.c.calendar_id
            )
        ).one() == ("legacy", 0, None)
        assert conn.scalar(sa.select(sa.func.count()).select_from(db.answer_history)) == 0
        assert conn.scalar(sa.select(sa.func.count()).select_from(db.calendars)) == 0
        with (
            pytest.raises(sa.exc.DBAPIError, match="Forecast snapshots are immutable"),
            conn.begin_nested(),
        ):
            conn.execute(db.forecasts.update().values(result={}))

    # Пустые таблицы v2 можно откатить, старые данные остаются на месте.
    command.downgrade(config, "0001")
    with engine.connect() as conn:
        assert rows(conn) == before
        assert set(conn.execute(sa.select(db.crops.c.crop_id, db.crops.c.disease_id))) == expected
    command.upgrade(config, "head")
    new_id = uuid4()
    with engine.begin() as conn:
        seed.seed(conn)
        conn.execute(
            db.visits.insert().values(
                id=new_id,
                token_hash=uuid4().hex,
                mode="historical",
                analytics_version=2,
                traffic_type="test",
                expires_at=expires,
            )
        )
    with pytest.raises(RuntimeError, match="New visit data present"):
        command.downgrade(config, "0001")
    with engine.connect() as conn:
        assert conn.scalar(sa.text("SELECT version_num FROM alembic_version")) == head
        assert set(conn.execute(sa.select(db.visits.c.id, db.visits.c.analytics_version))) == {
            (visit_id, 1),
            (new_id, 2),
        }
        assert conn.execute(sa.select(legacy.tables["forecasts"])).one() == before["forecasts"]
        assert seed.ready(conn)
