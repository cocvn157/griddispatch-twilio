# Devpost Submission Draft — GridDispatch Voice

- **Project Name:** GridDispatch Voice
- **Tagline:** Electrical utility outage & downed-line safety voice AI dispatcher built on Twilio ConversationRelay with real-time barge-in interruption, DTMF hazard lockouts, and PII-redacted SCADA handoff.
- **Track:** Track 1: The Voice AI Agent
- **GitHub Repository:** `https://github.com/cocvn157/griddispatch-twilio`
- **Live Interactive Demo (GitHub Pages):** `https://cocvn157.github.io/griddispatch-twilio/`
- **Demo Video (1280x720 MP4):** `https://cdn.jsdelivr.net/gh/cocvn157/griddispatch-twilio@media/griddispatch-demo.mp4`

## Inspiration

During severe windstorms, electrical utility call centers are flooded within minutes by callers reporting everything from routine residential blackouts to sparking 12.47 kV downed conductors and life-support battery emergencies. Traditional IVR trees trap panicked callers in static menus while energized lines remain live on wet pavement. We built **GridDispatch Voice** on **Twilio ConversationRelay** so callers can speak naturally in `en-US`, `vi-VN`, or `es-US`, interrupt the agent mid-sentence when conditions change, trigger instant SCADA hazard lockouts, and hand off PII-redacted outage tickets straight to control-room supervisors.

## What It Does

1. **Answers Emergency Outage Calls via `<Connect><ConversationRelay>` (`POST /twiml`)**: Configures Google TTS + Deepgram transcription across `en-US`, `vi-VN`, and `es-US` with `interruptible="true"` and `dtmfDetection="true"`, plus optional HMAC-SHA1 `X-Twilio-Signature` verification.
2. **Runs Deterministic Outage Safety & Feeder Triage (`WS /ws/conversation-relay`)**:
   - Classifies calls across four strict operational tiers: `P0_DOWNED_ENERGIZED_LINE` (auto-enforces 35-foot energized safety perimeter + SCADA `OPEN_BREAKER_LOCKOUT`), `P1_MEDICAL_BASELINE_OUTAGE` (life-support / oxygen / ventilator priority switching), `P2_TRANSFORMER_ARC_FAULT` (25-foot clearance + lateral cutout isolation), and `P3_RESIDENTIAL_OUTAGE` (smart-meter AMI cluster verification).
   - Computes feeder and lateral affected customer counts, storm/wind-adjusted ETR, bucket crew unit assignment & ETA, and a structured safety checklist.
3. **Supports Real-Time Caller Barge-In (`interrupt` + `AbortController`)**: Aborts active ConversationRelay TTS token streaming mid-sentence whenever the caller interrupts (`{ type: "interrupt" }`) or submits an urgent update.
4. **Routes Utility DTMF Safety Controls (`1 / 2 / 3 / 9`)**:
   - `1`: Confirm Life-Support / Medical Baseline Priority
   - `2`: Engage Downed Energized Line Hazard Lock (35 ft clearance + SCADA recloser lockout)
   - `3`: Dispatch Field Bucket Crew with live ETA
   - `9`: Transfer to Control-Room Supervisor (`{ type: "end", handoffData }` + `<Dial>` TwiML)
5. **Protects Customer & Medical Privacy (`GET /api/handoff/:callSid` & `POST /handoff`)**: Redacts utility account numbers, smart-meter IDs, callback phone numbers, medical device serials, and email addresses, attaching a deterministic 16-hex `redactionAudit` hash before any OMS webhook or supervisor handoff.

## How We Built It

- **Backend (`src/server/` + `src/shared/`):** Node.js, TypeScript, Express, and `ws` implementing Twilio ConversationRelay webhooks, HMAC-SHA1 signature verification, deterministic utility safety triage (with optional BYO-LLM phrasing), `AbortController` token streaming, `/ws/ops-feed` live telemetry broadcast, and `GET /api/handoff/:callSid`.
- **Frontend (`src/web/`):** React 19, Vite, Lucide icons, bundled IBM Plex Sans & IBM Plex Mono fonts (`tabular-nums`), and an interactive SVG Feeder One-Line Schematic with live SCADA breaker state and 35-foot energized exclusion zone rendering. Works in both Live WebSocket mode and zero-backend Offline Simulator mode.
- **Testing & Verification:** 57 Vitest tests (35 deterministic triage & PII redaction unit tests + 22 TwiML, HTTP, and live loopback WebSocket integration tests), `0` TypeScript errors, and Playwright Chrome verification at `1280x720` and `390x844` with `0` console/page errors and `0` horizontal overflow.

## Built With

- Twilio Voice & ConversationRelay (`<Connect><ConversationRelay>`)
- TypeScript, Node.js, Express, `ws`
- React 19, Vite, SVG SCADA Schematics, Vitest
