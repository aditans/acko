# Integration Plan

## Backend
- Project folder: `backend/`
- Framework: Express 5 + TypeScript
- Run command: `npm --prefix backend run dev`
- Build command: `npm --prefix backend run build`
- Start command: `npm --prefix backend start`
- Port: `3001`
- Health endpoint: `GET /api/health`
- Health response: `{ status: 'healthy', services: {} }`
- Docker Compose: workspace-root `docker-compose.yml`

## Frontend
- Project folder: `frontend/`
- Framework: React 19 + Vite + TypeScript + Fluent UI v9
- Build command: `npm --prefix frontend run build`
- Dev command: `npm --prefix frontend run dev`
- API seam: `frontend/src/api/index.ts`
- Interface: `frontend/src/api/types.ts`
- Replace `mockClient` with a live `ApiClient` implementation while changing only `frontend/src/api/index.ts`.
- Delete mock: `frontend/src/api/mockClient.ts`
- Delete preview-state seam and switcher: `frontend/src/api/previewState.ts` and the DEV-only switcher in `frontend/src/App.tsx`
- Delete mock data concerns; no direct fixture imports outside `frontend/src/api/`.

## API Routes
| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | Health check and service status |

## Database
- None required.
- Create no migrations and seed no data.

## Shared Types
- Frontend currently owns standalone typed API contracts in `frontend/src/api/types.ts`.
- Add shared types only if integration conventions require them; no duplicate health contract is needed.

## Services
- Essential: Express health route
- Enhancement: AI adapter status boundary (`backend/src/services/ai-adapter.ts`)
- External Azure services: None

## Integration Requirements
1. Replace the mock API implementation behind `ApiClient` with live HTTP calls.
2. Point the live client to the Express API on port `3001`.
3. Preserve loading, error, and empty states.
4. Smoke-test `GET /api/health` and the frontend routes.
5. Create no database migrations or seed data.

## Integration Results
- Database migrations: not applicable; the approved project plan requires no database.
- Backend: build and tests passed; `GET /api/health` returned `200` with `{ "status": "healthy", "services": {} }`.
- Frontend: switched to a validated live API client; removed `src/api/mockClient.ts` and `src/api/previewState.ts`.
- End-to-end: frontend and backend ran together; browser UI rendered the live health response, and Vite proxied `/api/health` successfully. The overview, API status, and AI boundary routes loaded.
- Vite proxy is restricted to `/api/` so it does not intercept the `/api-status` frontend route.
