# GridDispatch Voice

Electrical utility outage, downed-line safety, and field-crew voice dispatch control room powered by **Twilio ConversationRelay**, real-time `AbortController` barge-in interruption, DTMF hazard lockouts, and PII/account-number redacted SCADA handoff.

![GridDispatch Voice Control Room](demo/screenshot.png)

- **Track:** Twilio Voice AI Hackathon — Track 1: The Voice AI Agent
- **Live Interactive Demo (GitHub Pages):** `https://cocvn157.github.io/griddispatch-twilio/`
- **Demo Video (1280x720 H.264 MP4, 29.6s):** `https://cdn.jsdelivr.net/gh/cocvn157/griddispatch-twilio@media/griddispatch-demo.mp4`
- **One-Click Cloud Deploy:** [`render.yaml`](render.yaml)

## Architecture

```
Caller Phone / Field Crew
        │  PSTN / SIP Voice
        ▼
  Twilio Voice Webhook (POST /twiml)
        │  <Connect action="/handoff">
        │    <ConversationRelay url="wss://.../ws/conversation-relay"
        │      dtmfDetection="true" interruptible="true" />
        │  </Connect>
        ▼
  GridDispatch Node + Express + ws Server (src/server/)
        ├─ WS /ws/conversation-relay
        │    ├─ setup       -> binds CallSid, feeder telemetry, masked caller metadata
        │    ├─ prompt      -> deterministic P0–P3 outage triage + streaming { type: "text" }
        │    ├─ interrupt   -> immediate AbortController mid-sentence TTS cancellation
        │    └─ dtmf        -> 1: Medical Priority · 2: Downed-Line Lock · 3: Bucket Crew · 9: Supervisor End
        ├─ WS /ws/ops-feed  -> live control-room wire & receipt telemetry stream
        ├─ GET /api/handoff/:callSid -> PII/account-number redacted SCADA handoff JSON
        └─ POST /handoff    -> redaction audit + OMS webhook + Supervisor <Dial> TwiML
```

## Core Capabilities

1. **Deterministic Outage Safety & Feeder Triage Engine (`src/shared/outageEngine.ts`)**:
   - **`P0_DOWNED_ENERGIZED_LINE`**: Automatically enforces a **35-foot energized safety clearance** callout, blocks automatic reclosers (`OPEN_BREAKER_LOCKOUT` / `DE_ENERGIZED_LOCKED`), expands affected-customer count to the feeder segment, and dispatches emergency first-responder crew (`6–12 min` ETA).
   - **`P1_MEDICAL_BASELINE_OUTAGE`**: Flags life-support oxygen concentrator, ventilator, dialysis, or CPAP/BiPAP outages, logs battery backup reserve, initiates priority feeder switching (`PRIORITY_SWITCH_REROUTE`), and assigns expedited bucket crew.
   - **`P2_TRANSFORMER_ARC_FAULT`**: Detects pole transformer bangs, blue arc flashes, blown cutouts, and partial-voltage brownouts; enforces a 25-foot pole clearance and lateral fuse isolation (`ISOLATE_LATERAL_FUSE`).
   - **`P3_RESIDENTIAL_OUTAGE`**: Verifies smart-meter AMI cluster pings (`VERIFY_AMI_PING`), computes feeder/lateral affected customer counts, storm/wind gust ETR adjustments, and area trouble-truck ETA.
   - **Zero-Key Deterministic Mode + Optional BYO-LLM**: Runs 100% offline in both the Node server and static browser simulator with zero API keys required (`LLM_PROVIDER=deterministic`).

2. **Twilio ConversationRelay Barge-In & DTMF Routing (`src/server/index.ts`, `src/server/twiml.ts`)**:
   - Real `AbortController` token-stream cancellation whenever Twilio emits `{ type: "interrupt" }` or a caller preempts mid-sentence.
   - Multilingual voice support (`en-US`, `vi-VN`, `es-US`) with Google TTS + Deepgram transcription `<Language>` nodes and optional `X-Twilio-Signature` HMAC-SHA1 validation.
   - Utility DTMF routing:
     - `1` — Confirm Life-Support / Medical Priority
     - `2` — Downed Energized Line Hazard Lock (35 ft perimeter + SCADA recloser lockout)
     - `3` — Dispatch Field Bucket Crew
     - `9` — Transfer to Control-Room Supervisor (`{ type: "end", handoffData }` + `<Dial>`)

3. **PII & Utility Account Redaction (`src/shared/redaction.ts`)**:
   - Redacts utility account numbers (`ACCT-***-0194`), smart-meter IDs (`MTR-***-8473`), caller phone numbers (`***-***-0192`), medical device serial numbers (`[REDACTED-MEDICAL-ID]`), and email addresses before emitting `GET /api/handoff/:callSid`, `POST /handoff`, or outbound OMS webhooks.
   - Produces a structured `redactionAudit` block with redaction counters and a deterministic 16-hex integrity hash.

## Quick Start

```bash
npm install
cp .env.example .env

# Run TypeScript check and full test suite (57 tests)
npm run typecheck
npm test

# Build frontend & start unified ConversationRelay + Control Room server on :8787
npm run build
npm start
```

Open `http://127.0.0.1:8787` to launch the **GridDispatch Voice** SCADA Control Room in **Live WebSocket** mode.

## Twilio Voice Webhook Setup

1. Deploy with [`render.yaml`](render.yaml) (or expose local port `8787` with a tunnel).
2. Set your Twilio Phone Number **Voice Configuration → A Call Comes In** webhook (`HTTP POST`) to:
   `https://<your-host>/twiml?lang=en-US&feederId=FDR-402`
3. Optionally configure `VERIFY_TWILIO_SIGNATURE=true` and your `TWILIO_AUTH_TOKEN` in Render environment variables.

## Verification

- **TypeScript (`tsc --noEmit`):** `0` errors
- **Vitest (`vitest run`):** `57` tests passing (`35` deterministic triage, safety checklist, multilingual, & PII redaction unit tests + `22` TwiML/HTTP/live WebSocket `/ws/conversation-relay` & `/ws/ops-feed` integration tests)
- **Browser Audit (Playwright Chrome `1280x720` & `390x844`):** `0` console errors, `0` page errors, `0` horizontal overflow

## License

MIT — see [LICENSE](LICENSE).
