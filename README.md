# ♟️ Chess Intelligence System

[![C++23](https://img.shields.io/badge/C%2B%2B-23-blue.svg?style=flat-square&logo=c%2B%2B)](https://en.cppreference.com/w/cpp/23)
[![CMake](https://img.shields.io/badge/CMake-3.25%2B-064F8C.svg?style=flat-square&logo=cmake)](https://cmake.org/)
[![CI](https://github.com/Jayshil06/Chess-Intelligence-System/actions/workflows/ci.yml/badge.svg)](https://github.com/Jayshil06/Chess-Intelligence-System/actions/workflows/ci.yml)
[![Tests](https://img.shields.io/badge/Tests-198%20Passing-brightgreen.svg?style=flat-square)](./.github/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](./LICENSE)

A chess intelligence platform built around a **perft-verified C++23 bitboard engine** that speaks UCI.
The engine, the Python platform (PGN ingestion, features, analytics, classical ML baselines,
self-play/Elo/SPRT, and an NNUE training pipeline with C++ inference), a FastAPI service, and a web app for
playing and analysing games against the engine are implemented and tested (see the [roadmap](#️-implementation-roadmap)).

---

## 🏛️ Architecture

```text
                               CHESS INTELLIGENCE SYSTEM
                                          |
                     +--------------------+--------------------+
                     |                                         |
                     v                                         v
         C++ ENGINE CORE  [built]                  PYTHON PLATFORM  [built]
                     |                                         |
             +-------+--------+                    +-----------+-----------+
             |       |        |                    |           |           |
           Board   Search    UCI                 Data       Analytics      ML
             |       |        |                Pipeline       |           |
             |       |        |               [built]      [built]       [built]
         Bitboard   PVS      Engine               PGN        EDA        PyTorch
         Mailbox    TT       Thread             Features    Stats        NNUE
             |       |        |                    |           |           |
             +-------+--------+                    +-----------+-----------+
                     |                                         |
                     +------------------+----------------------+
                                        |
                                        v
                             SELF-PLAY / ELO  [built]
                                        |
                                        v
                             FASTAPI SERVICE  [built]
                                        |
                                        v
                          REACT / TYPESCRIPT UI  [built]
```

### ✅ Built: C++ Engine Core (`engine/`)
- 64-bit bitboards with a mailbox for O(1) piece lookup; copy-free legality checks.
- Slider attacks from PEXT-indexed tables (BMI2) or fancy magic bitboards, validated bit-for-bit against a ray-scan reference.
- Legal move generation verified by perft on the five standard positions (CI gate).
- Principal Variation Search with iterative deepening, quiescence search with delta pruning, check extension, and a Zobrist-keyed transposition table.
- Move ordering: TT move, MVV-LVA captures, killer moves, and history heuristic.
- Draw detection: threefold repetition, fifty-move rule, and insufficient material.
- Tapered material + piece-square evaluation, updated incrementally on every move.
- Optional NNUE evaluation (768 inputs per side, 2x128, 32, 1) loaded with `setoption name EvalFile`. The int16 first layer is updated incrementally and exactly on every move; the classical evaluation stays the default.
- UCI protocol with a threaded, interruptible search, clock-based time management, and `bench`/`perft` commands.

### ✅ Built: Python Data Platform (`python/`)
- **`chess_data`**: streaming PGN ingestion (plain, `.gz`, `.bz2`, `.zst`) at constant memory. Rejects games with illegal moves, variants, missing results, or players below an Elo floor, and writes one Parquet row per position. `chess-label` adds engine evaluations as training targets, using several engine processes in parallel.
- **`features`**: deterministic features per position (material, bishop pair, mobility, centre control, doubled/isolated/passed pawns, king shield and king-zone attacks, phase), streamed Parquet to Parquet.
- **`selfplay`**: UCI engine matches with paired openings and real clocks (time forfeits and illegal moves are scored). Reports Elo with a 95% confidence interval and stops early on an SPRT decision.
- **`analytics`**: DuckDB reports for opening results, Elo calibration (actual vs expected score), player tendencies, and feature/result correlation, plus engine-based blunder detection by centipawn loss.
- **`models`**: result-prediction baselines (constant, ridge regression, random forest, MLP, XGBoost) trained on a game-grouped split so positions from one game never leak across train and test. `chess-nnue` trains the NNUE in PyTorch, reports loss against constant and material baselines, and exports the quantized network file the engine loads.
- **`experiments`**: every training run is recorded as JSON with parameters, metrics, git commit, and Python version.

### ✅ Built: FastAPI Service (`api/`)
- Games against the engine: create (either colour, 8 strength levels, optional starting FEN), move, undo, resign, and PGN export. Every move is validated server-side.
- Position analysis: evaluation, best move, and principal variation, capped at 5 s; at most two analyses run or wait at once (others get 429), so games never queue far behind them.
- Games are saved to SQLite (`CHESS_DB`, default `data/games.sqlite3`) on every move, so they survive restarts. Game ids are random, so nobody can guess another player's game. Each client can start 30 games per 10 minutes (then 429), and games without a single player move are deleted after a day, so scripts cannot fill the store.
- One shared UCI engine process, restarted automatically if it crashes or hangs; also serves the built web app, so a single command runs everything. Changes to a game are serialized, so an undo cannot race the engine's reply.
- Interactive API documentation at `/docs` (Swagger UI) and `/redoc`, with tags, examples, and error responses; `/api/health` also pings the engine.

### ✅ Built: Web App (`dashboard/`)
React + TypeScript (Vite) with five pages:
- **Play**: pick a side and one of eight levels, then drag or click to move with legal-move hints and a promotion picker. Player bars show captured pieces and material lead; also an evaluation bar, move sounds (mutable), browsing earlier moves with the move list or arrow keys, hint, undo, resign with confirmation, flip, and PGN copy. A result card offers rematch, new game, or review. Each game has its own URL.
- **Analysis**: free board for both sides, FEN loading, live engine evaluation with best-move arrow and main line, and "play from here".
- **Games**: the games played in this browser, with their win/loss/draw result; replay move by move (buttons or arrow keys) and download PGN.
- **Engine** and **Home**: engine status, strength levels, and how the engine works.

### 🗓️ Not done yet
- **NNUE at equal time**: a network trained on 2.4M Lichess positions evaluates better than the classical evaluation (+66 Elo at equal depth, SPRT accepted), but its float inference searches about 5.6x fewer nodes per second, so at equal time it is still about 186 Elo weaker. Closing the gap needs SIMD int8 inference in the engine; the classical evaluation stays the default until then.

---

## 📂 Repository Structure

```text
Chess-Intelligence-System/
├── CMakeLists.txt           # Root CMake configuration
├── Dockerfile               # Production image: engine + web app + API
├── docker-compose.yml       # App + Caddy (automatic HTTPS); Caddyfile configures the proxy
├── render.yaml              # Render Blueprint: one-click hosted deployment of the Dockerfile
├── .github/workflows/ci.yml # CI: engine + perft gate, Python + API tests, web app build, ASan/UBSan, Docker E2E
│
├── engine/                  # C++23 chess engine  [built]
│   ├── CMakeLists.txt       # chess_core library, chess_engine, chess_bench, chess_tests
│   ├── include/             # board/, move/, search/, evaluation/, protocol/
│   ├── src/                 # Implementations; main.cpp is the UCI entry point
│   ├── bench/               # chess_bench: perft gate, movegen and search benchmarks
│   └── tests/               # GoogleTest suite: unit/, perft/, search/
│
├── python/                  # chess_data, features, analytics, models, experiments, selfplay [built]
├── api/                     # FastAPI service: games, analysis, serves the web app  [built]
└── dashboard/               # React + TypeScript web app (Vite); e2e/ browser suite  [built]
```

---

## 🚀 Getting Started

### Prerequisites
- **C++ Compiler**: C++23 compliant (GCC 14+, Clang 17+, or MSVC 2022+)
- **Build System**: CMake 3.25+ and Ninja
- **Python**: 3.12+ (data platform and API)
- **Node.js**: 24+ (web app)

### Quick Start: Play in the Browser
Run these one line at a time from the repository root. They work in Windows PowerShell and in bash; only the
line that activates the virtual environment differs.
```bash
cmake -B build_release -G Ninja        # configure the engine build (first time only)
cmake --build build_release            # build the engine
python -m venv .venv                   # first time only
.venv\Scripts\Activate.ps1             # Windows PowerShell; macOS/Linux: source .venv/bin/activate
pip install -e api
cd dashboard
npm ci
npm run build                          # build the web app
cd ../api
uvicorn app.main:app --port 8000       # open http://127.0.0.1:8000, Ctrl+C to stop
```
Windows PowerShell 5.1 does not support `&&`, so the commands are on separate lines. If PowerShell refuses to run
`Activate.ps1`, allow local scripts once with `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

The API finds the engine in `build_release/` automatically; set `CHESS_ENGINE=/path/to/chess_engine` to use
another binary, and `CHESS_EVALFILE=net.nnue` to play with an NNUE network. For UI development, run
`npm run dev` in `dashboard/` (it proxies `/api` to port 8000) alongside uvicorn.

### Run with Docker (production)
```bash
docker build -t chess-intelligence .
docker run -d -p 8000:8000 -v chess-data:/data --restart unless-stopped chess-intelligence
```
The image builds the engine and web app, runs as a non-root user, keeps games in the `/data` volume, and has a
health check. Run a single container (one worker): the engine process and game store live in the API process.

For a public server, point a domain's DNS at it, open ports 80 and 443, and run:
```bash
DOMAIN=chess.example.com docker compose up -d --build
```
Caddy obtains and renews the TLS certificate, redirects HTTP to HTTPS, compresses responses, and adds security
headers. Without `DOMAIN` it serves `https://localhost` with a local certificate.

### Deploy to Render (no server to manage)
[`render.yaml`](render.yaml) is a Render Blueprint: in the Render dashboard choose **New > Blueprint**, connect
this repository, and apply. Render builds the Dockerfile and serves the app over HTTPS at
`https://chess-intelligence.onrender.com` (or a similar free subdomain). On the free plan the service sleeps when idle
and games are lost on restart; add a disk at `/data` on a paid plan to keep them.

### End-to-end tests
With the app running, `npm run e2e` in `dashboard/` plays through the whole app in your installed Chrome (new game,
click and drag moves, hint, undo, resign, promotion, analysis, rematch, replay, PGN, API docs, and a phone viewport).
Set `E2E_URL` for another server; CI runs it against the Docker image.

### Building and Testing the C++ Engine

#### 1. Configure and Build
```bash
cmake -B build_release -G Ninja            # Release is the default build type
cmake --build build_release

# Optional: optimize for this machine (enables PEXT slider lookups on BMI2 CPUs)
cmake -B build_native -G Ninja -DCHESS_NATIVE=ON
```
GoogleTest is downloaded over verified TLS and pinned by SHA-256. Behind a TLS-intercepting proxy,
point CMake at your CA bundle with `-DCMAKE_CA_FILE=/path/to/ca.pem`; do not disable verification.

#### 2. Run the Test Suite (127 Tests)
```bash
ctest --test-dir build_release --output-on-failure
```

#### 3. Run the Engine (UCI)
The binary speaks UCI on stdin/stdout, so it can be loaded into any UCI GUI (Arena, Cute Chess, BanksiaGUI).
```bash
./build_release/engine/chess_engine
uci
position startpos moves e2e4 e7e5
go movetime 1000        # also: depth N, nodes N, wtime/btime/winc/binc/movestogo, infinite
```
Extra commands: `d` (print FEN), `eval` (static evaluation), `perft <depth>` (move-by-move node counts),
`bench [depth]`, `setoption name Hash value <MB>`, and `setoption name EvalFile value <file.nnue>`
(`<empty>` switches back to the classical evaluation).

#### 4. Benchmark and Perft Gate
```bash
./build_release/engine/chess_bench            # exits non-zero if any perft count is wrong
./build_release/engine/chess_engine bench     # deterministic search node signature
```
Measured before/after numbers are recorded in [`engine/bench/BASELINE.md`](engine/bench/BASELINE.md).

### Python Data Platform

```bash
python -m venv .venv                                    # skip if you created it in Quick Start
.venv\Scripts\Activate.ps1                              # Windows PowerShell; macOS/Linux: source .venv/bin/activate
pip install -e "python[dev,zstd]"
pip install torch                                       # only needed for NNUE training
python python/run_tests.py                              # match tests use the engine if it is built

chess-ingest games.pgn.zst positions.parquet --min-elo 2000 --skip-plies 8
chess-features positions.parquet features.parquet
chess-match ./new_engine ./base_engine --games 400 --tc 10+0.1 --sprt 0 5 --pgn match.pgn
chess-analytics positions.parquet --features features.parquet
chess-blunders games.pgn ./build_release/engine/chess_engine --depth 8 --threshold 200
chess-train features.parquet                            # records a run in experiments/runs/

# NNUE: label positions with the engine, train, then load the network into the engine
chess-label positions.parquet labelled.parquet ./build_release/engine/chess_engine --depth 4 --workers 12
chess-nnue labelled.parquet net.nnue --epochs 20
chess-match ./build_release/engine/chess_engine ./build_release/engine/chess_engine \
    --option1 EvalFile=net.nnue --games 400 --depth 5 --sprt 0 10    # evaluation quality; use --tc for playing strength
```
Ingestion runs at roughly 440 games/s, feature extraction at roughly 11K positions/s on one core, and depth-4
labelling at roughly 500 positions/s with 12 engine processes.

**Measured NNUE run** (Lichess standard rated games, January 2013: 121,332 games, every 3rd position after ply 8,
2,437,039 positions labelled at depth 4, 20 epochs, 768→2×128→32→1):

| Check | Result |
|---|---|
| Validation loss (win probability MSE) | 0.0083, vs 0.0128 for material alone and 0.0451 for a constant |
| Equal depth (depth 5), NNUE vs classical | +41 =115 −10, **+66 Elo [+37, +95]**, SPRT H1 after 166 games |
| Equal time (1 s + 0.02 s), NNUE vs classical | +10 =29 −57, −186 Elo [−255, −128], SPRT H0 after 96 games |
| Search speed (`bench 7`) | 1.92M nps with NNUE, 10.7M nps classical |

---

## 🗺️ Implementation Roadmap

- [x] **Steps 1–6 — Board & State Foundation**: Multi-language workspace, C++23 build, square mapping, bitboards, position state, and FEN parsing.
- [x] **Steps 7–10 — Attack Tables & Move Encoding**: King/Knight/Pawn/Sliding attack generation and compact 32-bit Move encoding.
- [x] **Steps 11–16 — Movegen, State Transitions & Perft Hard Gate**: Legal move filtering, castling/EP state, make/unmake, Zobrist hashing, and verified Perft test suite.
- [x] **Steps 17–20 — Evaluation & Search Core**: Classical material/PST evaluation, Negamax, Alpha-Beta pruning, Quiescence, and Iterative Deepening.
- [x] **Steps 21–25 — Search Optimizations & UCI Protocol**: Transposition Table, move ordering heuristics, UCI protocol handler, and engine benchmarks.
- [ ] **Steps 26–34 — Python Data Platform, ML Baselines & PyTorch NNUE**: PGN pipeline, feature engineering, analytics, ML baselines, and NNUE training.
  - [x] PGN ingestion pipeline, feature engineering, and self-play/Elo/SPRT harness (moved ahead of ML so every engine change can be measured)
  - [x] Analytics (openings, Elo calibration, players, blunders), classical ML baselines, experiment tracking
  - [x] Engine-labelled data, PyTorch NNUE training, and C++ NNUE inference in the engine
  - [x] Train a network on a large dataset (2.4M positions from 121K Lichess games) and confirm by SPRT that it evaluates better than the classical evaluation (+66 Elo at equal depth)
  - [ ] Make NNUE inference fast enough (SIMD int8) to beat the classical evaluation at equal time as well (currently about −186 Elo)
- [ ] **Steps 35–38 — FastAPI Service, React Dashboard & Portfolio Release**: Web microservice, interactive UI, self-play ELO evaluation, and portfolio release.
  - [x] FastAPI service for games and analysis, with tests against the real engine
  - [x] Multi-page web app to play, analyse, and replay games against the engine
  - [x] Self-play Elo/SPRT harness (built earlier, in Steps 26–34)
  - [x] Persist games in SQLite so they survive API restarts
  - [x] Production stack: Docker image with health check, HTTPS reverse proxy (Caddy), Swagger API docs, and a browser end-to-end suite in CI
  - [ ] Portfolio release: deploy to a host (needs a server and domain) and publish a strength-tested build

---

## 🤝 Contributing

Open-source contributors are warmly welcomed! Whether it's optimization, bug fixes, algorithmic improvements, or documentation enhancements:

1. **Fork the Project**
2. **Create your Feature Branch** (`git checkout -b feat/AmazingFeature`)
3. **Commit your Changes** (`git commit -m 'feat: add some AmazingFeature'`)
4. **Push to the Branch** (`git push origin feat/AmazingFeature`)
5. **Open a Pull Request** against `main`

`main` is protected: changes land only through a pull request with one approving review and passing CI.

---

## 📜 License

This project is licensed under the [MIT License](LICENSE).

---

## 👨‍💻 Author

Developed by **Jayshil**.
