FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

# Decision В-8.1: inspection videos are checked (ffprobe) and compressed (ffmpeg) on the server.
# Decision П-1: the PDF of a signed document is laid out on the server (Pango, HarfBuzz) with the
# Noto fonts: Thai included, and the names of clients in Chinese, Japanese or Korean.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
    libpango-1.0-0 libpangoft2-1.0-0 libharfbuzz-subset0 fontconfig fonts-noto-core fonts-noto-cjk \
    && fc-cache -f && rm -rf /var/lib/apt/lists/*

COPY requirements.txt requirements-dev.txt requirements.lock ./
RUN pip install -r requirements-dev.txt -c requirements.lock

COPY . .

EXPOSE 8000
CMD ["python", "manage.py", "runserver", "0.0.0.0:8000"]
