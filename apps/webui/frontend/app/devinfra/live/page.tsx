'use client'

import React, { useState, useRef, useEffect, useCallback } from 'react'
import { toast, Toaster } from 'react-hot-toast'
import Link from 'next/link'

// ============================================================
// TYPES
// ============================================================

interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  timestamp: string
  step?: 'observe' | 'analyze' | 'plan' | 'apply' | 'verify'
  status?: 'running' | 'success' | 'error'
  k8s_context?: Record<string, unknown>
}

interface ClusterStatus {
  total_pods: number
  running_pods: number
  error_pods: number
  namespaces: string[]
}

// ============================================================
// CONSTANTS
// ============================================================

const STEP_BADGES: Record<string, { emoji: string; color: string; label: string }> = {
  observe: { emoji: '👁️', color: '#3b82f6', label: 'Observe' },
  analyze: { emoji: '🔍', color: '#8b5cf6', label: 'Analyze' },
  plan: { emoji: '📋', color: '#f59e0b', label: 'Plan' },
  apply: { emoji: '⚙️', color: '#10b981', label: 'Apply' },
  verify: { emoji: '✅', color: '#06b6d4', label: 'Verify' },
}

const QUICK_ACTIONS = [
  { label: '📊 Cluster Status', prompt: 'Show me the current cluster status and health of all pods' },
  { label: '🔍 Find Issues', prompt: 'Analyze the cluster for potential issues and anomalies' },
  { label: '📋 Generate Plan', prompt: 'Create a remediation plan for any detected issues' },
  { label: '🚀 Scale Services', prompt: 'How can I scale the ML services for better performance?' },
  { label: '🔐 Security Audit', prompt: 'Run a security audit on the platform RBAC and network policies' },
  { label: '📈 Performance', prompt: 'Analyze resource usage and suggest optimizations' },
]

const AVAILABLE_MODELS = [
  { id: 'qwen3.5:2b', name: 'Qwen 3.5 2B', size: '2.7GB', desc: 'Fast, multimodal' },
  { id: 'qwen3:4b', name: 'Qwen 3 4B', size: '2.6GB', desc: 'Balanced reasoning' },
  { id: 'qwen3:8b', name: 'Qwen 3 8B', size: '4.9GB', desc: 'Strong reasoning' },
  { id: 'qwen3.5:4b', name: 'Qwen 3.5 4B', size: '4.5GB', desc: 'Multimodal, powerful' },
  { id: 'llama3.2:3b', name: 'Llama 3.2 3B', size: '2.0GB', desc: 'Meta, fast' },
  { id: 'deepseek-r1:8b', name: 'DeepSeek R1 8B', size: '4.9GB', desc: 'Deep reasoning' },
]

// ============================================================
// MAIN COMPONENT
// ============================================================

export default function DevInfraLivePage() {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'system',
      content: '🤖 **AIOps DevInfra Agent** connected. I can observe, analyze, plan, and apply changes to your Kubernetes cluster. Ask me anything about your infrastructure.',
      timestamp: new Date().toISOString(),
    },
  ])
  const [input, setInput] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [namespace, setNamespace] = useState('default')
  const [selectedModel, setSelectedModel] = useState('qwen3.5:2b')
  const [thinkingMode, setThinkingMode] = useState(false)
  const [showModelPicker, setShowModelPicker] = useState(false)
  const [pullingModel, setPullingModel] = useState<string | null>(null)
  const [loadedModels, setLoadedModels] = useState<string[]>([])
  const [clusterStatus, setClusterStatus] = useState<ClusterStatus | null>(null)
  const [sseConnected, setSseConnected] = useState(false)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const eventSourceRef = useRef<EventSource | null>(null)

  // Auto-scroll to bottom
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  // Fetch loaded models from Ollama
  useEffect(() => {
    const fetchModels = async () => {
      try {
        const res = await fetch('/api/admin/ollama/status')
        if (res.ok) {
          const data = await res.json()
          if (data.models && Array.isArray(data.models)) {
            setLoadedModels(data.models.map((m: { name: string }) => m.name))
          }
        }
      } catch { /* ignore */ }
    }
    fetchModels()
    const interval = setInterval(fetchModels, 30000)
    return () => clearInterval(interval)
  }, [])

  // Pull a model
  const pullModel = async (modelId: string) => {
    setPullingModel(modelId)
    toast.loading(`Downloading ${modelId}...`, { id: 'pull' })
    try {
      const res = await fetch('/api/admin/ollama/install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: modelId }),
      })
      if (res.ok) {
        toast.success(`${modelId} installed!`, { id: 'pull' })
        setLoadedModels((prev) => [...prev, modelId])
        setSelectedModel(modelId)
      } else {
        toast.error(`Failed to install ${modelId}`, { id: 'pull' })
      }
    } catch (err) {
      toast.error(`Pull error: ${err instanceof Error ? err.message : 'unknown'}`, { id: 'pull' })
    } finally {
      setPullingModel(null)
    }
  }

  // Fetch cluster status
  useEffect(() => {
    const fetchStatus = async () => {
      try {
        const res = await fetch('/api/devinfra/live-status')
        if (res.ok) {
          const data = await res.json()
          setClusterStatus(data)
        }
      } catch {
        // silently fail - status is optional
      }
    }
    fetchStatus()
    const interval = setInterval(fetchStatus, 30000)
    return () => clearInterval(interval)
  }, [])

  // SSE connection for real-time events
  useEffect(() => {
    const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || ''
    const url = `${backendUrl}/api/devinfra/stream?namespace=${namespace}`

    try {
      const es = new EventSource(url)
      eventSourceRef.current = es

      es.onopen = () => {
        setSseConnected(true)
      }

      es.addEventListener('devinfra_update', (e: MessageEvent) => {
        try {
          const event = JSON.parse(e.data)
          const step = STEP_BADGES[event.step]
          setMessages((prev) => [
            ...prev,
            {
              id: event.id || `sse-${Date.now()}`,
              role: 'system',
              content: `${step?.emoji || '•'} **${(event.step || 'event').toUpperCase()}** — ${event.details?.message || event.status || 'Update received'}`,
              timestamp: event.timestamp || new Date().toISOString(),
              step: event.step,
              status: event.status,
            },
          ])
        } catch {
          // ignore parse errors
        }
      })

      es.addEventListener('heartbeat', () => {
        setSseConnected(true)
      })

      es.onerror = () => {
        setSseConnected(false)
      }

      return () => {
        es.close()
        eventSourceRef.current = null
      }
    } catch {
      setSseConnected(false)
    }
  }, [namespace])

  // Send message to AI
  const sendMessage = useCallback(
    async (text?: string) => {
      const messageText = text || input.trim()
      if (!messageText || isLoading) return

      const userMsg: ChatMessage = {
        id: `user-${Date.now()}`,
        role: 'user',
        content: messageText,
        timestamp: new Date().toISOString(),
      }

      setMessages((prev) => [...prev, userMsg])
      setInput('')
      setIsLoading(true)

      // Add thinking indicator
      const thinkingId = `thinking-${Date.now()}`
      setMessages((prev) => [
        ...prev,
        {
          id: thinkingId,
          role: 'assistant',
          content: '',
          timestamp: new Date().toISOString(),
          status: 'running',
        },
      ])

      try {
        const res = await fetch('/api/devinfra/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: messageText,
            namespace,
            model: selectedModel,
            thinking: thinkingMode,
            history: messages.filter((m) => m.role !== 'system').slice(-10),
          }),
        })

        const data = await res.json()

        // Remove thinking indicator and add real response
        setMessages((prev) => {
          const filtered = prev.filter((m) => m.id !== thinkingId)
          return [
            ...filtered,
            {
              id: `ai-${Date.now()}`,
              role: 'assistant',
              content: data.response || data.detail || 'No response from AI agent.',
              timestamp: new Date().toISOString(),
              step: data.step,
              status: data.status || 'success',
              k8s_context: data.k8s_context,
            },
          ]
        })
      } catch (err) {
        setMessages((prev) => {
          const filtered = prev.filter((m) => m.id !== thinkingId)
          return [
            ...filtered,
            {
              id: `error-${Date.now()}`,
              role: 'assistant',
              content: `❌ Failed to reach AI agent: ${err instanceof Error ? err.message : 'Unknown error'}. The DevInfra chat endpoint may need to be configured.`,
              timestamp: new Date().toISOString(),
              status: 'error',
            },
          ]
        })
      } finally {
        setIsLoading(false)
        inputRef.current?.focus()
      }
    },
    [input, isLoading, namespace, messages],
  )

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }

  return (
    <>
      <Toaster position="top-right" />

      {/* Header */}
      <section
        style={{
          background: 'linear-gradient(135deg, rgba(99,102,241,0.15) 0%, rgba(6,182,212,0.1) 100%)',
          border: '1px solid rgba(255,255,255,0.08)',
          borderRadius: '24px',
          padding: '1.5rem 2rem',
          marginBottom: '1.5rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <Link
            href="/devinfra"
            style={{
              color: 'rgba(255,255,255,0.6)',
              textDecoration: 'none',
              fontSize: '14px',
              padding: '6px 12px',
              borderRadius: '10px',
              border: '1px solid rgba(255,255,255,0.1)',
              transition: 'all 200ms',
            }}
          >
            ← Back
          </Link>
          <div>
            <h1 style={{ fontSize: '1.5rem', fontWeight: 700, color: 'white', margin: 0 }}>
              🤖 AIOps Agent
            </h1>
            <p style={{ fontSize: '0.75rem', color: 'rgba(255,255,255,0.5)', margin: 0 }}>
              AI-powered Kubernetes cluster management
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          {/* Model selector */}
          <div style={{ position: 'relative' }}>
            <button
              onClick={() => setShowModelPicker(!showModelPicker)}
              style={{
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid rgba(255,255,255,0.12)',
                borderRadius: '10px',
                padding: '8px 12px',
                color: 'white',
                fontSize: '12px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              🧠 {selectedModel}
              <span style={{ fontSize: '10px', opacity: 0.5 }}>▼</span>
            </button>

            {showModelPicker && (
              <div
                style={{
                  position: 'absolute',
                  top: '100%',
                  right: 0,
                  marginTop: '8px',
                  background: 'rgba(15,15,25,0.98)',
                  border: '1px solid rgba(255,255,255,0.12)',
                  borderRadius: '14px',
                  padding: '12px',
                  minWidth: '300px',
                  zIndex: 50,
                  boxShadow: '0 20px 60px rgba(0,0,0,0.6)',
                }}
              >
                <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.4)', marginBottom: '8px', fontWeight: 600 }}>
                  SELECT MODEL
                </div>
                {AVAILABLE_MODELS.map((m) => {
                  const isLoaded = loadedModels.some((l) => l.startsWith(m.id.split(':')[0]))
                  const isPulling = pullingModel === m.id
                  return (
                    <div
                      key={m.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '8px 10px',
                        borderRadius: '10px',
                        marginBottom: '4px',
                        background: selectedModel === m.id ? 'rgba(99,102,241,0.15)' : 'transparent',
                        border: selectedModel === m.id ? '1px solid rgba(99,102,241,0.3)' : '1px solid transparent',
                        cursor: isLoaded ? 'pointer' : 'default',
                        transition: 'all 150ms',
                      }}
                      onClick={() => {
                        if (isLoaded) {
                          setSelectedModel(m.id)
                          setShowModelPicker(false)
                        }
                      }}
                    >
                      <div>
                        <div style={{ fontSize: '13px', color: 'white', fontWeight: 500 }}>{m.name}</div>
                        <div style={{ fontSize: '10px', color: 'rgba(255,255,255,0.4)' }}>{m.size} · {m.desc}</div>
                      </div>
                      {isLoaded ? (
                        <span style={{ fontSize: '10px', color: '#10b981', padding: '2px 8px', borderRadius: '6px', background: 'rgba(16,185,129,0.15)' }}>
                          ✓ Ready
                        </span>
                      ) : (
                        <button
                          onClick={(e) => { e.stopPropagation(); pullModel(m.id) }}
                          disabled={isPulling}
                          style={{
                            fontSize: '10px', color: '#6366f1', padding: '4px 10px', borderRadius: '6px',
                            background: 'rgba(99,102,241,0.15)', border: '1px solid rgba(99,102,241,0.3)',
                            cursor: isPulling ? 'wait' : 'pointer',
                          }}
                        >
                          {isPulling ? '⏳' : '⬇ Pull'}
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Namespace selector */}
          <select
            value={namespace}
            onChange={(e) => setNamespace(e.target.value)}
            style={{
              background: 'rgba(255,255,255,0.06)',
              border: '1px solid rgba(255,255,255,0.12)',
              borderRadius: '10px',
              padding: '8px 12px',
              color: 'white',
              fontSize: '13px',
              outline: 'none',
            }}
          >
            <option value="default">default</option>
            <option value="platform-webui">platform-webui</option>
            <option value="platform-ml">platform-ml</option>
            <option value="platform-neo4j">platform-neo4j</option>
            <option value="kafka">kafka</option>
            <option value="all">All namespaces</option>
          </select>

          {/* Thinking toggle */}
          <button
            onClick={() => setThinkingMode(!thinkingMode)}
            style={{
              background: thinkingMode ? 'rgba(245,158,11,0.2)' : 'rgba(255,255,255,0.06)',
              border: `1px solid ${thinkingMode ? 'rgba(245,158,11,0.4)' : 'rgba(255,255,255,0.12)'}`,
              borderRadius: '10px',
              padding: '8px 12px',
              color: thinkingMode ? '#f59e0b' : 'rgba(255,255,255,0.6)',
              fontSize: '12px',
              cursor: 'pointer',
              transition: 'all 150ms',
            }}
            title={thinkingMode ? 'Chain-of-thought enabled (slower, deeper analysis)' : 'Fast mode (no chain-of-thought)'}
          >
            {thinkingMode ? '🧠 Think' : '💬 Fast'}
          </button>

          {/* Connection status */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 12px',
              borderRadius: '20px',
              background: sseConnected ? 'rgba(16,185,129,0.15)' : 'rgba(239,68,68,0.15)',
              border: `1px solid ${sseConnected ? 'rgba(16,185,129,0.3)' : 'rgba(239,68,68,0.3)'}`,
            }}
          >
            <div
              style={{
                width: '8px',
                height: '8px',
                borderRadius: '50%',
                background: sseConnected ? '#10b981' : '#ef4444',
                boxShadow: sseConnected ? '0 0 8px rgba(16,185,129,0.6)' : 'none',
              }}
            />
            <span style={{ fontSize: '11px', color: sseConnected ? '#10b981' : '#ef4444' }}>
              {sseConnected ? 'Live' : 'Offline'}
            </span>
          </div>

          {/* Cluster status */}
          {clusterStatus && (
            <div
              style={{
                fontSize: '11px',
                color: 'rgba(255,255,255,0.5)',
                display: 'flex',
                gap: '8px',
              }}
            >
              <span>🟢 {clusterStatus.running_pods} pods</span>
              {clusterStatus.error_pods > 0 && (
                <span style={{ color: '#ef4444' }}>🔴 {clusterStatus.error_pods} err</span>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Quick Actions */}
      <div
        style={{
          display: 'flex',
          gap: '8px',
          marginBottom: '1rem',
          flexWrap: 'wrap',
        }}
      >
        {QUICK_ACTIONS.map((action) => (
          <button
            key={action.label}
            onClick={() => sendMessage(action.prompt)}
            disabled={isLoading}
            style={{
              background: 'rgba(255,255,255,0.04)',
              border: '1px solid rgba(255,255,255,0.08)',
              borderRadius: '12px',
              padding: '8px 14px',
              color: 'rgba(255,255,255,0.7)',
              fontSize: '12px',
              cursor: isLoading ? 'not-allowed' : 'pointer',
              transition: 'all 150ms',
              opacity: isLoading ? 0.5 : 1,
            }}
            onMouseEnter={(e) => {
              if (!isLoading) {
                e.currentTarget.style.background = 'rgba(99,102,241,0.15)'
                e.currentTarget.style.borderColor = 'rgba(99,102,241,0.3)'
              }
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'rgba(255,255,255,0.04)'
              e.currentTarget.style.borderColor = 'rgba(255,255,255,0.08)'
            }}
          >
            {action.label}
          </button>
        ))}
      </div>

      {/* Chat Messages */}
      <div
        style={{
          flex: 1,
          background: 'rgba(255,255,255,0.02)',
          border: '1px solid rgba(255,255,255,0.06)',
          borderRadius: '20px',
          padding: '1.5rem',
          minHeight: '400px',
          maxHeight: '55vh',
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '1rem',
        }}
      >
        {messages.map((msg) => (
          <div
            key={msg.id}
            style={{
              display: 'flex',
              justifyContent: msg.role === 'user' ? 'flex-end' : 'flex-start',
              gap: '10px',
            }}
          >
            {msg.role !== 'user' && (
              <div
                style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '10px',
                  background:
                    msg.role === 'system'
                      ? 'linear-gradient(135deg, #6366f1, #06b6d4)'
                      : msg.status === 'error'
                        ? 'linear-gradient(135deg, #ef4444, #dc2626)'
                        : 'linear-gradient(135deg, #10b981, #06b6d4)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '14px',
                  flexShrink: 0,
                }}
              >
                {msg.status === 'running' ? '⏳' : msg.role === 'system' ? '🤖' : '✨'}
              </div>
            )}

            <div
              style={{
                maxWidth: '75%',
                padding: '12px 16px',
                borderRadius: msg.role === 'user' ? '16px 16px 4px 16px' : '16px 16px 16px 4px',
                background:
                  msg.role === 'user'
                    ? 'linear-gradient(135deg, rgba(99,102,241,0.3), rgba(99,102,241,0.15))'
                    : 'rgba(255,255,255,0.04)',
                border: `1px solid ${
                  msg.role === 'user' ? 'rgba(99,102,241,0.3)' : 'rgba(255,255,255,0.06)'
                }`,
              }}
            >
              {/* Step badge */}
              {msg.step && STEP_BADGES[msg.step] && (
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '2px 8px',
                    borderRadius: '6px',
                    background: `${STEP_BADGES[msg.step].color}22`,
                    border: `1px solid ${STEP_BADGES[msg.step].color}44`,
                    fontSize: '10px',
                    color: STEP_BADGES[msg.step].color,
                    marginBottom: '6px',
                  }}
                >
                  {STEP_BADGES[msg.step].emoji} {STEP_BADGES[msg.step].label}
                </div>
              )}

              {/* Loading animation */}
              {msg.status === 'running' && !msg.content ? (
                <div style={{ display: 'flex', gap: '4px', padding: '4px 0' }}>
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      style={{
                        width: '8px',
                        height: '8px',
                        borderRadius: '50%',
                        background: '#6366f1',
                        animation: `pulse 1.4s ${i * 0.2}s infinite ease-in-out`,
                      }}
                    />
                  ))}
                </div>
              ) : (
                <div
                  style={{
                    fontSize: '13px',
                    lineHeight: 1.6,
                    color: 'rgba(255,255,255,0.85)',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                  }}
                >
                  {msg.content}
                </div>
              )}

              <div style={{ fontSize: '10px', color: 'rgba(255,255,255,0.25)', marginTop: '6px' }}>
                {new Date(msg.timestamp).toLocaleTimeString()}
              </div>
            </div>
          </div>
        ))}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div
        style={{
          marginTop: '1rem',
          display: 'flex',
          gap: '10px',
          alignItems: 'flex-end',
        }}
      >
        <textarea
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Ask about your cluster... (e.g. 'What pods are failing?' or 'Scale webui to 3 replicas')"
          rows={1}
          style={{
            flex: 1,
            background: 'rgba(255,255,255,0.04)',
            border: '1px solid rgba(255,255,255,0.1)',
            borderRadius: '14px',
            padding: '14px 18px',
            color: 'white',
            fontSize: '14px',
            outline: 'none',
            resize: 'none',
            fontFamily: 'inherit',
            transition: 'border-color 200ms',
          }}
          onFocus={(e) => (e.target.style.borderColor = 'rgba(99,102,241,0.5)')}
          onBlur={(e) => (e.target.style.borderColor = 'rgba(255,255,255,0.1)')}
        />
        <button
          onClick={() => sendMessage()}
          disabled={isLoading || !input.trim()}
          style={{
            background: isLoading ? 'rgba(99,102,241,0.3)' : 'linear-gradient(135deg, #6366f1, #4f46e5)',
            border: 'none',
            borderRadius: '14px',
            padding: '14px 24px',
            color: 'white',
            fontSize: '14px',
            fontWeight: 600,
            cursor: isLoading || !input.trim() ? 'not-allowed' : 'pointer',
            opacity: isLoading || !input.trim() ? 0.5 : 1,
            transition: 'all 200ms',
            whiteSpace: 'nowrap',
          }}
        >
          {isLoading ? '⏳' : '▶ Send'}
        </button>
      </div>

      <style jsx>{`
        @keyframes pulse {
          0%, 80%, 100% { transform: scale(0.6); opacity: 0.4; }
          40% { transform: scale(1); opacity: 1; }
        }
      `}</style>
    </>
  )
}
