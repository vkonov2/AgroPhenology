-- Однократная настройка в целевой БД после миграции 0003. Запуск через psql.
-- Если роль уже существует, транзакция прерывается без изменения её привилегий.
\set ON_ERROR_STOP on
\getenv reader_password DACHA_READER_PASSWORD
BEGIN;
CREATE ROLE dacha_reader LOGIN PASSWORD :'reader_password'
    NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT CONNECTION LIMIT 12;
ALTER ROLE dacha_reader SET default_transaction_read_only = on;
ALTER ROLE dacha_reader SET statement_timeout = '20s';
GRANT USAGE ON SCHEMA public TO dacha_reader;
GRANT SELECT (id, created_at, expires_at, mode, traffic_type, analytics_version, app_version,
              device, utm_source, utm_medium, utm_campaign, utm_content) ON visits TO dacha_reader;
GRANT SELECT (id, visit_id, request_id, calendar_id, cell_id, crop_id, created_at, mode)
    ON forecasts TO dacha_reader;
GRANT SELECT (visit_id, forecast_id, calendar_id, choice, version, updated_at)
    ON interests TO dacha_reader;
GRANT SELECT (name, visit_id, analytics_version, crop_id, forecast_id, occurred_at, seq,
              tab_id, flow_id, calendar_id, request_id, answer_request_id, props, created_at)
    ON events TO dacha_reader;
GRANT SELECT ON calendar_contexts, answer_history, crops, forecast_support TO dacha_reader;
GRANT SELECT (kind, item_id, revision, body) ON catalog_revisions TO dacha_reader;
GRANT SELECT (kind, item_id, revision, status, created_at) ON catalog_reviews TO dacha_reader;
COMMIT;
