<div align="center">

<img src="frontend/public/logo-icon.png" alt="SkyCode Online IDE" width="96" height="96" />

# SkyCode — Online Cloud IDE

**Code, run, and iterate directly from your browser with zero setup.**

[![Live Demo](https://img.shields.io/badge/Live%20Demo-skycode.vercel.app-FFD93D?style=flat-square&logo=vercel&logoColor=000000&labelColor=000000)](https://skycode.vercel.app)
[![React](https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=000000&labelColor=1A1A1A)](https://react.dev/)
[![Node.js](https://img.shields.io/badge/Express-Node.js-6BCB77?style=flat-square&logo=node.js&logoColor=000000&labelColor=1A1A1A)](https://nodejs.org/)
[![MongoDB](https://img.shields.io/badge/MongoDB-Persistence-47A248?style=flat-square&logo=mongodb&logoColor=FFFFFF&labelColor=1A1A1A)](https://www.mongodb.com/)
[![Docker](https://img.shields.io/badge/Docker-Sandboxed-2496ED?style=flat-square&logo=docker&logoColor=FFFFFF&labelColor=1A1A1A)](https://www.docker.com/)

</div>

---

## Overview

**SkyCode** is a full-stack cloud IDE built with a bold **Neo-Brutalist** design system and an ultra-responsive workspace engineered for instant coding and real-time execution. It pairs a VS Code-powered **Monaco Editor** with a live **WebSocket interactive terminal**, automated dependency management, and persistent cloud storage.

---

## Key Features

- **Instant Workspace & Code Preloading** — Dashboard prefetching, in-memory/local caching, and a Service Worker (`Cache-First` + `Stale-While-Revalidate`) load your files, code, and Monaco models behind the scenes so your workspace is ready with zero lag.
- **Monaco Code Editor** — Syntax highlighting, custom light/dark theming, code snippets, multi-file tab switching (`Ctrl/Cmd + S` to save, `Ctrl/Cmd + Enter` to run), and responsive typography scaling.
- **Real-Time Interactive Terminal** — Persistent WebSocket channel (`/ws/terminal`) with live `stdout`/`stderr` streaming batched at 60fps, interactive `stdin` input, and automatic HTTP fallback.
- **Multi-Language Runtime Support** — First-class execution for **Python**, **JavaScript (Node.js)**, **C (`gcc`)**, **C++ (`g++`)**, and **Java (`javac` / OpenJDK)**.
- **Smart Dependency Auto-Install & Caching** — Automatically detects missing Python (`pip`) and Node.js (`npm`) imports, installs them on demand, and persists cached packages in MongoDB (`PackageStore`) for fast subsequent runs.
- **Full File Explorer & Project Management** — Create, rename, delete, upload, search across files, bundle project downloads (`.zip`), and track execution history.
- **Sandboxed Execution Limits** — Isolated per-execution snapshots with optional Docker container isolation and configurable CPU, memory, and timeout limits.

---

## Architecture

```mermaid
flowchart LR
    U["Browser (React + Monaco + Service Worker)"] -->|HTTPS / Edge Cache| V["Vercel Frontend"]
    U -->|REST API| B["Express API Server"]
    U -->|WebSocket /ws/terminal| W["Interactive Runner"]
    W -->|Isolated Snapshot / Docker| R["Python · Node.js · C · C++ · Java"]
    B --> M[("MongoDB")]
    W -->|Package Cache & Logs| M
```

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 18, Vite 6, Tailwind CSS, React Router, Monaco Editor (`@monaco-editor/react`), Lucide Icons, Service Worker |
| **Backend** | Node.js (ESM), Express, WebSockets (`ws`), Helmet, CORS, Compression, Zod, Multer, Archiver |
| **Database** | MongoDB & Mongoose (`User`, `Project`, `FileEntry`, `Execution`, `PackageStore`) |
| **Execution** | Interactive child-process runner & Docker container isolation (`python3`, `node`, `gcc`, `g++`, `javac`/`java`) |
| **Deployment** | Vercel (Frontend + Edge Rewrites), Render (Backend API + WebSockets), Docker Compose |

---

## Project Structure

```text
skycode/
├── frontend/                  # React + Vite + Tailwind + Monaco UI
│   ├── public/                # Static assets, local WOFF2 font, Service Worker (sw.js)
│   └── src/
│       ├── api/               # Axios API client & endpoint wrappers
│       ├── components/        # Editor, Explorer, Terminal, BottomPanel, AppShell, Sidebar
│       ├── context/           # AuthContext with session persistence & keep-alive
│       ├── pages/             # AuthPage, DashboardPage, WorkspacePage
│       └── utils/             # Workspace cache/prefetcher, language detection, tree helpers
├── backend/                   # Express API + WebSocket terminal server
│   └── src/
│       ├── config/            # Environment validation & MongoDB connection
│       ├── controllers/       # Auth, Project, and Execution HTTP handlers
│       ├── models/            # Mongoose schemas
│       ├── routes/            # /api/auth, /api/projects, /api/executions
│       ├── services/          # terminalSocket, interactiveRunner, dockerRunner, projectService
│       └── utils/             # Python/Node auto-installers, Java JDK setup, archive & fs helpers
├── docker/                    # Runtime Docker assets
├── scripts/                   # Monorepo development runner (scripts/dev.mjs)
├── docker-compose.yml         # Multi-container orchestration
├── render.yaml                # Render backend deployment config
└── vercel.json                # Vercel routing & edge cache headers
```

---

## Quick Start (Local Development)

### Prerequisites
- **Node.js** `>= 18`
- **MongoDB** (local instance or MongoDB Atlas URI)
- Language runtimes installed in `PATH` as needed (`python3`, `gcc`, `g++`, `javac`/`java`), or **Docker**

### 1. Clone & Install
```bash
git clone https://github.com/ikash07/SkyCode.git
cd SkyCode
npm install
```

### 2. Configure Environment
Copy the example environment files and update values as needed:
```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

#### Backend (`backend/.env`)
| Variable | Default / Example | Description |
| :--- | :--- | :--- |
| `PORT` | `4000` | Backend HTTP & WebSocket server port |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/online_ide` | MongoDB connection string |
| `JWT_SECRET` | `change-me-in-production` | Secret key used to sign JWT tokens |
| `JWT_EXPIRES_IN` | `7d` | JWT session expiration window |
| `CLIENT_ORIGIN` | `http://localhost:5173` | Allowed CORS frontend origin |
| `DOCKER_EXECUTION_TIMEOUT_SECONDS` | `12` | Max execution time per run |
| `DOCKER_EXECUTION_MEMORY_MB` | `512` | Memory limit for container runs |
| `DOCKER_EXECUTION_CPU_QUOTA` | `1.0` | CPU quota for container runs |

#### Frontend (`frontend/.env`)
| Variable | Default | Description |
| :--- | :--- | :--- |
| `VITE_API_BASE_URL` | `http://localhost:4000/api` | Backend API base URL |

### 3. Run Locally
```bash
npm run dev
```
- **Frontend**: `http://localhost:5173`
- **Backend API & WS**: `http://localhost:4000`

---

## Scripts

| Command | Scope | Description |
| :--- | :--- | :--- |
| `npm run dev` | Monorepo | Starts both frontend and backend concurrently via `scripts/dev.mjs` |
| `npm run dev:frontend` | Frontend | Starts Vite dev server |
| `npm run dev:backend` | Backend | Starts Express server with `node --watch` |
| `npm run build` | Workspaces | Builds frontend production bundle and checks backend entry |
| `npm --prefix frontend run build` | Frontend | Builds optimized static assets into `frontend/dist` |

---

## Deployment

- **Frontend (`Vercel`)** — Configured via `frontend/vercel.json` / `vercel.json` with immutable edge caching for hashed bundles and fonts, plus `/api/*` rewrites to the backend.
- **Backend (`Render` / `Docker`)** — Configured via `render.yaml` and `docker-compose.yml`. When deploying with Docker sandboxing enabled, mount `/var/run/docker.sock` so the runner can launch isolated execution containers.

---

<div align="center">
  <sub>Built with <b>SkyCode</b> — Code · Create · Deploy</sub>
</div>
