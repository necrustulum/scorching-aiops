"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";

/* ═══════════════════════════════════════════════════════
   Scorching AIOps — AI DevInfra Chat
   Glassmorphism design inspired by iOS 26+
   Features: chat history, thinking mode, stop generation
   ═══════════════════════════════════════════════════════ */

// ─── Types ───
interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  thinking?: string;
  model?: string;
  timestamp: Date;
}

interface ChatSession {
  id: string;
  title: string;
  messages: Message[];
  createdAt: Date;
}

// ─── API ───
const API_BASE = "";
const fetchAPI = async (path: string, options?: RequestInit) => {
  const res = await fetch(`${API_BASE}${path}`, options);
  if (!res.ok) throw new Error(`API ${res.status}`);
  return res.json();
};

// ─── Glassmorphism Chat Page ───
export default function AIChatPage() {
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSession, setActiveSession] = useState<string>("");
  const [input, setInput] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [showThinking, setShowThinking] = useState<Record<string, boolean>>({});
  const [thinkingEnabled, setThinkingEnabled] = useState(false);
  const [selectedModel, setSelectedModel] = useState("qwen3.5:2b");
  const [models, setModels] = useState<string[]>([]);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const abortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Load models
  useEffect(() => {
    fetchAPI("/api/devinfra/status")
      .then((d) => {
        const m = d?.models?.filter((m: any) => m.ready)?.map((m: any) => m.name) || [];
        if (m.length) { setModels(m); setSelectedModel(m[0]); }
        else setModels(["qwen3.5:2b"]);
      })
      .catch(() => setModels(["qwen3.5:2b"]));
  }, []);

  // Auto-scroll
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [sessions, activeSession]);

  // New session
  const createSession = useCallback(() => {
    const id = `chat-${Date.now()}`;
    const session: ChatSession = { id, title: "Новый чат", messages: [], createdAt: new Date() };
    setSessions((prev) => [session, ...prev]);
    setActiveSession(id);
    return id;
  }, []);

  // Init
  useEffect(() => {
    if (!sessions.length) createSession();
  }, [sessions.length, createSession]);

  const currentSession = sessions.find((s) => s.id === activeSession);
  const currentMessages = currentSession?.messages || [];

  // Stop generation
  const stopGeneration = () => {
    abortRef.current?.abort();
    setIsGenerating(false);
  };

  // Send message
  const sendMessage = async () => {
    if (!input.trim() || isGenerating) return;
    let sid = activeSession;
    if (!sid || !sessions.find((s) => s.id === sid)) sid = createSession();

    const userMsg: Message = {
      id: `msg-${Date.now()}`,
      role: "user",
      content: input.trim(),
      timestamp: new Date(),
    };

    // Update session title from first message
    setSessions((prev) =>
      prev.map((s) =>
        s.id === sid
          ? {
              ...s,
              title: s.messages.length === 0 ? input.trim().slice(0, 40) + (input.length > 40 ? "…" : "") : s.title,
              messages: [...s.messages, userMsg],
            }
          : s
      )
    );
    setInput("");
    setIsGenerating(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const resp = await fetch(`${API_BASE}/api/devinfra/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          message: userMsg.content,
          namespace: "all",
          model: selectedModel,
          thinking: thinkingEnabled,
        }),
      });
      const data = await resp.json();

      const assistantMsg: Message = {
        id: `msg-${Date.now()}-ai`,
        role: "assistant",
        content: data.response || "Нет ответа",
        thinking: data.thinking || undefined,
        model: data.model || selectedModel,
        timestamp: new Date(),
      };

      setSessions((prev) =>
        prev.map((s) => (s.id === sid ? { ...s, messages: [...s.messages, assistantMsg] } : s))
      );
    } catch (e: any) {
      if (e.name !== "AbortError") {
        const errMsg: Message = {
          id: `msg-${Date.now()}-err`,
          role: "assistant",
          content: `Ошибка: ${e.message}`,
          timestamp: new Date(),
        };
        setSessions((prev) =>
          prev.map((s) => (s.id === sid ? { ...s, messages: [...s.messages, errMsg] } : s))
        );
      }
    } finally {
      setIsGenerating(false);
      abortRef.current = null;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const toggleThinking = (msgId: string) => {
    setShowThinking((prev) => ({ ...prev, [msgId]: !prev[msgId] }));
  };

  const deleteSession = (id: string) => {
    setSessions((prev) => prev.filter((s) => s.id !== id));
    if (activeSession === id) {
      const remaining = sessions.filter((s) => s.id !== id);
      setActiveSession(remaining[0]?.id || "");
    }
  };

  return (
    <div style={styles.root}>
      {/* Animated background */}
      <div style={styles.bgOrb1} />
      <div style={styles.bgOrb2} />
      <div style={styles.bgOrb3} />

      {/* Sidebar */}
      <aside style={{ ...styles.sidebar, ...(sidebarOpen ? {} : styles.sidebarClosed) }}>
        <div style={styles.sidebarHeader}>
          <span style={styles.logo}><img src="/favicon.svg" alt="" style={{width:20,height:20,marginRight:8,display:'inline-block',verticalAlign:'middle'}} />Scorching AI</span>
          <button onClick={() => setSidebarOpen(false)} style={styles.iconBtn}>✕</button>
        </div>
        <button onClick={createSession} style={styles.newChatBtn}>
          <span>＋</span> Новый чат
        </button>
        <div style={styles.chatList}>
          {sessions.map((s) => (
            <div
              key={s.id}
              onClick={() => setActiveSession(s.id)}
              style={{
                ...styles.chatItem,
                ...(s.id === activeSession ? styles.chatItemActive : {}),
              }}
            >
              <span style={styles.chatItemTitle}>{s.title}</span>
              <button
                onClick={(e) => { e.stopPropagation(); deleteSession(s.id); }}
                style={styles.deleteBtn}
              >
                🗑
              </button>
            </div>
          ))}
        </div>
      </aside>

      {/* Main chat area */}
      <main style={styles.main}>
        {/* Top bar */}
        <header style={styles.topBar}>
          {!sidebarOpen && (
            <button onClick={() => setSidebarOpen(true)} style={styles.iconBtn}>☰</button>
          )}
          <div style={styles.topBarCenter}>
            <select
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              style={styles.modelSelect}
            >
              {models.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
            <label style={styles.thinkingToggle}>
              <input
                type="checkbox"
                checked={thinkingEnabled}
                onChange={(e) => setThinkingEnabled(e.target.checked)}
                style={styles.checkbox}
              />
              <span style={styles.thinkingLabel}>💭 Размышления</span>
            </label>
          </div>
          <div style={styles.topBarRight}>
            <span style={styles.statusDot} />
            <span style={styles.statusText}>Online</span>
          </div>
        </header>

        {/* Messages */}
        <div style={styles.messagesArea}>
          {currentMessages.length === 0 && (
            <div style={styles.emptyState}>
              <div style={styles.emptyIcon}><img src="/favicon.svg" alt="Scorching" style={{width:64,height:64}} /></div>
              <h2 style={styles.emptyTitle}>Scorching AIOps Agent</h2>
              <p style={styles.emptySubtitle}>
                Спросите о состоянии кластера, инцидентах, или попросите выполнить действие
              </p>
              <div style={styles.suggestions}>
                {[
                  "Покажи статус кластера",
                  "Какие поды запущены?",
                  "Масштабируй webui-frontend до 3 реплик",
                  "Проанализируй инцидент inc-demo-001",
                ].map((s) => (
                  <button key={s} onClick={() => { setInput(s); }} style={styles.suggestionBtn}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {currentMessages.map((msg) => (
            <div key={msg.id} style={msg.role === "user" ? styles.userRow : styles.assistantRow}>
              <div style={msg.role === "user" ? styles.userBubble : styles.assistantBubble}>
                {/* Thinking section */}
                {msg.thinking && (
                  <div style={styles.thinkingSection}>
                    <button onClick={() => toggleThinking(msg.id)} style={styles.thinkingBtn}>
                      <span style={styles.thinkingIcon}>💭</span>
                      <span>Мои размышления</span>
                      <span style={{ transform: showThinking[msg.id] ? "rotate(180deg)" : "rotate(0)", transition: "0.2s" }}>▼</span>
                    </button>
                    {showThinking[msg.id] && (
                      <div style={styles.thinkingContent}>
                        <pre style={styles.thinkingPre}>{msg.thinking}</pre>
                      </div>
                    )}
                  </div>
                )}
                {/* Content */}
                <div style={styles.msgContent}>
                  {msg.content.split("\n").map((line, i) => {
                    if (line.startsWith("### ")) return <h3 key={i} style={styles.mdH3}>{line.slice(4)}</h3>;
                    if (line.startsWith("**") && line.endsWith("**")) return <strong key={i} style={styles.mdBold}>{line.slice(2, -2)}</strong>;
                    if (line.startsWith("```")) return <code key={i} style={styles.mdCode}>{line.slice(3)}</code>;
                    if (line.startsWith("- ")) return <div key={i} style={styles.mdLi}>• {line.slice(2)}</div>;
                    return <p key={i} style={styles.mdP}>{line}</p>;
                  })}
                </div>
                {msg.model && msg.role === "assistant" && (
                  <div style={styles.msgMeta}>{msg.model} · {msg.timestamp.toLocaleTimeString()}</div>
                )}
              </div>
            </div>
          ))}

          {isGenerating && (
            <div style={styles.assistantRow}>
              <div style={styles.assistantBubble}>
                <div style={styles.loadingDots}>
                  <span style={{ ...styles.dot, animationDelay: "0s" }}>●</span>
                  <span style={{ ...styles.dot, animationDelay: "0.2s" }}>●</span>
                  <span style={{ ...styles.dot, animationDelay: "0.4s" }}>●</span>
                </div>
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Input area */}
        <div style={styles.inputArea}>
          <div style={styles.inputGlass}>
            <textarea
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Спросите Scorching AI..."
              rows={1}
              style={styles.textarea}
            />
            {isGenerating ? (
              <button onClick={stopGeneration} style={styles.stopBtn} title="Остановить">
                ■
              </button>
            ) : (
              <button
                onClick={sendMessage}
                disabled={!input.trim()}
                style={{ ...styles.sendBtn, opacity: input.trim() ? 1 : 0.3 }}
                title="Отправить"
              >
                ▶
              </button>
            )}
          </div>
          <p style={styles.disclaimer}>
            Scorching AI может ошибаться — проверяйте ответы
          </p>
        </div>
      </main>

      <style>{`
        @keyframes pulse { 0%,100%{opacity:0.3} 50%{opacity:1} }
        @keyframes float1 { 0%,100%{transform:translate(0,0) scale(1)} 50%{transform:translate(30px,-20px) scale(1.05)} }
        @keyframes float2 { 0%,100%{transform:translate(0,0) scale(1)} 50%{transform:translate(-20px,30px) scale(0.95)} }
        @keyframes float3 { 0%,100%{transform:translate(0,0)} 50%{transform:translate(15px,15px)} }
        textarea { font-family: inherit; resize: none; }
        textarea::placeholder { color: rgba(255,255,255,0.35); }
        select option { background: #1a1a2e; color: #fff; }
        ::-webkit-scrollbar { width: 6px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.15); border-radius: 3px; }
      `}</style>
    </div>
  );
}

// ─── Styles ───
const glass = {
  background: "rgba(255,255,255,0.06)",
  backdropFilter: "blur(20px)",
  WebkitBackdropFilter: "blur(20px)",
  border: "1px solid rgba(255,255,255,0.1)",
} as const;

const styles: Record<string, React.CSSProperties> = {
  root: {
    display: "flex", height: "100vh", width: "100%",
    background: "linear-gradient(135deg, #0a0a1a 0%, #0d1117 40%, #0a0f1a 100%)",
    color: "#e8eaed", fontFamily: "'SF Pro Display', -apple-system, system-ui, sans-serif",
    position: "relative", overflow: "hidden",
  },
  bgOrb1: {
    position: "absolute", width: 400, height: 400, borderRadius: "50%",
    background: "radial-gradient(circle, rgba(56,189,248,0.12) 0%, transparent 70%)",
    top: -100, right: -100, animation: "float1 12s ease-in-out infinite", pointerEvents: "none",
  },
  bgOrb2: {
    position: "absolute", width: 350, height: 350, borderRadius: "50%",
    background: "radial-gradient(circle, rgba(168,85,247,0.1) 0%, transparent 70%)",
    bottom: -80, left: -80, animation: "float2 15s ease-in-out infinite", pointerEvents: "none",
  },
  bgOrb3: {
    position: "absolute", width: 250, height: 250, borderRadius: "50%",
    background: "radial-gradient(circle, rgba(249,115,22,0.08) 0%, transparent 70%)",
    top: "40%", left: "50%", animation: "float3 10s ease-in-out infinite", pointerEvents: "none",
  },

  // Sidebar
  sidebar: {
    width: 280, ...glass, borderRight: "1px solid rgba(255,255,255,0.08)",
    display: "flex", flexDirection: "column", zIndex: 10, transition: "0.3s",
    flexShrink: 0,
  },
  sidebarClosed: { width: 0, overflow: "hidden", border: "none", padding: 0 },
  sidebarHeader: {
    display: "flex", justifyContent: "space-between", alignItems: "center",
    padding: "16px 16px 8px",
  },
  logo: { fontSize: 16, fontWeight: 700, letterSpacing: "-0.02em" },
  newChatBtn: {
    margin: "8px 12px", padding: "10px 16px", borderRadius: 12,
    background: "rgba(56,189,248,0.15)", border: "1px solid rgba(56,189,248,0.25)",
    color: "#7dd3fc", cursor: "pointer", fontSize: 14, fontWeight: 500,
    display: "flex", alignItems: "center", gap: 8, transition: "0.2s",
  },
  chatList: { flex: 1, overflowY: "auto", padding: "4px 8px" },
  chatItem: {
    padding: "10px 12px", borderRadius: 10, cursor: "pointer", marginBottom: 2,
    display: "flex", justifyContent: "space-between", alignItems: "center",
    transition: "0.15s", fontSize: 13,
  },
  chatItemActive: { background: "rgba(255,255,255,0.08)" },
  chatItemTitle: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 },
  deleteBtn: {
    background: "none", border: "none", color: "rgba(255,255,255,0.3)",
    cursor: "pointer", fontSize: 12, padding: "2px 4px", opacity: 0.5, transition: "0.2s",
  },

  // Main
  main: { flex: 1, display: "flex", flexDirection: "column", minWidth: 0, zIndex: 5 },

  // Top bar
  topBar: {
    display: "flex", alignItems: "center", padding: "12px 20px",
    borderBottom: "1px solid rgba(255,255,255,0.06)", gap: 12,
  },
  iconBtn: {
    background: "none", border: "none", color: "#e8eaed", cursor: "pointer",
    fontSize: 18, padding: "4px 8px", borderRadius: 6, transition: "0.2s",
  },
  topBarCenter: { flex: 1, display: "flex", alignItems: "center", gap: 16 },
  modelSelect: {
    ...glass, borderRadius: 8, padding: "6px 12px", color: "#e8eaed",
    fontSize: 13, cursor: "pointer", outline: "none",
  },
  thinkingToggle: { display: "flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 13 },
  checkbox: { accentColor: "#f97316" },
  thinkingLabel: { color: "rgba(255,255,255,0.6)" },
  topBarRight: { display: "flex", alignItems: "center", gap: 6 },
  statusDot: {
    width: 8, height: 8, borderRadius: "50%", background: "#22c55e",
    boxShadow: "0 0 8px rgba(34,197,94,0.5)",
  },
  statusText: { fontSize: 12, color: "rgba(255,255,255,0.4)" },

  // Messages
  messagesArea: { flex: 1, overflowY: "auto", padding: "20px 24px" },
  emptyState: {
    display: "flex", flexDirection: "column", alignItems: "center",
    justifyContent: "center", height: "100%", gap: 12, textAlign: "center",
  },
  emptyIcon: { fontSize: 48, marginBottom: 8 },
  emptyTitle: { fontSize: 24, fontWeight: 700, letterSpacing: "-0.03em", margin: 0 },
  emptySubtitle: { color: "rgba(255,255,255,0.4)", maxWidth: 400, fontSize: 14, margin: 0 },
  suggestions: { display: "flex", flexWrap: "wrap", gap: 8, marginTop: 16, justifyContent: "center", maxWidth: 500 },
  suggestionBtn: {
    ...glass, borderRadius: 20, padding: "8px 16px", color: "rgba(255,255,255,0.7)",
    cursor: "pointer", fontSize: 13, transition: "0.2s",
  },

  // Bubbles
  userRow: { display: "flex", justifyContent: "flex-end", marginBottom: 16 },
  assistantRow: { display: "flex", justifyContent: "flex-start", marginBottom: 16 },
  userBubble: {
    maxWidth: "70%", padding: "12px 16px", borderRadius: "18px 18px 4px 18px",
    background: "linear-gradient(135deg, rgba(56,189,248,0.2), rgba(59,130,246,0.15))",
    border: "1px solid rgba(56,189,248,0.2)",
  },
  assistantBubble: {
    maxWidth: "80%", padding: "14px 18px", borderRadius: "18px 18px 18px 4px",
    ...glass,
  },

  // Thinking
  thinkingSection: { marginBottom: 10 },
  thinkingBtn: {
    background: "rgba(249,115,22,0.1)", border: "1px solid rgba(249,115,22,0.2)",
    color: "#fb923c", borderRadius: 10, padding: "6px 12px", cursor: "pointer",
    fontSize: 12, display: "flex", alignItems: "center", gap: 6, width: "100%",
  },
  thinkingIcon: { fontSize: 14 },
  thinkingContent: {
    marginTop: 8, padding: 12, borderRadius: 8,
    background: "rgba(249,115,22,0.05)", border: "1px solid rgba(249,115,22,0.1)",
    maxHeight: 200, overflowY: "auto",
  },
  thinkingPre: {
    margin: 0, fontSize: 12, color: "rgba(255,255,255,0.5)",
    whiteSpace: "pre-wrap", fontFamily: "monospace",
  },

  // Message content
  msgContent: { fontSize: 14, lineHeight: 1.6 },
  mdH3: { fontSize: 15, fontWeight: 600, margin: "8px 0 4px", color: "#7dd3fc" },
  mdBold: { fontWeight: 600, color: "#e8eaed" },
  mdCode: {
    display: "block", background: "rgba(0,0,0,0.3)", padding: "8px 12px",
    borderRadius: 8, fontSize: 12, fontFamily: "'JetBrains Mono', monospace",
    color: "#a5f3fc", margin: "4px 0", overflowX: "auto",
  },
  mdLi: { paddingLeft: 8, margin: "2px 0" },
  mdP: { margin: "4px 0" },
  msgMeta: { fontSize: 11, color: "rgba(255,255,255,0.25)", marginTop: 8, textAlign: "right" as const },

  // Loading
  loadingDots: { display: "flex", gap: 4, padding: "4px 0" },
  dot: { animation: "pulse 1.2s infinite", color: "rgba(255,255,255,0.4)", fontSize: 12 },

  // Input
  inputArea: { padding: "12px 24px 16px" },
  inputGlass: {
    ...glass, borderRadius: 16, display: "flex", alignItems: "flex-end",
    padding: "10px 12px", gap: 8,
  },
  textarea: {
    flex: 1, background: "none", border: "none", color: "#e8eaed", outline: "none",
    fontSize: 14, lineHeight: 1.5, maxHeight: 120, overflowY: "auto",
    padding: "4px 0",
  },
  sendBtn: {
    width: 36, height: 36, borderRadius: "50%",
    background: "linear-gradient(135deg, #3b82f6, #2563eb)", border: "none",
    color: "#fff", cursor: "pointer", fontSize: 14, flexShrink: 0,
    display: "flex", alignItems: "center", justifyContent: "center", transition: "0.2s",
  },
  stopBtn: {
    width: 36, height: 36, borderRadius: "50%",
    background: "rgba(239,68,68,0.2)", border: "1px solid rgba(239,68,68,0.4)",
    color: "#ef4444", cursor: "pointer", fontSize: 14, flexShrink: 0,
    display: "flex", alignItems: "center", justifyContent: "center",
  },
  disclaimer: {
    textAlign: "center" as const, fontSize: 11, color: "rgba(255,255,255,0.2)",
    marginTop: 8,
  },
};
