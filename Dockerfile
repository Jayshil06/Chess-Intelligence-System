# Engine, web app, and API in one image: docker build -t chess-intelligence . && docker run -p 8000:8000 -v chess-data:/data chess-intelligence

# Build and runtime share one base so the engine links against the same glibc and libstdc++
FROM python:3.12-slim-trixie AS engine
RUN apt-get update && apt-get install -y --no-install-recommends g++ cmake ninja-build && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY CMakeLists.txt .
COPY engine engine
RUN cmake -B build -G Ninja -DCMAKE_BUILD_TYPE=Release -DBUILD_TESTING=OFF && cmake --build build --target chess_engine

FROM node:22-slim AS web
WORKDIR /src/dashboard
COPY dashboard/package.json dashboard/package-lock.json ./
RUN npm ci
COPY dashboard .
RUN npm run build

FROM python:3.12-slim-trixie
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    CHESS_ENGINE=/app/bin/chess_engine CHESS_DB=/data/games.sqlite3
WORKDIR /app
COPY api/pyproject.toml api/
COPY api/app api/app
# Editable install keeps app/ under /app, where the API looks for dashboard/dist
RUN pip install --no-cache-dir -e ./api
COPY --from=engine /src/build/engine/chess_engine bin/chess_engine
COPY --from=web /src/dashboard/dist dashboard/dist
RUN useradd --system --no-create-home app && mkdir /data && chown app /data
USER app
VOLUME /data
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=20s --start-period=10s \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=18)"
# One worker: the engine process and game store live in the API process
WORKDIR /app/api
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
