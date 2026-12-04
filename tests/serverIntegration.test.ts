import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import {
  startGridDispatchServer,
  type GridDispatchServerHandle
} from "../src/server/index.js";
import {
  buildConversationRelayTwiml,
  buildHandoffTwiml,
  computeTwilioSignature,
  escapeXml,
  verifyTwilioSignature
} from "../src/server/twiml.js";

const handles: GridDispatchServerHandle[] = [];

afterEach(async () => {
  while (handles.length > 0) {
    const h = handles.pop();
    if (h) await h.close();
  }
});

describe("TwiML builder & Twilio HMAC-SHA1 signature verification", () => {
  it("escapes XML special characters safely", () => {
    expect(escapeXml(`a & b <c> "d" 'e'`)).toBe(
      "a &amp; b &lt;c&gt; &quot;d&quot; &apos;e&apos;"
    );
  });

  it("generates valid ConversationRelay TwiML with dtmfDetection, interruptible, and Language nodes", () => {
    const xml = buildConversationRelayTwiml({
      wsUrl: "wss://grid.example.com/ws/conversation-relay",
      handoffActionUrl: "https://grid.example.com/handoff",
      language: "vi-VN",
      feederId: "FDR-402"
    });
    expect(xml).toContain("<Response>");
    expect(xml).toContain('<Connect action="https://grid.example.com/handoff">');
    expect(xml).toContain(
      '<ConversationRelay url="wss://grid.example.com/ws/conversation-relay"'
    );
    expect(xml).toContain('interruptible="true"');
    expect(xml).toContain('dtmfDetection="true"');
    expect(xml).toContain('language="vi-VN"');
    expect(xml).toContain('<Language code="en-US"');
    expect(xml).toContain('<Language code="vi-VN"');
    expect(xml).toContain('<Language code="es-US"');
    expect(xml).toContain('<Parameter name="feederId" value="FDR-402" />');
  });

  it("verifies valid Twilio HMAC-SHA1 signatures and rejects tampered payloads", () => {
    const token = "synthetic-hmac-verification-key";
    const url = "https://grid.example.com/twiml?lang=en-US&feederId=FDR-402";
    const params = { CallSid: "CA-GD-101", From: "+14155550192" };
    const sig = computeTwilioSignature(token, url, params);

    expect(verifyTwilioSignature(token, url, params, sig)).toBe(true);
    expect(
      verifyTwilioSignature(token, url, { ...params, From: "+10000000000" }, sig)
    ).toBe(false);
    expect(verifyTwilioSignature(token, url, params, undefined)).toBe(false);
  });

  it("renders buildHandoffTwiml for null, P0 downed line, P1 medical, and P3 outage", () => {
    const fallbackXml = buildHandoffTwiml(null, "+18005550194");
    expect(fallbackXml).toContain("<Dial>+18005550194</Dial>");

    const baseHandoff = {
      callSid: "CA-H-1",
      feederId: "FDR-402",
      substationName: "Oakridge 115/12.47 kV",
      voltageKv: 12.47,
      language: "en-US" as const,
      callerMasked: "***-***-0192",
      accountMasked: "ACCT-***-0194",
      meterMasked: "MTR-***-8473",
      poleTag: "PL-402-19B",
      sectorLocation: "1400 Block Cedar Ridge Rd",
      priority: "P0_DOWNED_ENERGIZED_LINE" as const,
      hazardLocked: true,
      medicalPriorityConfirmed: false,
      bucketCrewDispatched: true,
      clearanceFeet: 35,
      scadaAction: "OPEN_BREAKER_LOCKOUT" as const,
      recommendedBreakerState: "DE_ENERGIZED_LOCKED" as const,
      crewDispatchStatus: "EMERGENCY_FIRST_RESPONDER" as const,
      crewUnitId: "BUCKET-14",
      crewEtaMin: 9,
      feederCustomerCount: 1840,
      affectedCustomers: 1840,
      estimatedRestorationMin: 100,
      etrLabel: "~100 min",
      safetyChecklist: [],
      redactedSummary: "",
      callerSafetyInstruction: "",
      dispatcherAction: "",
      dtmfHistory: ["2", "9"],
      bargeInCount: 0,
      redactionAudit: {
        accountNumbersRedacted: 1,
        meterIdsRedacted: 1,
        phoneNumbersMasked: 1,
        medicalSerialsRedacted: 0,
        emailAddressesRedacted: 0,
        safeForExternalDispatch: true,
        redactionHash: "0123456789abcdef",
        auditedAt: "2026-12-04T00:00:00.000Z"
      },
      dispatchedAt: "2026-12-04T00:00:00.000Z"
    };

    const p0Xml = buildHandoffTwiml(baseHandoff, "+18005550194");
    expect(p0Xml).toContain("Emergency P0 downed energized line lockout on feeder FDR-402");
    expect(p0Xml).toContain("35 feet clearance");
    expect(p0Xml).toContain("<Dial>+18005550194</Dial>");

    const p1Xml = buildHandoffTwiml(
      { ...baseHandoff, priority: "P1_MEDICAL_BASELINE_OUTAGE" },
      "+18005550194"
    );
    expect(p1Xml).toContain("Priority P1 medical baseline outage");

    const p3Xml = buildHandoffTwiml(
      { ...baseHandoff, priority: "P3_RESIDENTIAL_OUTAGE" },
      "+18005550194"
    );
    expect(p3Xml).toContain("P3 RESIDENTIAL OUTAGE");
  });
});

describe("GridDispatch Express HTTP + Live WebSocket ConversationRelay integration", () => {
  it("returns 200 OK on /health and /api/health", async () => {
    const srv = await startGridDispatchServer({ port: 0, tokenDelayMs: 2 });
    handles.push(srv);

    const r1 = await fetch(`http://127.0.0.1:${srv.port}/health`);
    const j1 = (await r1.json()) as { ok: boolean; service: string };
    expect(r1.status).toBe(200);
    expect(j1.ok).toBe(true);
    expect(j1.service).toBe("griddispatch-twilio");

    const r2 = await fetch(`http://127.0.0.1:${srv.port}/api/health`);
    expect(r2.status).toBe(200);
  });

  it("returns valid ConversationRelay XML on POST /twiml", async () => {
    const srv = await startGridDispatchServer({ port: 0, publicHost: "grid.local" });
    handles.push(srv);

    const res = await fetch(
      `http://127.0.0.1:${srv.port}/twiml?lang=es-US&feederId=FDR-509`,
      { method: "POST" }
    );
    const xml = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/xml");
    expect(xml).toContain("wss://grid.local/ws/conversation-relay");
    expect(xml).toContain('dtmfDetection="true"');
    expect(xml).toContain('interruptible="true"');
    expect(xml).toContain('language="es-US"');
    expect(xml).toContain('value="FDR-509"');
  });

  it("enforces X-Twilio-Signature on POST /twiml when verifyTwilioSignature=true", async () => {
    const token = "strict-hmac-test-token";
    const srv = await startGridDispatchServer({
      port: 0,
      publicHost: "grid.example.com",
      twilioAuthToken: token,
      verifyTwilioSignature: true
    });
    handles.push(srv);

    const badRes = await fetch(`http://127.0.0.1:${srv.port}/twiml`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "CallSid=CA999&From=%2B14155550192"
    });
    expect(badRes.status).toBe(403);

    const fullUrl = "https://grid.example.com/twiml";
    const params = { CallSid: "CA999", From: "+14155550192" };
    const sig = computeTwilioSignature(token, fullUrl, params);

    const goodRes = await fetch(`http://127.0.0.1:${srv.port}/twiml`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Twilio-Signature": sig
      },
      body: "CallSid=CA999&From=%2B14155550192"
    });
    expect(goodRes.status).toBe(200);
  });

  it("streams P0 downed-line safety tokens over live WS /ws/conversation-relay", async () => {
    const srv = await startGridDispatchServer({ port: 0, tokenDelayMs: 2 });
    handles.push(srv);

    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/conversation-relay`);
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));

    const received: Array<{ type: string; token?: string; last?: boolean }> = [];
    ws.on("message", (raw) => received.push(JSON.parse(raw.toString())));

    ws.send(
      JSON.stringify({
        type: "setup",
        callSid: "CA-WS-P0",
        from: "+14155550192",
        customParameters: {
          language: "en-US",
          scenarioId: "p0-downed-line",
          accountNumber: "ACCT-84920194",
          meterNumber: "MTR-99128473"
        }
      })
    );

    ws.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt:
          "Downed power line sparking on Cedar Ridge Rd near pole PL-402-19B, account ACCT-84920194."
      })
    );

    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        if (received.some((f) => f.type === "text" && f.last === true)) {
          clearInterval(check);
          resolve();
        }
      }, 10);
    });

    const fullText = received.map((r) => r.token || "").join("");
    expect(fullText).toContain("Emergency P0 downed energized line");
    expect(fullText).toContain("35 feet");
    expect(srv.getCalls().some((c) => c.callSid === "CA-WS-P0")).toBe(true);
    ws.close();
  });

  it("streams multilingual Vietnamese P1 medical baseline tokens over live WS", async () => {
    const srv = await startGridDispatchServer({ port: 0, tokenDelayMs: 2 });
    handles.push(srv);

    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/conversation-relay`);
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));

    const received: Array<{ type: string; token?: string; last?: boolean }> = [];
    ws.on("message", (raw) => received.push(JSON.parse(raw.toString())));

    ws.send(
      JSON.stringify({
        type: "setup",
        callSid: "CA-WS-VI-P1",
        from: "+84914713005",
        customParameters: { language: "vi-VN", scenarioId: "p1-medical-baseline" }
      })
    );
    ws.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: "Nhà mất điện, có máy thở và máy tạo oxy sắp hết pin."
      })
    );

    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        if (received.some((f) => f.type === "text" && f.last === true)) {
          clearInterval(check);
          resolve();
        }
      }, 10);
    });

    const fullText = received.map((r) => r.token || "").join("");
    expect(fullText).toContain("ưu tiên y tế P1");
    ws.close();
  });

  it("streams Spanish P2 transformer arc fault tokens over live WS", async () => {
    const srv = await startGridDispatchServer({ port: 0, tokenDelayMs: 2 });
    handles.push(srv);

    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/conversation-relay`);
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));

    const received: Array<{ type: string; token?: string; last?: boolean }> = [];
    ws.on("message", (raw) => received.push(JSON.parse(raw.toString())));

    ws.send(
      JSON.stringify({
        type: "setup",
        callSid: "CA-WS-ES-P2",
        customParameters: { language: "es-US", scenarioId: "p2-transformer-arc" }
      })
    );
    ws.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: "El transformador explotó con chispas en el poste."
      })
    );

    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        if (received.some((f) => f.type === "text" && f.last === true)) {
          clearInterval(check);
          resolve();
        }
      }, 10);
    });

    const fullText = received.map((r) => r.token || "").join("");
    expect(fullText).toContain("transformador P2");
    expect(fullText).toContain("25 pies");
    ws.close();
  });

  it("aborts mid-stream TTS tokens immediately via AbortController when WS receives interrupt", async () => {
    const srv = await startGridDispatchServer({ port: 0, tokenDelayMs: 40 });
    handles.push(srv);

    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/conversation-relay`);
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));

    const received: Array<{ type: string; token?: string; last?: boolean }> = [];
    ws.on("message", (raw) => received.push(JSON.parse(raw.toString())));

    ws.send(JSON.stringify({ type: "setup", callSid: "CA-WS-ABORT" }));
    ws.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: "Downed energized wire sparking across Cedar Ridge Rd."
      })
    );

    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        if (received.length >= 2) {
          clearInterval(check);
          resolve();
        }
      }, 10);
    });

    ws.send(
      JSON.stringify({
        type: "interrupt",
        durationUntilInterruptMs: 95,
        utteranceUntilInterrupt: "Emergency P0"
      })
    );

    await new Promise((r) => setTimeout(r, 150));
    expect(received.some((f) => f.last === true)).toBe(false);
    const call = srv.getCalls().find((c) => c.callSid === "CA-WS-ABORT");
    expect(call?.bargeInCount).toBe(1);
    expect(call?.callState).toBe("interrupted");
    ws.close();
  });

  it("handles live WS DTMF 1 (medical priority), DTMF 2 (hazard lock), and DTMF 3 (bucket crew)", async () => {
    const srv = await startGridDispatchServer({ port: 0, tokenDelayMs: 1 });
    handles.push(srv);

    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/conversation-relay`);
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));

    ws.send(
      JSON.stringify({
        type: "setup",
        callSid: "CA-WS-DTMF-123",
        from: "+14155550133",
        customParameters: { scenarioId: "p3-residential-outage" }
      })
    );
    await new Promise((r) => setTimeout(r, 30));

    ws.send(JSON.stringify({ type: "dtmf", digit: "1" }));
    await new Promise((r) => setTimeout(r, 60));
    expect(
      srv.getCalls().find((c) => c.callSid === "CA-WS-DTMF-123")?.assessment
        .medicalPriorityConfirmed
    ).toBe(true);

    ws.send(JSON.stringify({ type: "dtmf", digit: "3" }));
    await new Promise((r) => setTimeout(r, 60));
    expect(
      srv.getCalls().find((c) => c.callSid === "CA-WS-DTMF-123")?.assessment
        .bucketCrewDispatched
    ).toBe(true);

    ws.send(JSON.stringify({ type: "dtmf", digit: "2" }));
    await new Promise((r) => setTimeout(r, 60));
    const finalCall = srv.getCalls().find((c) => c.callSid === "CA-WS-DTMF-123");
    expect(finalCall?.assessment.priority).toBe("P0_DOWNED_ENERGIZED_LINE");
    expect(finalCall?.assessment.clearanceFeet).toBe(35);
    expect(finalCall?.assessment.scadaAction).toBe("OPEN_BREAKER_LOCKOUT");
    ws.close();
  });

  it("emits ConversationRelay end frame with redacted handoffData on DTMF 9 supervisor transfer", async () => {
    const srv = await startGridDispatchServer({ port: 0, tokenDelayMs: 1 });
    handles.push(srv);

    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/conversation-relay`);
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));

    const frames: Array<{ type: string; handoffData?: string }> = [];
    ws.on("message", (raw) => frames.push(JSON.parse(raw.toString())));

    ws.send(
      JSON.stringify({
        type: "setup",
        callSid: "CA-WS-SUP9",
        from: "+14155550192",
        customParameters: {
          scenarioId: "p0-downed-line",
          accountNumber: "ACCT-84920194",
          meterNumber: "MTR-99128473"
        }
      })
    );
    ws.send(JSON.stringify({ type: "dtmf", digit: "2" }));
    ws.send(JSON.stringify({ type: "dtmf", digit: "9" }));

    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        if (frames.some((f) => f.type === "end")) {
          clearInterval(check);
          resolve();
        }
      }, 10);
    });

    const endFrame = frames.find((f) => f.type === "end")!;
    const handoff = JSON.parse(endFrame.handoffData!);
    expect(handoff.priority).toBe("P0_DOWNED_ENERGIZED_LINE");
    expect(handoff.clearanceFeet).toBe(35);
    expect(handoff.callerMasked).toBe("***-***-0192");
    expect(handoff.accountMasked).toBe("ACCT-***-0194");
    expect(handoff.meterMasked).toBe("MTR-***-8473");
    expect(endFrame.handoffData).not.toContain("84920194");
    expect(endFrame.handoffData).not.toContain("99128473");
    ws.close();
  });

  it("serves PII/account-number redacted dispatcher handoff JSON on GET /api/handoff/:callSid", async () => {
    const srv = await startGridDispatchServer({ port: 0, tokenDelayMs: 1 });
    handles.push(srv);

    const miss = await fetch(`http://127.0.0.1:${srv.port}/api/handoff/CA-NONEXISTENT`);
    expect(miss.status).toBe(404);

    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/conversation-relay`);
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));

    ws.send(
      JSON.stringify({
        type: "setup",
        callSid: "CA-GET-HANDOFF",
        from: "+14155550148",
        customParameters: {
          scenarioId: "p1-medical-baseline",
          accountNumber: "ACCT-60219344",
          meterNumber: "MTR-77412908"
        }
      })
    );
    ws.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt:
          "Oxygen concentrator SN-OXY-884120 lost power, Account ACCT-60219344, Meter MTR-77412908, call +14155550148."
      })
    );

    await new Promise((r) => setTimeout(r, 80));

    const res = await fetch(`http://127.0.0.1:${srv.port}/api/handoff/CA-GET-HANDOFF`);
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      ok: boolean;
      callSid: string;
      handoffPacket: {
        priority: string;
        callerMasked: string;
        accountMasked: string;
        meterMasked: string;
        redactedSummary: string;
      };
      redactionAudit: {
        accountNumbersRedacted: number;
        meterIdsRedacted: number;
        medicalSerialsRedacted: number;
        safeForExternalDispatch: boolean;
      };
    };

    expect(json.ok).toBe(true);
    expect(json.callSid).toBe("CA-GET-HANDOFF");
    expect(json.handoffPacket.priority).toBe("P1_MEDICAL_BASELINE_OUTAGE");
    expect(json.handoffPacket.callerMasked).toBe("***-***-0148");
    expect(json.handoffPacket.accountMasked).toBe("ACCT-***-9344");
    expect(json.handoffPacket.meterMasked).toBe("MTR-***-2908");
    expect(json.handoffPacket.redactedSummary).not.toContain("60219344");
    expect(json.handoffPacket.redactedSummary).not.toContain("77412908");
    expect(json.handoffPacket.redactedSummary).not.toContain("884120");
    expect(json.redactionAudit.accountNumbersRedacted).toBeGreaterThanOrEqual(2);
    expect(json.redactionAudit.meterIdsRedacted).toBeGreaterThanOrEqual(2);
    expect(json.redactionAudit.medicalSerialsRedacted).toBe(1);
    expect(json.redactionAudit.safeForExternalDispatch).toBe(true);
    ws.close();
  });

  it("redacts utility PII and dispatches OMS webhook on POST /handoff?format=json", async () => {
    const webhookBodies: unknown[] = [];
    const hookServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        webhookBodies.push(JSON.parse(Buffer.concat(chunks).toString("utf-8")));
        res.statusCode = 200;
        res.end("ok");
      });
    });
    await new Promise<void>((resolve) =>
      hookServer.listen(0, "127.0.0.1", () => resolve())
    );
    const hookAddr = hookServer.address() as { port: number };

    try {
      const srv = await startGridDispatchServer({
        port: 0,
        omsDispatchWebhookUrl: `http://127.0.0.1:${hookAddr.port}/oms-hook`
      });
      handles.push(srv);

      const res = await fetch(`http://127.0.0.1:${srv.port}/handoff?format=json`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          CallSid: "CA-HANDOFF-WH",
          From: "+14155550192",
          accountNumber: "ACCT-84920194",
          meterNumber: "MTR-99128473",
          summary:
            "Downed wire sparking on Cedar Ridge, Account ACCT-84920194, Meter MTR-99128473, caller@grid.test, +14155550192"
        })
      });

      const json = (await res.json()) as {
        ok: boolean;
        webhookDispatched: boolean;
        handoffPacket: {
          priority: string;
          clearanceFeet: number;
          callerMasked: string;
          accountMasked: string;
          redactedSummary: string;
        };
        twiml: string;
      };

      expect(res.status).toBe(200);
      expect(json.ok).toBe(true);
      expect(json.webhookDispatched).toBe(true);
      expect(json.handoffPacket.priority).toBe("P0_DOWNED_ENERGIZED_LINE");
      expect(json.handoffPacket.clearanceFeet).toBe(35);
      expect(json.handoffPacket.callerMasked).toBe("***-***-0192");
      expect(json.handoffPacket.accountMasked).toBe("ACCT-***-0194");
      expect(json.handoffPacket.redactedSummary).not.toContain("84920194");
      expect(json.handoffPacket.redactedSummary).not.toContain("caller@grid.test");
      expect(json.twiml).toContain("<Dial>+18005550194</Dial>");
      expect(webhookBodies.length).toBe(1);

      // Verify stored handoff is also retrievable via GET /api/handoff/:callSid
      const getRes = await fetch(
        `http://127.0.0.1:${srv.port}/api/handoff/CA-HANDOFF-WH`
      );
      expect(getRes.status).toBe(200);
    } finally {
      await new Promise<void>((resolve) => hookServer.close(() => resolve()));
    }
  });

  it("returns TwiML XML by default on form-encoded POST /handoff", async () => {
    const srv = await startGridDispatchServer({ port: 0 });
    handles.push(srv);

    const res = await fetch(`http://127.0.0.1:${srv.port}/handoff`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "CallSid=CA-XML-GD&From=%2B14155550122"
    });
    const xml = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/xml");
    expect(xml).toContain("<Response>");
    expect(xml).toContain("<Dial>+18005550194</Dial>");
  });

  it("updates active session feeder telemetry via POST /api/telemetry and returns 404 on miss", async () => {
    const srv = await startGridDispatchServer({ port: 0, tokenDelayMs: 1 });
    handles.push(srv);

    const miss = await fetch(`http://127.0.0.1:${srv.port}/api/telemetry`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ callSid: "CA-UNKNOWN" })
    });
    expect(miss.status).toBe(404);

    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/conversation-relay`);
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));
    ws.send(
      JSON.stringify({
        type: "setup",
        callSid: "CA-TEL-LIVE",
        customParameters: { scenarioId: "p3-residential-outage" }
      })
    );
    await new Promise((r) => setTimeout(r, 40));

    const res = await fetch(`http://127.0.0.1:${srv.port}/api/telemetry`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        callSid: "CA-TEL-LIVE",
        telemetry: { windGustMph: 55, rainStormActive: true }
      })
    });
    const json = (await res.json()) as {
      ok: boolean;
      receipt: { telemetry: { windGustMph: number }; assessment: { estimatedRestorationMin: number } };
    };
    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.receipt.telemetry.windGustMph).toBe(55);
    expect(json.receipt.assessment.estimatedRestorationMin).toBeGreaterThanOrEqual(85);
    ws.close();
  });

  it("broadcasts wire and receipt frames over WS /ws/ops-feed", async () => {
    const srv = await startGridDispatchServer({ port: 0, tokenDelayMs: 1 });
    handles.push(srv);

    const opsWs = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/ops-feed`);
    await new Promise<void>((resolve) => opsWs.once("open", () => resolve()));

    const opsEvents: Array<{ type: string }> = [];
    opsWs.on("message", (raw) => opsEvents.push(JSON.parse(raw.toString())));

    const relayWs = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/conversation-relay`);
    await new Promise<void>((resolve) => relayWs.once("open", () => resolve()));
    relayWs.send(JSON.stringify({ type: "setup", callSid: "CA-OPS-GD" }));

    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        if (
          opsEvents.some((e) => e.type === "wire") &&
          opsEvents.some((e) => e.type === "receipt")
        ) {
          clearInterval(check);
          resolve();
        }
      }, 10);
    });

    expect(opsEvents.some((e) => e.type === "wire")).toBe(true);
    expect(opsEvents.some((e) => e.type === "receipt")).toBe(true);
    relayWs.close();
    opsWs.close();
  });

  it("returns local-sandbox TwiML URL on POST /api/outbound-call, lists calls, and handles CORS + 404", async () => {
    const srv = await startGridDispatchServer({
      port: 0,
      publicHost: "griddispatch.onrender.com"
    });
    handles.push(srv);

    const outRes = await fetch(`http://127.0.0.1:${srv.port}/api/outbound-call`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language: "vi-VN", feederId: "FDR-402" })
    });
    const outJson = (await outRes.json()) as {
      ok: boolean;
      mode: string;
      twimlUrl: string;
    };
    expect(outRes.status).toBe(200);
    expect(outJson.mode).toBe("local-sandbox");
    expect(outJson.twimlUrl).toContain("https://griddispatch.onrender.com/twiml");
    expect(outJson.twimlUrl).toContain("feederId=FDR-402");

    const listRes = await fetch(`http://127.0.0.1:${srv.port}/api/calls`);
    const listJson = (await listRes.json()) as { calls: unknown[] };
    expect(listRes.status).toBe(200);
    expect(Array.isArray(listJson.calls)).toBe(true);

    const optRes = await fetch(`http://127.0.0.1:${srv.port}/twiml`, {
      method: "OPTIONS"
    });
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get("access-control-allow-origin")).toBe("*");

    const notFound = await fetch(`http://127.0.0.1:${srv.port}/api/unknown-route`);
    expect(notFound.status).toBe(404);
  });

  it("returns ws:// ConversationRelay XML on GET /twiml for localhost hosts", async () => {
    const srv = await startGridDispatchServer({ port: 0, publicHost: "localhost:8787" });
    handles.push(srv);

    const res = await fetch(`http://127.0.0.1:${srv.port}/twiml?lang=en-US&feederId=FDR-105`);
    const xml = await res.text();
    expect(res.status).toBe(200);
    expect(xml).toContain("ws://localhost:8787/ws/conversation-relay");
    expect(xml).toContain("http://localhost:8787/handoff");
    expect(xml).toContain('value="FDR-105"');
  });

  it("ignores malformed non-JSON frames on WS /ws/conversation-relay without closing the socket", async () => {
    const srv = await startGridDispatchServer({ port: 0, tokenDelayMs: 2 });
    handles.push(srv);

    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/conversation-relay`);
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));

    const received: Array<{ type: string; last?: boolean }> = [];
    ws.on("message", (raw) => received.push(JSON.parse(raw.toString())));

    ws.send("<<<not valid json>>>");
    ws.send(JSON.stringify({ type: "setup", callSid: "CA-WS-SAFE" }));
    ws.send(JSON.stringify({ type: "prompt", voicePrompt: "Power is out on our street." }));

    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        if (received.some((f) => f.type === "text" && f.last === true)) {
          clearInterval(check);
          resolve();
        }
      }, 10);
    });

    expect(srv.getCalls().some((c) => c.callSid === "CA-WS-SAFE")).toBe(true);
    ws.close();
  });

  it("aborts an in-flight token stream cleanly when a newer prompt arrives mid-stream", async () => {
    const srv = await startGridDispatchServer({ port: 0, tokenDelayMs: 35 });
    handles.push(srv);

    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws/conversation-relay`);
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));

    const received: Array<{ type: string; token?: string; last?: boolean }> = [];
    ws.on("message", (raw) => received.push(JSON.parse(raw.toString())));

    ws.send(
      JSON.stringify({
        type: "setup",
        callSid: "CA-WS-PREEMPT",
        customParameters: { scenarioId: "p3-residential-outage" }
      })
    );
    ws.send(JSON.stringify({ type: "prompt", voicePrompt: "Our block power is out." }));

    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        if (received.length >= 2) {
          clearInterval(check);
          resolve();
        }
      }, 10);
    });

    ws.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: "Wait, a live wire just fell on the road and is sparking!"
      })
    );

    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        if (received.some((f) => f.type === "text" && f.last === true)) {
          clearInterval(check);
          resolve();
        }
      }, 15);
    });

    const combined = received.map((r) => r.token || "").join("");
    expect(combined).toContain("Emergency P0 downed energized line");
    const call = srv.getCalls().find((c) => c.callSid === "CA-WS-PREEMPT");
    expect(call?.assessment.priority).toBe("P0_DOWNED_ENERGIZED_LINE");
    ws.close();
  });
});
