'use client'

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import {
  ReactFlow,
  Node,
  Edge,
  Controls,
  Background,
  useNodesState,
  useEdgesState,
  MarkerType,
  Panel,
  MiniMap,
  ConnectionLineType,
  type NodeTypes,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { toast, Toaster } from 'react-hot-toast'
import {
  CheckCircle2,
  XCircle,
  Loader2,
  Wifi,
  WifiOff,
  Play,
  Pause,
  RotateCcw,
  AlertTriangle,
} from 'lucide-react'

// ============================================================
// TYPES
// ============================================================

interface DevInfraEvent {
  id: string
  step: 'observe' | 'analyze' | 'plan' | 'apply' | 'verify'
  status: 'running' | 'success' | 'error'
  timestamp: string
  details: Record<string, unknown>
  namespace?: string
  duration?: number
  error_message?: string
}

type CustomNodeData = {
  label: React.ReactNode
  event: DevInfraEvent
}

type CustomNodeType = Node<CustomNodeData>

// ============================================================
// CONSTANTS
// ============================================================

const STEP_POSITIONS: Record<string, { x: number; y: number }> = {
  observe: { x: 100, y: 100 },
  analyze: { x: 350, y: 100 },
  plan: { x: 600, y: 100 },
  apply: { x: 850, y: 100 },
  verify: { x: 1100, y: 100 },
}

const STATUS_COLORS: Record<string, { bg: string; border: string }> = {
  running: { bg: '#3b82f6', border: '#2563eb' },
  success: { bg: '#10b981', border: '#059669' },
  error: { bg: '#ef4444', border: '#dc2626' },
}

function calculateBackoffDelay(attemptCount: number): number {
  const baseDelay = 1000
  const maxDelay = 30000
  const exponentialDelay = Math.min(baseDelay * Math.pow(2, attemptCount), maxDelay)
  const jitter = exponentialDelay * (0.8 + Math.random() * 0.4)
  return Math.round(jitter)
}

// ============================================================
// CUSTOM NODE
// ============================================================

const CustomNode: React.FC<{ data: CustomNodeData }> = ({ data }): JSX.Element => {
  return (
    <div className="rounded-lg px-4 py-2 text-center text-sm font-medium text-white shadow-lg">
      {data.label}
    </div>
  )
}

const nodeTypes: NodeTypes = {
  custom: CustomNode,
}

// ============================================================
// HELPERS
// ============================================================

const formatDuration = (ms?: number): string => {
  if (!ms) return '—'
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(2)}s`
}

const getStepIcon = (step: string): string => {
  const icons: Record<string, string> = {
    observe: '👁️',
    analyze: '🔍',
    plan: '📋',
    apply: '⚙️',
    verify: '✅',
  }
  return icons[step] || '•'
}

// ============================================================
// ERROR BOUNDARY
// ============================================================

interface ErrorBoundaryState {
  hasError: boolean
  error: Error | null
}

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  constructor(props: { children: React.ReactNode }) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error) {
    console.error('[ErrorBoundary] Caught error:', error)
    toast.error(`DevInfra Monitor Error: ${error.message}`)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-screen w-full flex-col items-center justify-center bg-slate-950 text-white">
          <AlertTriangle className="mb-4 h-16 w-16 text-red-500" />
          <h1 className="mb-2 text-2xl font-bold">Monitor Error</h1>
          <p className="mb-4 text-slate-300">{this.state.error?.message}</p>
          <button
            onClick={() => window.location.reload()}
            className="rounded-lg bg-blue-500 px-4 py-2 transition hover:bg-blue-600"
          >
            Reload Monitor
          </button>
        </div>
      )
    }

    return this.props.children
  }
}

// ============================================================
// MAIN COMPONENT
// ============================================================

export default function DevInfraLivePage(): JSX.Element {
  // ✅ ИСПРАВЛЕНО: Типизация для Edge[]
  const [nodes, setNodes, onNodesChange] = useNodesState<CustomNodeType>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([])
  const [events, setEvents] = useState<DevInfraEvent[]>([])
  const [selectedEvent, setSelectedEvent] = useState<DevInfraEvent | null>(null)
  const [isConnected, setIsConnected] = useState(false)
  const [isPaused, setIsPaused] = useState(false)
  const [namespace, setNamespace] = useState('default')
  const [reconnectCount, setReconnectCount] = useState(0)
  const [connectionError, setConnectionError] = useState<string | null>(null)

  const eventSourceRef = useRef<EventSource | null>(null)
  const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const heartbeatTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const shownAlertIdsRef = useRef<Set<string>>(new Set())

  // ✅ updateFlowGraph - вынесен из useCallback
  const updateFlowGraph = useCallback(
    (event: DevInfraEvent) => {
      const colors = STATUS_COLORS[event.status] || STATUS_COLORS.running

      const newNode: CustomNodeType = {
        id: event.id,
        type: 'custom',
        data: {
          label: (
            <div className="space-y-1">
              <div className="flex items-center justify-center gap-2">
                {event.status === 'running' && <Loader2 className="h-4 w-4 animate-spin" />}
                {event.status === 'success' && <CheckCircle2 className="h-4 w-4" />}
                {event.status === 'error' && <XCircle className="h-4 w-4" />}
                <span className="font-semibold">
                  {getStepIcon(event.step)} {event.step.toUpperCase()}
                </span>
              </div>
              {event.duration && (
                <div className="text-xs opacity-80">{formatDuration(event.duration)}</div>
              )}
            </div>
          ),
          event,
        },
        position: STEP_POSITIONS[event.step] || { x: 0, y: 0 },
        style: {
          background: colors.bg,
          color: 'white',
          border: `2px solid ${colors.border}`,
          borderRadius: '12px',
          padding: '12px 20px',
          fontSize: '14px',
          boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
        },
      }

      setNodes(prevNodes => {
        const existingIndex = prevNodes.findIndex(n => n.id === event.id)
        if (existingIndex >= 0) {
          const updated = [...prevNodes]
          updated[existingIndex] = newNode
          return updated
        }
        return [...prevNodes, newNode]
      })

      // Edges
      const stepOrder = ['observe', 'analyze', 'plan', 'apply', 'verify'] as const
      const currentIndex = stepOrder.indexOf(event.step as (typeof stepOrder)[number])

      if (currentIndex > 0) {
        const prevStep = stepOrder[currentIndex - 1]
        const prevEvent = events.find(e => e.step === prevStep)

        if (prevEvent) {
          const newEdge: Edge = {
            id: `e-${prevEvent.id}-${event.id}`,
            source: prevEvent.id,
            target: event.id,
            type: ConnectionLineType.SmoothStep,
            animated: event.status === 'running',
            style: {
              stroke: colors.border,
              strokeWidth: 2,
            },
            markerEnd: {
              type: MarkerType.ArrowClosed,
              color: colors.border,
            },
          }

          // ✅ ИСПРАВЛЕНО: правильная типизация Edge[]
          setEdges((prevEdges: Edge[]) => {
            const exists = prevEdges.some(e => e.id === newEdge.id)
            return exists ? prevEdges : [...prevEdges, newEdge]
          })
        }
      }
    },
    [events, setNodes, setEdges]
  )

  // SSE CONNECTION
  useEffect(() => {
    if (isPaused) return

    const connectSSE = (): void => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close()
      }

      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current)
      }
      if (heartbeatTimeoutRef.current) {
        clearTimeout(heartbeatTimeoutRef.current)
      }

      const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8000'
      const url = `${backendUrl}/api/devinfra/stream?namespace=${namespace}`

      console.log(`[SSE] Connecting to: ${url}`)

      const eventSource = new EventSource(url)
      eventSourceRef.current = eventSource

      const setupHeartbeatDetection = () => {
        if (heartbeatTimeoutRef.current) {
          clearTimeout(heartbeatTimeoutRef.current)
        }

        heartbeatTimeoutRef.current = setTimeout(() => {
          console.warn('[SSE] No heartbeat for 45s, reconnecting...')
          if (eventSourceRef.current) {
            eventSourceRef.current.close()
          }
        }, 45000)
      }

      const resetHeartbeatDetection = () => {
        setupHeartbeatDetection()
      }

      eventSource.onopen = () => {
        console.log('[SSE] Connected')
        setIsConnected(true)
        setReconnectCount(0)
        setConnectionError(null)
        toast.success('🔗 Connected to DevInfra Agent stream', {
          duration: 3000,
          position: 'top-right',
        })
        setupHeartbeatDetection()
      }

      eventSource.addEventListener('devinfra_update', (e: MessageEvent) => {
        try {
          const event: DevInfraEvent = JSON.parse(e.data)
          console.log('[SSE] Event received:', event.step, event.status)

          resetHeartbeatDetection()

          setEvents(prev => [...prev, event].slice(-100))

          updateFlowGraph(event)

          if (!shownAlertIdsRef.current.has(event.id)) {
            shownAlertIdsRef.current.add(event.id)

            if (event.status === 'error') {
              toast.error(
                `❌ Step ${event.step} failed: ${event.error_message || 'Unknown error'}`,
                {
                  duration: 5000,
                }
              )
            } else if (event.status === 'success' && event.step === 'apply') {
              toast.success(`✅ Changes applied! (${formatDuration(event.duration)})`, {
                duration: 4000,
                icon: '🚀',
              })
            } else if (event.status === 'running') {
              toast(`⚙️ Running ${event.step}...`, {
                duration: 2000,
                icon: '⚡',
              })
            }
          }
        } catch (err) {
          console.error('[SSE] Failed to parse event:', err)
          toast.error('Failed to parse event data', { duration: 3000 })
        }
      })

      eventSource.addEventListener('heartbeat', () => {
        console.log('[SSE] 💓 Heartbeat')
        resetHeartbeatDetection()
      })

      eventSource.addEventListener('connected', (e: MessageEvent) => {
        try {
          const data = JSON.parse(e.data)
          console.log('[SSE] Connected event:', data)
          toast.success(`Connected to ${data.namespace || 'default'} namespace`, { duration: 2000 })
        } catch (err) {
          console.error('[SSE] Failed to parse connected event:', err)
        }
      })

      eventSource.onerror = () => {
        console.error('[SSE] Connection error')
        setIsConnected(false)

        const currentCount = reconnectCount + 1
        setReconnectCount(currentCount)
        setConnectionError(`Reconnecting... (${currentCount}/5)`)

        if (currentCount <= 5) {
          const delay = calculateBackoffDelay(currentCount - 1)
          console.log(`[SSE] Reconnecting in ${delay}ms... (attempt ${currentCount}/5)`)

          toast.error(`Connection lost. Reconnecting in ${(delay / 1000).toFixed(1)}s...`, {
            duration: 3000,
          })

          reconnectTimeoutRef.current = setTimeout(() => {
            if (!isPaused && eventSourceRef.current?.readyState !== EventSource.OPEN) {
              connectSSE()
            }
          }, delay)
        } else {
          const errorMsg = 'Max reconnection attempts reached. Please refresh the page.'
          console.error('[SSE]', errorMsg)
          setConnectionError(errorMsg)
          toast.error(`❌ ${errorMsg}`, { duration: 0 })
        }

        eventSource.close()
      }
    }

    connectSSE()

    return () => {
      console.log('[SSE] Cleanup: closing connection')
      if (eventSourceRef.current) {
        eventSourceRef.current.close()
      }
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current)
      }
      if (heartbeatTimeoutRef.current) {
        clearTimeout(heartbeatTimeoutRef.current)
      }
    }
  }, [namespace, isPaused, reconnectCount, updateFlowGraph])

  const handleNodeClick = useCallback((_event: React.MouseEvent, node: Node) => {
    const customNode = node as CustomNodeType
    setSelectedEvent(customNode.data.event)
    toast(`Selected: ${customNode.data.event.step}`, {
      icon: getStepIcon(customNode.data.event.step),
      duration: 1500,
    })
  }, [])

  const handleReset = (): void => {
    if (!confirm('Reset the graph? This will clear all events.')) {
      return
    }

    setNodes([])
    setEdges([])
    setEvents([])
    setSelectedEvent(null)
    shownAlertIdsRef.current.clear()
    toast.success('🔄 Graph reset')
  }

  const handleTogglePause = (): void => {
    setIsPaused(prev => !prev)
    if (isPaused) {
      toast.success('▶️ Stream resumed')
    } else {
      toast('⏸️ Stream paused')
    }
  }

  const handleNamespaceChange = (newNamespace: string): void => {
    if (newNamespace !== namespace) {
      setNamespace(newNamespace)
      setNodes([])
      setEdges([])
      setEvents([])
      setSelectedEvent(null)
      shownAlertIdsRef.current.clear()
      toast.success(`Switched to namespace: ${newNamespace}`)
    }
  }

  const stats = useMemo(
    () => ({
      total: events.length,
      success: events.filter(e => e.status === 'success').length,
      error: events.filter(e => e.status === 'error').length,
      running: events.filter(e => e.status === 'running').length,
      avgDuration:
        events.filter(e => e.duration).reduce((sum, e) => sum + (e.duration || 0), 0) /
          events.length || 0,
    }),
    [events]
  )

  return (
    <ErrorBoundary>
      <div className="h-screen w-full bg-slate-950 text-slate-50">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          nodeTypes={nodeTypes}
          onNodeClick={handleNodeClick}
          fitView
        >
          <Background />
          <Controls />
          <MiniMap
            nodeColor={node => {
              const customNode = node as CustomNodeType
              const status = customNode.data.event.status
              return status === 'success' ? '#10b981' : status === 'error' ? '#ef4444' : '#3b82f6'
            }}
          />

          <Panel
            position="top-left"
            className="space-y-3 rounded-lg border border-slate-700 bg-slate-900/90 p-4 backdrop-blur"
          >
            <h3 className="text-lg font-bold">📊 Statistics</h3>
            <div className="space-y-2 text-sm">
              <div>
                Total: <span className="font-bold text-blue-400">{stats.total}</span>
              </div>
              <div>
                ✅ Success: <span className="font-bold text-green-400">{stats.success}</span>
              </div>
              <div>
                ❌ Error: <span className="font-bold text-red-400">{stats.error}</span>
              </div>
              <div>
                ⚙️ Running: <span className="font-bold text-yellow-400">{stats.running}</span>
              </div>
              {stats.avgDuration > 0 && (
                <div>
                  ⏱️ Avg:{' '}
                  <span className="font-bold text-cyan-400">
                    {formatDuration(stats.avgDuration)}
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 border-t border-slate-700 pt-2">
              {isConnected ? (
                <>
                  <Wifi className="h-4 w-4 text-green-500" /> Connected
                </>
              ) : (
                <>
                  <WifiOff className="h-4 w-4 text-red-500" /> {connectionError || 'Disconnected'}
                </>
              )}
            </div>
          </Panel>

          <Panel
            position="top-right"
            className="space-y-3 rounded-lg border border-slate-700 bg-slate-900/90 p-4 backdrop-blur"
          >
            <h3 className="text-lg font-bold">🎮 Controls</h3>

            <div>
              <label className="text-sm text-slate-300">Namespace</label>
              <select
                value={namespace}
                onChange={e => handleNamespaceChange(e.target.value)}
                className="mt-1 w-full rounded border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option>default</option>
                <option>kube-system</option>
                <option>aiops</option>
                <option>monitoring</option>
              </select>
            </div>

            <div className="space-y-2">
              <button
                onClick={handleTogglePause}
                className="flex w-full items-center justify-center gap-2 rounded bg-blue-600 px-4 py-2 transition hover:bg-blue-700"
              >
                {isPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                {isPaused ? 'Resume' : 'Pause'}
              </button>

              <button
                onClick={handleReset}
                className="flex w-full items-center justify-center gap-2 rounded bg-slate-700 px-4 py-2 transition hover:bg-slate-600"
              >
                <RotateCcw className="h-4 w-4" />
                Reset Graph
              </button>
            </div>
          </Panel>

          {selectedEvent && (
            <Panel
              position="bottom-right"
              className="max-h-96 max-w-md overflow-y-auto rounded-lg border border-slate-700 bg-slate-900/90 p-4 backdrop-blur"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between">
                  <h3 className="text-lg font-bold">📋 Event Details</h3>
                  <button
                    onClick={() => setSelectedEvent(null)}
                    className="text-slate-400 hover:text-white"
                  >
                    ✕
                  </button>
                </div>

                <div className="space-y-2 text-sm">
                  <div>
                    <span className="text-slate-400">Step:</span>
                    <span className="ml-2 font-bold">
                      {getStepIcon(selectedEvent.step)} {selectedEvent.step}
                    </span>
                  </div>

                  <div>
                    <span className="text-slate-400">Status:</span>
                    <span
                      className={`ml-2 font-bold ${
                        selectedEvent.status === 'success'
                          ? 'text-green-400'
                          : selectedEvent.status === 'error'
                            ? 'text-red-400'
                            : 'text-yellow-400'
                      }`}
                    >
                      {selectedEvent.status}
                    </span>
                  </div>

                  {selectedEvent.duration && (
                    <div>
                      <span className="text-slate-400">Duration:</span>
                      <span className="ml-2 font-bold">
                        {formatDuration(selectedEvent.duration)}
                      </span>
                    </div>
                  )}

                  <div>
                    <span className="text-slate-400">Time:</span>
                    <span className="ml-2 text-xs">
                      {new Date(selectedEvent.timestamp).toLocaleString()}
                    </span>
                  </div>

                  {selectedEvent.error_message && (
                    <div className="rounded border border-red-500/50 bg-red-500/20 p-2">
                      <p className="text-xs text-red-300">{selectedEvent.error_message}</p>
                    </div>
                  )}

                  {selectedEvent.namespace && (
                    <div>
                      <span className="text-slate-400">Namespace:</span>
                      <span className="ml-2 font-mono text-xs">{selectedEvent.namespace}</span>
                    </div>
                  )}

                  {Object.keys(selectedEvent.details || {}).length > 0 && (
                    <details className="border-t border-slate-700 pt-2">
                      <summary className="cursor-pointer text-slate-400 hover:text-white">
                        Details (JSON)
                      </summary>
                      <pre className="mt-2 overflow-x-auto rounded bg-slate-800 p-2 text-xs">
                        {JSON.stringify(selectedEvent.details, null, 2)}
                      </pre>
                    </details>
                  )}
                </div>
              </div>
            </Panel>
          )}
        </ReactFlow>

        <Toaster position="bottom-right" />
      </div>
    </ErrorBoundary>
  )
}
