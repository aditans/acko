# Project Plan

**Status**: Integrated
**Created**: 2026-12-11
**Mode**: NEW
**Execution Mode**: auto

---

## 1. Project Overview

**Goal**: Build a small, independently testable TypeScript starter with a React web frontend and an Express API. The initial UI provides operational starter views and an API connection example, while keeping authentication and external AI/ML provider integration out of scope.

**App Type**: SPA + API

**API Login**: No

**Mode**: NEW

**Deployment Plan**: No deployment plan found

---

## 2. Backend - Express

| Component | Technology |
|-----------|-----------|
| **Language** | TypeScript |
| **Runtime** | Node |
| **Framework** | Express |
| **Package Manager** | npm |
| **Test Runner** | vitest |
| **Mocking Library** | vi.mock |
| **Test Command** | npm test |
| **Orchestration** | docker-compose |

---

## 3. Frontend - Web App

| Component | Technology |
|-----------|-----------|
| **Language** | TypeScript |
| **Framework** | React + Vite |
| **Package Manager** | npm |
| **Test Runner** | vitest |
| **Mocking Library** | vi.mock |
| **Test Command** | npm test |

---

## 4. Services Required

| Azure Service | Role in App | Environment Variable | Default Value (Local) | Classification |
|---------------|------------|---------------------|----------------------|----------------|
| None required | The starter runs locally without Azure-backed persistence or application services | N/A | N/A | Enhancement |

---

## 5. Prerequisites

### Run

| Tool | Service(s) | Installed | Version |
|------|------------|-----------|---------|
| Node.js | frontend, backend | ✅ | v24.13.1 |
| npm | frontend, backend | ✅ | 11.4.2 |
| Git | * | ✅ | git version 2.46.0.windows.1 |

### Debug

| Tool | Service(s) | Installed | Version |
|------|------------|-----------|---------|
| Chrome | frontend | ✅ | Detected at C:\Program Files\Google\Chrome\Application\chrome.exe |

---

## 6. Design System & UI

**Component Library**: Fluent UI v9
**Style Direction**: Quiet, operational console with warm paper surfaces, deep green actions, clear status color, restrained elevation, and dense but scan-friendly data regions.
**Typography**: Segoe UI Variable

### Color Palette

| Token | Hex | Usage |
|-------|-----|-------|
| `primary` | `#176B52` | Primary actions, active navigation, API health emphasis |
| `accent` | `#E79A3B` | AI boundary and warning accents, section highlights |
| `surface` | `#F4F1EA` | Warm workspace page background and raised panels |
| `text` | `#1F2925` | Headings, labels, and body text |
| `muted` | `#66736D` | Secondary values, timestamps, and helper text |
| `border` | `#D7DDD8` | Dividers, input borders, and card boundaries |

### Pages

| Page | Route | Purpose | Layout |
|------|-------|---------|--------|
| Overview | `/` | Summarize API readiness and starter usage | header, nav, sidebar, main, kpi-row, table |
| API Status | `/api-status` | Show health checks and sample API response behavior | header, nav, sidebar, main, table, actions |
| AI Boundary | `/ai-boundary` | Demonstrate the unconnected AI/ML integration boundary | header, nav, sidebar, main, split(form, card-list), actions |

### Sample Content

Overview — API starter:
| Metric | Value | Status |
|--------|-------|--------|
| API health | Healthy | Operational |
| Health endpoint | /api/health | 200 OK |
| Active provider | None configured | Standalone |

Overview — recent checks:
| Check | Endpoint | Result | Latency |
|-------|----------|--------|---------|
| Health probe | /api/health | 200 OK | 42 ms |
| Readiness validation | /api/health | 200 OK | 38 ms |
| Response contract | /api/health | Valid JSON | 45 ms |

API Status — endpoint:
| Method | Path | Description | Status |
|--------|------|-------------|--------|
| GET | /api/health | Service health and status | 200 OK |

AI Boundary — integration: Provider: Not configured · Model: Awaiting selection · Mode: Adapter only

---

## 7. Project Structure

```
acko/
├── .azure/
│   └── project-plan.md
├── frontend/
│   ├── package.json
│   ├── vite.config.ts
│   ├── index.html
│   └── src/
│       ├── api/client.ts
│       ├── components/
│       ├── pages/
│       │   ├── Overview.tsx
│       │   ├── ApiStatus.tsx
│       │   └── AiBoundary.tsx
│       └── test/
├── backend/
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── app.ts
│       ├── routes/
│       │   └── health.ts
│       ├── services/
│       │   └── ai-adapter.ts
│       └── test/
├── .env.example
├── .gitignore
└── package.json
```

---

## 8. Route Definitions

| # | Method | Path | Description | Request Body | Response Body | Status Codes |
|---|--------|------|-------------|-------------|--------------|-------------|
| 1 | GET | `/api/health` | Health check | — | `{ status, services }` | 200, 503 |
| 2 | GET | `/` | Frontend overview page | — | HTML | 200 |
| 3 | GET | `/api-status` | Frontend API status page | — | HTML | 200 |
| 4 | GET | `/ai-boundary` | Frontend AI adapter boundary page | — | HTML | 200 |

---

## 9. Next Steps

1. Run **azure-project-scaffold** to execute this plan
2. Run **azure-project-integrate** to wire the frontend to live data, smoke-test the backend, and create the migrations
3. Run **azure-debug-plan** → **azure-debug-generate** for Docker emulators and VS Code debugging
4. Run the **azure-deploy** agent when ready; it uses **azure-app-onboard** for architecture, cost estimation, IaC generation, provisioning, and health verification
