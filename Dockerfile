# The chat window (web/) is built here, so the image needs no node at run time.
FROM node:24-slim AS web

WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM python:3.13-slim

WORKDIR /app

COPY . .
COPY --from=web /src/server/static/app server/static/app

RUN pip install --no-cache-dir -r server/requirements.txt \
    && adduser --disabled-password --no-create-home appuser

USER appuser

ENV PORT=8080

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8080/health')" || exit 1

CMD exec gunicorn --bind :$PORT --workers 2 --timeout 30 server.app:app
