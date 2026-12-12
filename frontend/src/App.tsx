import { useEffect, useState } from 'react'
import { NavLink, Navigate, Route, Routes } from 'react-router-dom'
import {
  Avatar,
  Button,
  Card,
  FluentProvider,
  Field,
  Input,
  MessageBar,
  Select,
  Skeleton,
  SkeletonItem,
  Tab,
  TabList,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
  Toolbar,
  ToolbarButton,
  createLightTheme,
  type BrandVariants,
} from '@fluentui/react-components'
import {
  ArrowClockwiseRegular,
  CopyRegular,
  GridRegular,
  HeartPulseRegular,
  SaveRegular,
  ShieldTaskRegular,
  TextAlignLeftRegular,
} from '@fluentui/react-icons'
import { api } from './api'
import type { HealthCheck } from './api/types'
import './App.css'

const brandRamp: BrandVariants = {
  10: '#10251d', 20: '#173628', 30: '#1e4936', 40: '#215740',
  50: '#176b52', 60: '#24795e', 70: '#39896f', 80: '#579c84',
  90: '#78b09c', 100: '#96c1b1', 110: '#b1cfc2', 120: '#c9ddd4',
  130: '#dce9e3', 140: '#edf4f0', 150: '#f7faf8', 160: '#ffffff',
}

const appTheme = createLightTheme(brandRamp)

function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <FluentProvider theme={appTheme}>
      <div className="app-shell">
        <header className="app-header">
          <div className="brand"><span className="brand-mark">A</span><strong>Acko Starter</strong></div>
          <Toolbar aria-label="Application actions">
            <span className="runtime-label">Express + React</span>
            <Avatar name="Acko Studio" size={32} />
          </Toolbar>
        </header>
        <TabList className="top-nav" appearance="subtle">
          <NavLink to="/"><Tab icon={<GridRegular />} value="overview">Overview</Tab></NavLink>
          <NavLink to="/api-status"><Tab icon={<HeartPulseRegular />} value="status">API Status</Tab></NavLink>
          <NavLink to="/ai-boundary"><Tab icon={<ShieldTaskRegular />} value="boundary">AI Boundary</Tab></NavLink>
        </TabList>
        <div className="workspace">
          <aside className="sidebar">
            <span className="sidebar-label">Workspace</span>
            <NavLink className="sidebar-link" to="/"><GridRegular /> Overview</NavLink>
            <NavLink className="sidebar-link" to="/api-status"><HeartPulseRegular /> API Status</NavLink>
            <NavLink className="sidebar-link" to="/ai-boundary"><ShieldTaskRegular /> AI Boundary</NavLink>
            <span className="sidebar-label">Environment</span>
            <span className="sidebar-link"><TextAlignLeftRegular /> Local</span>
          </aside>
          <main className="main-content">{children}</main>
        </div>
      </div>
    </FluentProvider>
  )
}

function PageTitle({ title, icon, status }: { title: string; icon: React.ReactNode; status?: string }) {
  return (
    <div className="page-title">
      <div className="page-title-name">{icon}<h1>{title}</h1></div>
      {status && <span className="status-pill">{status}</span>}
    </div>
  )
}

function LoadingRows() {
  return <Card className="loading-card"><Skeleton><SkeletonItem size={16} /></Skeleton></Card>
}

function ErrorState({ message, retry }: { message: string; retry: () => void }) {
  return (
    <MessageBar intent="error">
      {message} <Button size="small" onClick={retry}>Retry</Button>
    </MessageBar>
  )
}

function OverviewPage() {
  const [checks, setChecks] = useState<HealthCheck[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = async () => {
    setLoading(true)
    setError(null)
    try {
      setChecks(await api.listHealthChecks())
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to load runtime probes')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void load() }, [])

  const healthCheck = checks[0]
  const isHealthy = healthCheck?.result.startsWith('2') ?? false

  return (
    <>
      <PageTitle title="Overview" icon={<GridRegular />} status={loading ? 'Checking' : error ? 'Unavailable' : isHealthy ? 'Healthy' : 'Degraded'} />
      {loading ? <LoadingRows /> : error ? <ErrorState message={error} retry={load} /> : null}
      <div className="kpi-row">
        <Card><span className="kpi-label">API health</span><strong>{loading ? 'Checking' : error ? 'Unavailable' : isHealthy ? 'Healthy' : 'Degraded'}</strong><span className="kpi-meta">{healthCheck?.result ?? 'Live status'}</span></Card>
        <Card><span className="kpi-label">Health endpoint</span><strong>/api/health</strong><span className="kpi-meta">{healthCheck ? `${healthCheck.latency} ms` : 'Live request'}</span></Card>
        <Card><span className="kpi-label">Active provider</span><strong>None configured</strong><span className="kpi-meta">Standalone</span></Card>
      </div>
      <PageTitle title="Runtime probes" icon={<HeartPulseRegular />} />
      {!loading && !error && checks.length === 0 ? (
        <Card className="empty-state"><strong>No runtime probes</strong><span>Run the local health check to populate this table.</span><Button appearance="primary">Run health check</Button></Card>
      ) : !loading && !error ? (
        <div className="table-wrap">
          <Table>
            <TableHeader><TableRow><TableHeaderCell>Probe</TableHeaderCell><TableHeaderCell>Endpoint</TableHeaderCell><TableHeaderCell>Status</TableHeaderCell><TableHeaderCell>Latency</TableHeaderCell></TableRow></TableHeader>
            <TableBody>{checks.map((check) => <TableRow key={check.check}><TableCell>{check.check}</TableCell><TableCell><code>{check.endpoint}</code></TableCell><TableCell><span className="status-pill">{check.result}</span></TableCell><TableCell>{check.latency} ms</TableCell></TableRow>)}</TableBody>
          </Table>
        </div>
      ) : null}
      <footer className="app-footer">Express TypeScript API + React TypeScript starter · Fluent UI v9</footer>
    </>
  )
}

function ApiStatusPage() {
  const [health, setHealth] = useState<{ status: string } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = async () => {
    setLoading(true)
    setError(null)
    try { setHealth(await api.getHealth()) } catch (caught) { setError(caught instanceof Error ? caught.message : 'Health check failed') } finally { setLoading(false) }
  }

  useEffect(() => { void load() }, [])

  const copyResponse = () => {
    void navigator.clipboard.writeText('{\n  "status": "healthy",\n  "services": {}\n}')
  }

  return (
    <>
      <PageTitle title="API Status" icon={<HeartPulseRegular />} status={health ? '200 OK' : 'Checking'} />
      {loading ? <LoadingRows /> : error ? <ErrorState message={error} retry={load} /> : null}
      {!loading && !error && !health ? <Card className="empty-state"><strong>No health response</strong><span>The endpoint has not returned a response yet.</span><Button appearance="primary" onClick={load}>Run health check</Button></Card> : null}
      <PageTitle title="Endpoints" icon={<TextAlignLeftRegular />} />
      <div className="table-wrap">
        <Table>
          <TableHeader><TableRow><TableHeaderCell>Method</TableHeaderCell><TableHeaderCell>Endpoint</TableHeaderCell><TableHeaderCell>Service</TableHeaderCell><TableHeaderCell>Status</TableHeaderCell></TableRow></TableHeader>
          <TableBody><TableRow><TableCell><span className="status-pill">GET</span></TableCell><TableCell><strong>/api/health</strong></TableCell><TableCell>Service health</TableCell><TableCell><span className="status-pill">{health?.status ?? (loading ? 'Checking' : 'Unavailable')}</span></TableCell></TableRow></TableBody>
        </Table>
      </div>
      <div className="split-layout">
        <Card><h3>Response contract</h3><pre>{health ? JSON.stringify(health, null, 2) : 'No live response available'}</pre></Card>
        <Card><div className="card-heading"><h3>Actions</h3><span className="status-pill">Available</span></div><Toolbar><ToolbarButton icon={<ArrowClockwiseRegular />} onClick={load}>Run health check</ToolbarButton><ToolbarButton icon={<CopyRegular />} onClick={copyResponse}>Copy response</ToolbarButton></Toolbar></Card>
      </div>
    </>
  )
}

function AiBoundaryPage() {
  const [saved, setSaved] = useState(false)

  return (
    <>
      <PageTitle title="AI Boundary" icon={<ShieldTaskRegular />} status="Adapter only" />
      <MessageBar intent="warning">Adapter settings incomplete — no provider configuration has been selected.</MessageBar>
      <div className="split-layout ai-layout">
        <Card className="form-card">
          <Field label="Provider" validationState="warning" validationMessage="No provider selected"><Select value="Not configured"><option>Not configured</option></Select></Field>
          <Field label="Model"><Select value="Awaiting selection"><option>Awaiting selection</option></Select></Field>
          <Field label="Mode"><Input value="Adapter only" readOnly /></Field>
          <Toolbar>
            <ToolbarButton icon={<SaveRegular />} appearance="primary" onClick={() => setSaved(true)}>Save adapter settings</ToolbarButton>
            <ToolbarButton>Test connection</ToolbarButton>
          </Toolbar>
          {saved && <MessageBar intent="success">Adapter settings saved locally.</MessageBar>}
        </Card>
        <div className="card-list">
          <Card className="empty-state"><ShieldTaskRegular /><strong>No provider configured</strong><span>Configure an adapter boundary without connecting an external provider.</span></Card>
          <div className="kpi-row ai-kpis">
            <Card><span className="kpi-label">Provider</span><strong>Not configured</strong><span className="kpi-meta">No selection</span></Card>
            <Card><span className="kpi-label">Model</span><strong>Awaiting selection</strong><span className="kpi-meta">No model assigned</span></Card>
            <Card><span className="kpi-label">Mode</span><strong>Adapter only</strong><span className="kpi-meta">Boundary isolated</span></Card>
          </div>
        </div>
      </div>
    </>
  )
}

function App() {
  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<OverviewPage />} />
        <Route path="/api-status" element={<ApiStatusPage />} />
        <Route path="/ai-boundary" element={<AiBoundaryPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  )
}

export default App
