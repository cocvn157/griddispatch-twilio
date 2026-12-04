import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  FileJson,
  PhoneForwarded,
  Radio,
  RotateCcw,
  Send,
  ShieldAlert,
  Square,
  Terminal,
  Truck,
  Zap
} from "lucide-react";
import { OUTAGE_SCENARIOS, type OutageScenario } from "../shared/feederScenarios.js";
import { OutageDispatchSession } from "../shared/outageEngine.js";
import type {
  DispatchCallReceipt,
  HandoffPayload,
  IncomingRelayMessage,
  OutagePriority,
  SupportedLanguage,
  WireFrameEvent
} from "../shared/protocol.js";
import { FeederSchematic } from "./components/FeederSchematic.js";
import { VoiceActivityBar } from "./components/VoiceActivityBar.js";

type InspectorTab = "handoff" | "twiml" | "wire";

function formatPriorityShort(priority: OutagePriority): string {
  switch (priority) {
    case "P0_DOWNED_ENERGIZED_LINE":
      return "P0 Downed Line";
    case "P1_MEDICAL_BASELINE_OUTAGE":
      return "P1 Medical Priority";
    case "P2_TRANSFORMER_ARC_FAULT":
      return "P2 Arc Fault";
    case "P3_RESIDENTIAL_OUTAGE":
      return "P3 Residential";
  }
}

function buildPreviewTwiml(host: string, lang: SupportedLanguage, feederId: string): string {
  const isLocal = host.startsWith("localhost") || host.startsWith("127.0.0.1");
  const wsProto = isLocal ? "ws" : "wss";
  const httpProto = isLocal ? "http" : "https";
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect action="${httpProto}://${host}/handoff">
    <ConversationRelay
      url="${wsProto}://${host}/ws/conversation-relay"
      ttsProvider="Google"
      transcriptionProvider="Deepgram"
      language="${lang}"
      interruptible="true"
      dtmfDetection="true">
      <Language code="en-US" ttsProvider="Google" transcriptionProvider="Deepgram" />
      <Language code="vi-VN" ttsProvider="Google" transcriptionProvider="Deepgram" />
      <Language code="es-US" ttsProvider="Google" transcriptionProvider="Deepgram" />
      <Parameter name="language" value="${lang}" />
      <Parameter name="feederId" value="${feederId}" />
    </ConversationRelay>
  </Connect>
</Response>`;
}

export default function App() {
  const [selectedScenario, setSelectedScenario] = useState<OutageScenario>(OUTAGE_SCENARIOS[0]);
  const [language, setLanguage] = useState<SupportedLanguage>("en-US");
  const [mode, setMode] = useState<"live-ws" | "offline-sim">("offline-sim");
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("handoff");
  const [promptDraft, setPromptDraft] = useState<string>("");

  const [streaming, setStreaming] = useState(false);
  const [streamingBuffer, setStreamingBuffer] = useState("");
  const [tokensSent, setTokensSent] = useState(0);
  const [wireLog, setWireLog] = useState<WireFrameEvent[]>([]);
  const [liveHandoff, setLiveHandoff] = useState<HandoffPayload | null>(null);

  const localSessionRef = useRef<OutageDispatchSession>(new OutageDispatchSession());
  const localAbortRef = useRef<AbortController | null>(null);
  const wsRelayRef = useRef<WebSocket | null>(null);
  const wsOpsRef = useRef<WebSocket | null>(null);
  const transcriptBoxRef = useRef<HTMLDivElement | null>(null);

  const [receipt, setReceipt] = useState<DispatchCallReceipt>(() => {
    const s = localSessionRef.current;
    return s.getReceipt();
  });

  const appendWire = useCallback((evt: WireFrameEvent) => {
    setWireLog((prev) => [evt, ...prev].slice(0, 40));
  }, []);

  const syncServerHandoff = useCallback(async (callSid: string) => {
    try {
      const res = await fetch(`/api/handoff/${encodeURIComponent(callSid)}`);
      if (res.ok) {
        const data = (await res.json()) as { handoffPacket?: HandoffPayload };
        if (data.handoffPacket) {
          setLiveHandoff(data.handoffPacket);
        }
      }
    } catch {
      // Fallback to receipt handoff if server is unavailable
    }
  }, []);

  const initOfflineScenario = useCallback(
    async (
      scenario: OutageScenario,
      lang: SupportedLanguage,
      withInitialReport = true
    ) => {
      if (localAbortRef.current) {
        localAbortRef.current.abort();
        localAbortRef.current = null;
      }
      setStreaming(false);
      setStreamingBuffer("");
      setTokensSent(0);

      const session = new OutageDispatchSession();
      localSessionRef.current = session;
      const callSid = `CA-GD-${scenario.telemetry.feederId.replace(/[^A-Z0-9]/g, "")}-${Math.random()
        .toString(16)
        .slice(2, 6)
        .toUpperCase()}`;

      const setupRes = await session.handleMessage({
        type: "setup",
        callSid,
        from: scenario.callerPhone,
        customParameters: {
          scenarioId: scenario.id,
          feederId: scenario.telemetry.feederId,
          language: lang,
          poleTag: scenario.callerContext.poleTag,
          callerLocation: scenario.callerContext.callerLocation,
          accountNumber: scenario.callerContext.accountNumber,
          meterNumber: scenario.callerContext.meterNumber,
          medicalBaselineEnrolled: String(scenario.callerContext.medicalBaselineEnrolled)
        }
      });

      let allEvents = [...setupRes.events];
      if (withInitialReport) {
        const promptRes = await session.handleMessage({
          type: "prompt",
          voicePrompt: scenario.sampleCallerUtterance,
          lang
        });
        allEvents = [...promptRes.events.reverse(), ...allEvents];
        setTokensSent(promptRes.tokens.length);
      }

      setWireLog(allEvents);
      const handoff = session.buildRedactedHandoff();
      setLiveHandoff(handoff);
      setReceipt(session.getReceipt());
    },
    []
  );

  const connectLiveScenario = useCallback(
    (scenario: OutageScenario, lang: SupportedLanguage, withInitialReport = true) => {
      if (wsRelayRef.current) {
        wsRelayRef.current.close();
        wsRelayRef.current = null;
      }
      if (wsOpsRef.current) {
        wsOpsRef.current.close();
        wsOpsRef.current = null;
      }
      setStreaming(false);
      setStreamingBuffer("");
      setTokensSent(0);
      setWireLog([]);

      const wsProto = window.location.protocol === "https:" ? "wss" : "ws";
      const wsBase = `${wsProto}://${window.location.host}`;
      const callSid = `CA-GD-${scenario.telemetry.feederId.replace(/[^A-Z0-9]/g, "")}-${Math.random()
        .toString(16)
        .slice(2, 6)
        .toUpperCase()}`;

      const opsWs = new WebSocket(`${wsBase}/ws/ops-feed`);
      wsOpsRef.current = opsWs;
      opsWs.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type: "wire" | "receipt";
            event?: WireFrameEvent;
            receipt?: DispatchCallReceipt;
          };
          if (msg.type === "wire" && msg.event && msg.event.callSid === callSid) {
            appendWire(msg.event);
          }
          if (msg.type === "receipt" && msg.receipt && msg.receipt.callSid === callSid) {
            setReceipt(msg.receipt);
            if (msg.receipt.handoff) {
              setLiveHandoff(msg.receipt.handoff);
            } else {
              void syncServerHandoff(callSid);
            }
          }
        } catch {
          // Ignore malformed frame
        }
      };

      const relayWs = new WebSocket(`${wsBase}/ws/conversation-relay`);
      wsRelayRef.current = relayWs;

      relayWs.onopen = () => {
        const setupMsg: IncomingRelayMessage = {
          type: "setup",
          callSid,
          from: scenario.callerPhone,
          customParameters: {
            scenarioId: scenario.id,
            feederId: scenario.telemetry.feederId,
            language: lang,
            poleTag: scenario.callerContext.poleTag,
            callerLocation: scenario.callerContext.callerLocation,
            accountNumber: scenario.callerContext.accountNumber,
            meterNumber: scenario.callerContext.meterNumber,
            medicalBaselineEnrolled: String(scenario.callerContext.medicalBaselineEnrolled)
          }
        };
        relayWs.send(JSON.stringify(setupMsg));
        if (withInitialReport) {
          setTimeout(() => {
            if (relayWs.readyState === WebSocket.OPEN) {
              relayWs.send(
                JSON.stringify({
                  type: "prompt",
                  voicePrompt: scenario.sampleCallerUtterance,
                  lang
                })
              );
            }
          }, 80);
        }
        setTimeout(() => void syncServerHandoff(callSid), 240);
      };

      relayWs.onmessage = (ev) => {
        try {
          const frame = JSON.parse(String(ev.data)) as {
            type: string;
            token?: string;
            last?: boolean;
            handoffData?: string;
          };
          if (frame.type === "text" && typeof frame.token === "string") {
            setStreaming(!frame.last);
            setTokensSent((n) => n + 1);
            setStreamingBuffer((prev) => (frame.last ? "" : prev + frame.token));
          } else if (frame.type === "end" && frame.handoffData) {
            setStreaming(false);
            setStreamingBuffer("");
            try {
              setLiveHandoff(JSON.parse(frame.handoffData) as HandoffPayload);
            } catch {
              // Ignore parse failure
            }
          }
        } catch {
          // Ignore parse failure
        }
      };

      relayWs.onerror = () => {
        setMode("offline-sim");
        void initOfflineScenario(scenario, lang);
      };
    },
    [appendWire, initOfflineScenario, syncServerHandoff]
  );

  // Detect backend availability cleanly without 404 console noise on static GitHub Pages
  useEffect(() => {
    const host = window.location.hostname;
    const isStaticHost =
      window.location.protocol === "file:" ||
      host.endsWith(".github.io") ||
      host === "github.io";

    if (isStaticHost) {
      setMode("offline-sim");
      void initOfflineScenario(OUTAGE_SCENARIOS[0], "en-US");
      return;
    }

    let cancelled = false;
    fetch("/api/health")
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { ok?: boolean; service?: string } | null) => {
        if (cancelled) return;
        if (json?.ok && json.service === "griddispatch-twilio") {
          setMode("live-ws");
          connectLiveScenario(OUTAGE_SCENARIOS[0], "en-US");
        } else {
          setMode("offline-sim");
          void initOfflineScenario(OUTAGE_SCENARIOS[0], "en-US");
        }
      })
      .catch(() => {
        if (cancelled) return;
        setMode("offline-sim");
        void initOfflineScenario(OUTAGE_SCENARIOS[0], "en-US");
      });

    return () => {
      cancelled = true;
      wsRelayRef.current?.close();
      wsOpsRef.current?.close();
      localAbortRef.current?.abort();
    };
  }, [connectLiveScenario, initOfflineScenario]);

  useEffect(() => {
    const box = transcriptBoxRef.current;
    if (box) {
      box.scrollTop = box.scrollHeight;
    }
  }, [receipt.transcript.length, streamingBuffer]);

  const sendRelayMessage = useCallback(
    async (msg: IncomingRelayMessage) => {
      if (mode === "live-ws" && wsRelayRef.current?.readyState === WebSocket.OPEN) {
        if (msg.type === "prompt" || msg.type === "dtmf") {
          setStreaming(true);
          setStreamingBuffer("");
        }
        if (msg.type === "interrupt") {
          setStreaming(false);
          setStreamingBuffer("");
        }
        wsRelayRef.current.send(JSON.stringify(msg));
        return;
      }

      // Offline browser simulator with real AbortController token streaming
      const session = localSessionRef.current;
      if (msg.type === "interrupt") {
        if (localAbortRef.current) {
          localAbortRef.current.abort();
          localAbortRef.current = null;
        }
        setStreaming(false);
        setStreamingBuffer("");
        const out = await session.handleMessage(msg);
        for (const evt of out.events) appendWire(evt);
        setReceipt(out.receipt);
        setLiveHandoff(session.buildRedactedHandoff());
        return;
      }

      if (localAbortRef.current) {
        localAbortRef.current.abort();
        localAbortRef.current = null;
      }

      const out = await session.handleMessage(msg);
      for (const evt of out.events) appendWire(evt);
      setReceipt(out.receipt);
      setLiveHandoff(out.handoff || session.buildRedactedHandoff());

      if (out.tokens.length > 0) {
        const controller = new AbortController();
        localAbortRef.current = controller;
        setStreaming(true);
        setStreamingBuffer("");

        for (let i = 0; i < out.tokens.length; i++) {
          if (controller.signal.aborted) break;
          const isLast = i === out.tokens.length - 1;
          setTokensSent((n) => n + 1);
          setStreamingBuffer((prev) => prev + out.tokens[i]);

          if (!isLast) {
            await new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, 65);
              controller.signal.addEventListener(
                "abort",
                () => {
                  clearTimeout(timer);
                  resolve();
                },
                { once: true }
              );
            });
          }
        }

        if (!controller.signal.aborted) {
          setStreaming(false);
          setStreamingBuffer("");
        }
        if (localAbortRef.current === controller) {
          localAbortRef.current = null;
        }
      }
    },
    [appendWire, mode]
  );

  const handleSelectScenario = useCallback(
    (scenario: OutageScenario) => {
      setSelectedScenario(scenario);
      setPromptDraft("");
      if (mode === "live-ws") {
        connectLiveScenario(scenario, language);
      } else {
        void initOfflineScenario(scenario, language);
      }
    },
    [connectLiveScenario, initOfflineScenario, language, mode]
  );

  const handleLanguageChange = useCallback(
    (nextLang: SupportedLanguage) => {
      setLanguage(nextLang);
      if (mode === "live-ws") {
        connectLiveScenario(selectedScenario, nextLang);
      } else {
        void initOfflineScenario(selectedScenario, nextLang);
      }
    },
    [connectLiveScenario, initOfflineScenario, mode, selectedScenario]
  );

  const handleResetSession = useCallback(() => {
    setPromptDraft("");
    if (mode === "live-ws") {
      connectLiveScenario(selectedScenario, language, false);
    } else {
      void initOfflineScenario(selectedScenario, language, false);
    }
  }, [connectLiveScenario, initOfflineScenario, language, mode, selectedScenario]);

  const handleInterrupt = useCallback(() => {
    void sendRelayMessage({
      type: "interrupt",
      durationUntilInterruptMs: 185,
      utteranceUntilInterrupt: streamingBuffer
    });
  }, [sendRelayMessage, streamingBuffer]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && streaming) {
        e.preventDefault();
        handleInterrupt();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleInterrupt, streaming]);

  const handleSendPrompt = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      setPromptDraft("");
      void sendRelayMessage({
        type: "prompt",
        voicePrompt: trimmed,
        lang: language
      });
    },
    [language, sendRelayMessage]
  );

  const handleDtmf = useCallback(
    (digit: string) => {
      void sendRelayMessage({ type: "dtmf", digit });
    },
    [sendRelayMessage]
  );

  const handleUpdateTelemetry = useCallback(
    async (patch: { windGustMph?: number; rainStormActive?: boolean }) => {
      if (mode === "live-ws") {
        try {
          const res = await fetch("/api/telemetry", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              callSid: receipt.callSid,
              telemetry: patch
            })
          });
          if (res.ok) {
            const json = (await res.json()) as { receipt?: DispatchCallReceipt };
            if (json.receipt) setReceipt(json.receipt);
            void syncServerHandoff(receipt.callSid);
            return;
          }
        } catch {
          // Fall through to local update
        }
      }
      const updated = localSessionRef.current.updateTelemetry(patch);
      setReceipt(updated);
      setLiveHandoff(localSessionRef.current.buildRedactedHandoff());
    },
    [mode, receipt.callSid, syncServerHandoff]
  );

  const displayHandoff = liveHandoff || receipt.handoff;
  const hostForTwiml = useMemo(() => {
    if (typeof window === "undefined") return "localhost:8787";
    return window.location.host || "localhost:8787";
  }, []);

  const twimlXml = useMemo(
    () => buildPreviewTwiml(hostForTwiml, language, receipt.telemetry.feederId),
    [hostForTwiml, language, receipt.telemetry.feederId]
  );

  const isP0 = receipt.assessment.priority === "P0_DOWNED_ENERGIZED_LINE";
  const isP1 = receipt.assessment.priority === "P1_MEDICAL_BASELINE_OUTAGE";

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <Zap size={16} strokeWidth={1.75} />
          </div>
          <div className="brand-text">
            <span className="brand-name">GridDispatch Voice</span>
            <span className="brand-feeder">
              {receipt.telemetry.feederId} · {receipt.telemetry.voltageKv.toFixed(2)} kV ·{" "}
              {receipt.callSid}
            </span>
          </div>
        </div>

        <div className="topbar-controls">
          <div className="mode-indicator" title="Twilio ConversationRelay transport">
            <span
              className={`status-dot ${
                mode === "live-ws" ? "" : "status-dot--amber"
              }`}
            />
            <span>{mode === "live-ws" ? "Live WebSocket" : "Offline Simulator"}</span>
          </div>

          <select
            aria-label="ConversationRelay language"
            className="lang-select"
            value={language}
            onChange={(e) => handleLanguageChange(e.target.value as SupportedLanguage)}
          >
            <option value="en-US">English (en-US)</option>
            <option value="vi-VN">Tiếng Việt (vi-VN)</option>
            <option value="es-US">Español (es-US)</option>
          </select>

          <button
            type="button"
            className="btn btn--primary"
            onClick={handleResetSession}
          >
            <RotateCcw size={16} strokeWidth={1.5} />
            <span>New call</span>
          </button>
        </div>
      </header>

      <main className="main-content">
        {/* KPI Strip — strict numbers, no sparklines */}
        <section className="kpi-grid" aria-label="Outage dispatch summary">
          <div className={`kpi-card ${isP0 ? "kpi-card--p0" : isP1 ? "kpi-card--p1" : ""}`}>
            <span className="kpi-label">Outage priority</span>
            <span
              className={`kpi-value ${
                isP0 ? "kpi-value--danger" : isP1 ? "kpi-value--amber" : ""
              }`}
            >
              {formatPriorityShort(receipt.assessment.priority)}
            </span>
            <span className="kpi-sub">
              {receipt.assessment.clearanceFeet > 0
                ? `${receipt.assessment.clearanceFeet} ft clearance enforced`
                : receipt.assessment.medicalPriorityConfirmed
                  ? "Life-support priority locked"
                  : "Standard AMI verification"}
            </span>
          </div>

          <div className="kpi-card">
            <span className="kpi-label">Affected customers</span>
            <span className="kpi-value">
              {receipt.assessment.affectedCustomers.toLocaleString()}
            </span>
            <span className="kpi-sub">
              of {receipt.assessment.feederCustomerCount.toLocaleString()} on{" "}
              {receipt.telemetry.feederId}
            </span>
          </div>

          <div className="kpi-card">
            <span className="kpi-label">Estimated restoration</span>
            <span className="kpi-value">
              {receipt.assessment.estimatedRestorationMin} min
            </span>
            <span className="kpi-sub">{receipt.assessment.etrLabel}</span>
          </div>

          <div className="kpi-card">
            <span className="kpi-label">Field crew ETA</span>
            <span className="kpi-value">{receipt.assessment.crewEtaMin} min</span>
            <span className="kpi-sub">
              {receipt.assessment.crewUnitId} ·{" "}
              {receipt.assessment.crewDispatchStatus.replace(/_/g, " ").toLowerCase()}
            </span>
          </div>
        </section>

        <div className="workspace-grid">
          {/* Left Column: Schematic + Live ConversationRelay Stream */}
          <div className="column-stack">
            <section className="panel" aria-label="Feeder schematic and outage scenarios">
              <FeederSchematic
                telemetry={receipt.telemetry}
                callerContext={receipt.callerContext}
                assessment={receipt.assessment}
              />

              <div className="scenario-grid" role="group" aria-label="Select outage scenario">
                {OUTAGE_SCENARIOS.map((sc) => {
                  const active = sc.id === selectedScenario.id;
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      className={`scenario-btn ${active ? "scenario-btn--active" : ""}`}
                      onClick={() => handleSelectScenario(sc)}
                    >
                      <span
                        className={`scenario-tag ${
                          sc.id === "p0-downed-line" ? "scenario-tag--p0" : ""
                        }`}
                      >
                        {sc.shortTag} · {sc.telemetry.feederId}
                      </span>
                      <span className="scenario-name">{sc.label}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="panel" aria-label="Twilio ConversationRelay voice stream">
              <div className="panel-header">
                <h2 className="panel-title">Voice stream and barge-in console</h2>
                <span className="panel-meta">
                  Caller {receipt.callerMasked} · {receipt.callerContext.poleTag}
                </span>
              </div>

              <VoiceActivityBar
                streaming={streaming}
                interrupted={receipt.callState === "interrupted"}
                escalated={receipt.callState === "escalated"}
                bargeInCount={receipt.bargeInCount}
                tokensSent={tokensSent}
              />

              <div
                ref={transcriptBoxRef}
                className="transcript-box"
                aria-label="Call transcript"
              >
                {receipt.transcript.map((entry) => (
                  <div
                    key={entry.id}
                    className={`transcript-row transcript-row--${entry.role}`}
                  >
                    <div className="transcript-row-head">
                      <span className="transcript-role">
                        {entry.role === "caller"
                          ? "Caller"
                          : entry.role === "dispatcher"
                            ? "GridDispatch AI"
                            : "Control Room"}
                      </span>
                      {entry.interrupted ? (
                        <span className="transcript-interrupted">
                          Interrupted mid-stream
                        </span>
                      ) : null}
                    </div>
                    <p className="transcript-text">{entry.text}</p>
                  </div>
                ))}

                {streaming && streamingBuffer ? (
                  <div className="transcript-row transcript-row--dispatcher">
                    <div className="transcript-row-head">
                      <span className="transcript-role">GridDispatch AI (streaming)</span>
                    </div>
                    <p className="transcript-text">{streamingBuffer}</p>
                  </div>
                ) : null}
              </div>

              <div className="prompt-actions-row">
                <button
                  type="button"
                  className="btn"
                  onClick={() => handleSendPrompt(selectedScenario.sampleCallerUtterance)}
                >
                  <Radio size={16} strokeWidth={1.5} />
                  <span>Send caller report</span>
                </button>

                <button
                  type="button"
                  className="btn btn--quiet"
                  onClick={() => handleSendPrompt(selectedScenario.bargeInFollowUp)}
                >
                  <AlertTriangle size={16} strokeWidth={1.5} />
                  <span>Send urgent follow-up</span>
                </button>

                <button
                  type="button"
                  className="btn btn--danger"
                  onClick={handleInterrupt}
                  disabled={!streaming}
                >
                  <Square size={16} strokeWidth={1.5} />
                  <span>Barge-in interrupt</span>
                  <span className="keycap keycap--danger">ESC</span>
                </button>
              </div>

              <form
                className="prompt-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSendPrompt(promptDraft);
                }}
              >
                <input
                  type="text"
                  className="prompt-input"
                  value={promptDraft}
                  onChange={(e) => setPromptDraft(e.target.value)}
                  placeholder="Type a caller utterance (for example, downed wire sparking on Cedar Ridge Rd)"
                  aria-label="Caller utterance"
                />
                <button type="submit" className="btn btn--primary">
                  <Send size={16} strokeWidth={1.5} />
                  <span>Send prompt</span>
                </button>
              </form>
            </section>
          </div>

          {/* Right Column: DTMF Keypad, Safety Checklist, Redacted Handoff & Wire Inspector */}
          <div className="column-stack">
            <section className="panel" aria-label="DTMF safety routing">
              <div className="panel-header">
                <h2 className="panel-title">DTMF safety routing</h2>
                <span className="panel-meta">
                  History:{" "}
                  {receipt.dtmfHistory.length > 0
                    ? receipt.dtmfHistory.join(" · ")
                    : "None"}
                </span>
              </div>

              <div className="dtmf-grid">
                <button
                  type="button"
                  className={`dtmf-btn ${
                    receipt.assessment.medicalPriorityConfirmed ? "dtmf-btn--active" : ""
                  }`}
                  onClick={() => handleDtmf("1")}
                >
                  <span className="keycap keycap--amber">1</span>
                  <span className="dtmf-copy">
                    <span className="dtmf-title">Life-support priority</span>
                    <span className="dtmf-desc">Lock P1 medical baseline</span>
                  </span>
                </button>

                <button
                  type="button"
                  className={`dtmf-btn dtmf-btn--danger ${
                    receipt.assessment.hazardLocked ? "dtmf-btn--active" : ""
                  }`}
                  onClick={() => handleDtmf("2")}
                >
                  <span className="keycap keycap--danger">2</span>
                  <span className="dtmf-copy">
                    <span className="dtmf-title">Downed line lock</span>
                    <span className="dtmf-desc">35 ft zone and SCADA open</span>
                  </span>
                </button>

                <button
                  type="button"
                  className={`dtmf-btn ${
                    receipt.assessment.bucketCrewDispatched ? "dtmf-btn--active" : ""
                  }`}
                  onClick={() => handleDtmf("3")}
                >
                  <span className="keycap">3</span>
                  <span className="dtmf-copy">
                    <span className="dtmf-title">Dispatch bucket crew</span>
                    <span className="dtmf-desc">
                      Roll {receipt.assessment.crewUnitId}
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  className="dtmf-btn dtmf-btn--danger"
                  onClick={() => handleDtmf("9")}
                >
                  <span className="keycap keycap--danger">9</span>
                  <span className="dtmf-copy">
                    <span className="dtmf-title">Control-room supervisor</span>
                    <span className="dtmf-desc">Redacted handoff transfer</span>
                  </span>
                </button>
              </div>
            </section>

            <section className="panel" aria-label="Safety clearance checklist">
              <div className="panel-header">
                <h2 className="panel-title">Outage safety protocol</h2>
                <span className="panel-meta">{receipt.assessment.scadaAction}</span>
              </div>

              <div className={`safety-banner ${isP0 ? "safety-banner--p0" : ""}`}>
                {receipt.assessment.callerSafetyInstruction}
              </div>

              <ul className="checklist">
                {receipt.assessment.safetyChecklist.map((item) => (
                  <li key={item.id} className="checklist-item">
                    <div className="checklist-left">
                      {item.status === "ENFORCED" ? (
                        <ShieldAlert size={16} strokeWidth={1.5} color="#FCA5A5" />
                      ) : item.status === "VERIFIED" ? (
                        <CheckCircle2 size={16} strokeWidth={1.5} color="#86EFAC" />
                      ) : item.id === "crew-dispatch" ? (
                        <Truck size={16} strokeWidth={1.5} color="#FCD34D" />
                      ) : (
                        <PhoneForwarded size={16} strokeWidth={1.5} color="#94A3B8" />
                      )}
                      <span className="checklist-label">{item.label}</span>
                    </div>
                    <span
                      className={`checklist-status checklist-status--${item.status.toLowerCase()}`}
                    >
                      {item.status}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="telemetry-bar">
                <label className="telemetry-control">
                  <span>Wind gust {receipt.telemetry.windGustMph} mph</span>
                  <input
                    type="range"
                    min={5}
                    max={70}
                    value={receipt.telemetry.windGustMph}
                    onChange={(e) =>
                      void handleUpdateTelemetry({ windGustMph: Number(e.target.value) })
                    }
                  />
                </label>

                <label className="telemetry-control">
                  <input
                    type="checkbox"
                    checked={receipt.telemetry.rainStormActive}
                    onChange={(e) =>
                      void handleUpdateTelemetry({ rainStormActive: e.target.checked })
                    }
                  />
                  <span>Active storm conditions</span>
                </label>
              </div>
            </section>

            <section className="panel" aria-label="SCADA handoff and TwiML inspector">
              <div className="tabs-row" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={inspectorTab === "handoff"}
                  className={`tab-btn ${inspectorTab === "handoff" ? "tab-btn--active" : ""}`}
                  onClick={() => setInspectorTab("handoff")}
                >
                  <FileJson size={16} strokeWidth={1.5} />
                  <span>Redacted handoff</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={inspectorTab === "twiml"}
                  className={`tab-btn ${inspectorTab === "twiml" ? "tab-btn--active" : ""}`}
                  onClick={() => setInspectorTab("twiml")}
                >
                  <Code2 size={16} strokeWidth={1.5} />
                  <span>TwiML XML</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={inspectorTab === "wire"}
                  className={`tab-btn ${inspectorTab === "wire" ? "tab-btn--active" : ""}`}
                  onClick={() => setInspectorTab("wire")}
                >
                  <Terminal size={16} strokeWidth={1.5} />
                  <span>Wire frames ({wireLog.length})</span>
                </button>
              </div>

              {inspectorTab === "handoff" && displayHandoff ? (
                <>
                  <div className="audit-strip">
                    <span className="audit-pill">
                      Account {displayHandoff.accountMasked}
                    </span>
                    <span className="audit-pill">
                      Meter {displayHandoff.meterMasked}
                    </span>
                    <span className="audit-pill">
                      Phones masked {displayHandoff.redactionAudit.phoneNumbersMasked}
                    </span>
                    <span className="audit-pill">
                      Hash {displayHandoff.redactionAudit.redactionHash.slice(0, 10)}
                    </span>
                  </div>
                  <pre className="code-view">
                    {JSON.stringify(displayHandoff, null, 2)}
                  </pre>
                </>
              ) : null}

              {inspectorTab === "twiml" ? (
                <pre className="code-view">{twimlXml}</pre>
              ) : null}

              {inspectorTab === "wire" ? (
                <div className="wire-list">
                  {wireLog.length === 0 ? (
                    <span className="panel-meta">No wire frames recorded yet</span>
                  ) : (
                    wireLog.map((evt) => (
                      <div key={evt.id} className="wire-row">
                        <span
                          className={`wire-dir--${evt.direction.toLowerCase()}`}
                        >
                          {evt.direction}
                        </span>
                        <span className="wire-type">{evt.eventType}</span>
                        <span className="wire-summary">{evt.summary}</span>
                      </div>
                    ))
                  )}
                </div>
              ) : null}
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
