# Azure Debug Plan

> This plan is the source of truth for generating the
> VS Code debug setup in this workspace.
>
> **Status:** Implemented
> **Execution Mode:** Auto
> **Created:** 2026-12-11T12:02:01+05:30
> **Last Updated:** 2026-12-11T12:12:26+05:30
>
> <!-- Guided Mode (default) - hand-holds the user through review and approval before generating. -->
> <!-- Auto Mode (aka YOLO mode) — skips approval gates and runs generation unattended. -->

---

## Prerequisites

| Tool / Extension | Category | Service(s) | Installed | Version |
|------------------|----------|------------|-----------|---------|
| Node.js | Runtime | backend, frontend | ✅ | v24.13.1 |
| npm | Package manager | backend, frontend | ✅ | 11.4.2 |
| Git | Version control | * | ✅ | 2.46.0.windows.1 |
| Chrome | Browser | frontend | ✅ | 158.0.8127.108 |
| Docker | Container runtime | backend | ❓ | — |
| Docker Compose | Compose provider | backend | ❓ | — |

> ⚠️ **Action required:** Docker and Docker Compose were not confirmed on PATH. Install/start a compatible container runtime and recheck before using the existing Compose-based backend workflow. The app has no Azure dependencies, so no emulator containers are required for its current API or frontend.

---

## Debug Configurations

Each checked row below produces a VS Code debug configuration in `.vscode/launch.json`.

| Generate | Debug Config Name | Service Label | Service Root | Project Type | Runtime | Version | Azure Dependencies |
|----------|--------------------|---------------|--------------|--------------|---------|---------|---------------------|
| [x] | Acko API (debug) | Acko API | ./backend | container-app | node-ts | 24.13.1 | — |
| [x] | Acko Frontend (debug) | Acko Frontend | ./frontend | frontend-spa | node-ts | 24.13.1 | — |
| [x] | Debug All Services | Debug All Services | — | *Compound Config* | — | — | — |

<details>
<summary>ℹ️ Project Type Descriptions</summary>

| Project Type | Description |
|-------------|-------------|
| container-app | Express API packaged as a Docker container and orchestrated by the workspace Compose file |
| frontend-spa | React single-page application served by Vite and debugged in a browser |

</details>

> ℹ️ **Proxy detected:** The frontend Vite configuration proxies `/api/` to the Acko API on port 3001. The compound configuration must start the backend before the frontend.

---

## Orchestrator

| Orchestrator | Container Runtime | Compose Command | Description |
|-------------|-------------------|-----------------|-------------|
| Docker Compose | Docker | `docker compose` | Existing workspace Compose workflow; Docker and Compose were not confirmed on this machine. |

---

## Emulators

| Dependent Service | Emulator | Purpose |
|-------------------|----------|---------|
| — | None | No Azure services or datastore dependencies are present; local development needs no emulators. |

---

## Architecture Diagram

The React/Vite frontend proxies API requests to the local Express backend; no Azure services or emulators are involved.

```mermaid
graph LR
    FE["Acko Frontend<br/>Vite :5173"] -->|"/api/ proxy"| API["Acko API<br/>Express :3001"]
```

## API Test Collections

| Generate | Service | Description |
|----------|---------|-------------|
| [x] | Acko API | <details><summary>HTTP Endpoints (1)</summary><br>GET /api/health<br></details> |

### GET /api/health `http-health`

---

## Convenience Scripts

| Generate | Script | Registered In | Description |
|----------|--------|---------------|-------------|

## Debug Configuration Checklist

✅ Acko API (debug) — `Acko API listening on http://localhost:3001`; `/api/health` returned HTTP 200; Node Inspector responded on port 9229; `backend/dist/app.js.map` exists.
✅ Acko Frontend (debug) — Vite ready at `http://localhost:5173`; `/` returned HTTP 200.
✅ Debug All Services — clean compound startup launched the API before Vite with one listener per service; frontend `/api/health` proxy returned HTTP 200.

> ✅ Final teardown — API, Vite, TypeScript watcher, and task shells stopped; ports 3001, 5173, and 9229 are free.
> ⚠️ LIMITED SUPPORT: Project type "container-app" has no dedicated generation reference; API launch/task wiring is best-effort.
> Docker was unavailable; the plan requires no emulators, so the existing `docker-compose.yml` was not changed or used.
> VS Code debugger attachment/browser launch was not exercised; task startup, inspector reachability, API/HTTP behavior, and configuration references were validated.
