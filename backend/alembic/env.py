from alembic import context
from app import catalog_db  # noqa: F401 — include versioned catalogue tables
from app.db import engine, metadata


def migrate() -> None:
    with engine.connect() as conn:
        context.configure(connection=conn, target_metadata=metadata)
        with context.begin_transaction():
            context.run_migrations()


migrate()
