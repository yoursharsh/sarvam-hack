# syntax=docker/dockerfile:1

# =============================================================================
# Stage 1: Fresh React + Vite + Tailwind production frontend build
# =============================================================================
FROM node:22-alpine AS frontend-builder

WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY frontend/ ./
RUN npm run build

# =============================================================================
# Stage 2: Minimal Python runtime serving API + compiled frontend on one URL
# =============================================================================
FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HISAB_ENV=production \
    HISAB_DB_PATH=/data/hisab.db \
    HISAB_STATIC_DIR=/app/frontend/dist \
    HISAB_TRUST_PROXY=1 \
    HISAB_ALLOW_PERSONAL_MODE=0 \
    HISAB_COOKIE_SECURE=auto \
    HOST=0.0.0.0 \
    PORT=8000

WORKDIR /app

COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r ./backend/requirements.txt

COPY backend/ ./backend/
COPY --from=frontend-builder /app/frontend/dist ./frontend/dist

RUN useradd --create-home --shell /usr/sbin/nologin hisab \
    && sed -i 's/\r$//' /app/backend/entrypoint.sh \
    && chmod 0755 /app/backend/entrypoint.sh \
    && mkdir -p /data \
    && chown -R hisab:hisab /app /data

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD python -c "import os, urllib.request; port = os.getenv('PORT', '8000'); urllib.request.urlopen(f'http://127.0.0.1:{port}/api/health', timeout=3)" || exit 1

ENTRYPOINT ["/app/backend/entrypoint.sh"]
CMD ["python", "backend/run_prod.py"]
