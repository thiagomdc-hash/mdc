# syntax=docker/dockerfile:1
# Imagem multi-arch (linux/amd64 e linux/arm64): todas as dependências têm
# wheels para as duas arquiteturas, então nada é compilado no build.

# Imagem base sobrescrevível (ex.: espelho public.ecr.aws/docker/library/python:3.12-slim
# se o Docker Hub limitar downloads): docker build --build-arg PYTHON_IMAGE=... .
ARG PYTHON_IMAGE=python:3.12-slim

# ---------- estágio 1: dependências num venv isolado ----------
FROM ${PYTHON_IMAGE} AS builder
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN python -m venv /venv
COPY requirements.txt /tmp/requirements.txt
RUN /venv/bin/pip install -r /tmp/requirements.txt

# ---------- estágio 2: runtime enxuto, usuário sem privilégios ----------
FROM ${PYTHON_IMAGE}
LABEL org.opencontainers.image.title="ponto" \
      org.opencontainers.image.description="Controle de jornada de trabalho self-hosted (FastAPI + SQLite + PWA)"
ENV PATH="/venv/bin:$PATH" \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DB_PATH=/data/ponto.db \
    TZ=America/Sao_Paulo
RUN useradd --uid 1000 --create-home --shell /usr/sbin/nologin app \
 && mkdir -p /data && chown app:app /data
COPY --from=builder /venv /venv
WORKDIR /srv
COPY app ./app
USER app
VOLUME ["/data"]
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=4)"
# --forwarded-allow-ips restrito às redes privadas usadas pelas bridges do
# Docker (RFC 1918): o único "próximo salto" confiável aqui é o Caddy, na
# mesma rede do compose. Um "*" faria o uvicorn confiar em X-Forwarded-For
# vindo de qualquer um, permitindo falsificar o IP de origem (ex.: para burlar
# o bloqueio de chaves erradas dos agentes, que é por IP).
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", \
     "--proxy-headers", "--forwarded-allow-ips", "172.16.0.0/12,10.0.0.0/8,192.168.0.0/16", \
     "--no-server-header"]
