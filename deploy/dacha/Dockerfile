FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /srv/backend
COPY backend/requirements.txt .
RUN pip install --disable-pip-version-check --no-cache-dir -r requirements.txt
COPY backend/ ./
COPY docs/dacha-mvp/ /srv/docs/dacha-mvp/
COPY frontend/dist/ /srv/frontend/dist/
# Распаковка с umask 077 создаёт закрытые каталоги. Для UID процесса нужны
# чтение и проход по дереву приложения. Секреты подключаются позднее вне /srv.
RUN chmod -R a+rX /srv/backend /srv/docs /srv/frontend && mkdir -p /srv/weather && chown 65534:65534 /srv/weather
USER 65534
CMD ["sh", "-ec", "alembic upgrade head && python -m app.seed && exec uvicorn app.main:app --host 0.0.0.0 --port 8080 --no-access-log --no-proxy-headers --limit-concurrency 80"]
