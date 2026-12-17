FROM node:22-bookworm-slim AS web
WORKDIR /srv/frontend
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
COPY docs/dacha-mvp/fixtures/central-russia.json /srv/docs/dacha-mvp/fixtures/
RUN npm run build

FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /srv/backend
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ ./
COPY docs/dacha-mvp/ /srv/docs/dacha-mvp/
COPY --from=web /srv/frontend/dist /srv/frontend/dist
RUN mkdir -p /srv/weather && chown 65534:65534 /srv/weather
USER 65534
CMD ["sh", "-ec", "alembic upgrade head && python -m app.seed && exec uvicorn app.main:app --host 0.0.0.0 --port 8080 --no-access-log --no-proxy-headers"]
