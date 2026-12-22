FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    SERVE_STATIC=1 \
    HOST=0.0.0.0 \
    PORT=8080 \
    COOKIE_SECURE=0 \
    COOKIE_PATH=/ \
    CLASSIC_URL=/app/

RUN useradd --system --create-home --shell /usr/sbin/nologin groovefold \
    && mkdir -p /data && chown groovefold:groovefold /data

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY server.py .
COPY public ./public

USER groovefold

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:' + __import__('os').getenv('PORT', '8080') + '/healthz', timeout=3)"

CMD ["python", "-BI", "server.py"]
