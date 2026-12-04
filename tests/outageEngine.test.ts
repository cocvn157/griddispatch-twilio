import { describe, expect, it } from "vitest";
import { getScenarioById, OUTAGE_SCENARIOS } from "../src/shared/feederScenarios.js";
import {
  evaluateOutage,
  getDefaultCallerContext,
  getDefaultTelemetry,
  normalizeLanguage,
  OutageDispatchSession,
  tokenizeForRelay
} from "../src/shared/outageEngine.js";
import {
  maskAccountNumber,
  maskMeterNumber,
  maskPhoneNumber,
  redactUtilityText,
  sanitizeHandoffPacket
} from "../src/shared/redaction.js";

describe("Language normalization & scenario catalog", () => {
  it("normalizes supported language codes and defaults unknown values to en-US", () => {
    expect(normalizeLanguage("en-US")).toBe("en-US");
    expect(normalizeLanguage("vi")).toBe("vi-VN");
    expect(normalizeLanguage("VI-vn")).toBe("vi-VN");
    expect(normalizeLanguage("es-MX")).toBe("es-US");
    expect(normalizeLanguage("fr-FR")).toBe("en-US");
    expect(normalizeLanguage(undefined)).toBe("en-US");
  });

  it("exposes all four priority outage scenarios and resolves by id or feederId", () => {
    expect(OUTAGE_SCENARIOS.length).toBe(4);
    expect(getScenarioById("p0-downed-line").telemetry.feederId).toBe("FDR-402");
    expect(getScenarioById("FDR-218").id).toBe("p1-medical-baseline");
    expect(getScenarioById("FDR-509").id).toBe("p2-transformer-arc");
    expect(getScenarioById("FDR-105").id).toBe("p3-residential-outage");
    expect(getScenarioById("UNKNOWN").id).toBe("p0-downed-line");
  });
});

describe("Deterministic Outage Safety & Feeder Triage Engine", () => {
  it("classifies downed energized power line as P0 with 35-foot clearance and SCADA lockout", () => {
    const res = evaluateOutage({
      utterances: ["A snapped power line is sparking on the wet street near pole PL-402-19B."],
      language: "en-US",
      telemetry: getDefaultTelemetry("FDR-402"),
      callerContext: getDefaultCallerContext("FDR-402"),
      dtmfHistory: []
    });

    expect(res.assessment.priority).toBe("P0_DOWNED_ENERGIZED_LINE");
    expect(res.assessment.severityRank).toBe(0);
    expect(res.assessment.hazardLocked).toBe(true);
    expect(res.assessment.clearanceFeet).toBe(35);
    expect(res.assessment.scadaAction).toBe("OPEN_BREAKER_LOCKOUT");
    expect(res.assessment.recommendedBreakerState).toBe("DE_ENERGIZED_LOCKED");
    expect(res.assessment.affectedCustomers).toBe(1840);
    expect(res.spokenResponse).toContain("35 feet");
    expect(res.assessment.safetyChecklist.some((i) => i.id === "clearance-35ft" && i.status === "ENFORCED")).toBe(true);
    expect(res.assessment.safetyChecklist.some((i) => i.id === "scada-lockout" && i.status === "ENFORCED")).toBe(true);
  });

  it("detects P0 downed line from Vietnamese utterances", () => {
    const res = evaluateOutage({
      utterances: ["Có dây điện đứt rơi xuống đường đang tóe lửa rất nguy hiểm."],
      language: "vi-VN",
      telemetry: getDefaultTelemetry("FDR-402"),
      callerContext: getDefaultCallerContext("FDR-402"),
      dtmfHistory: []
    });

    expect(res.assessment.priority).toBe("P0_DOWNED_ENERGIZED_LINE");
    expect(res.assessment.clearanceFeet).toBe(35);
    expect(res.spokenResponse).toContain("35 feet");
    expect(res.spokenResponse).toContain("SCADA");
  });

  it("detects P0 downed line from Spanish utterances", () => {
    const res = evaluateOutage({
      utterances: ["Hay un cable caído con chispas en la calle frente a la casa."],
      language: "es-US",
      telemetry: getDefaultTelemetry("FDR-402"),
      callerContext: getDefaultCallerContext("FDR-402"),
      dtmfHistory: []
    });

    expect(res.assessment.priority).toBe("P0_DOWNED_ENERGIZED_LINE");
    expect(res.assessment.clearanceFeet).toBe(35);
    expect(res.spokenResponse).toContain("35 pies");
  });

  it("detects P0 from urgent de-energization request", () => {
    const res = evaluateOutage({
      utterances: ["Please de-energize the feeder immediately, wire across fence."],
      language: "en-US",
      telemetry: getDefaultTelemetry("FDR-105"),
      callerContext: getDefaultCallerContext("FDR-105"),
      dtmfHistory: []
    });

    expect(res.assessment.priority).toBe("P0_DOWNED_ENERGIZED_LINE");
    expect(res.assessment.crewDispatchStatus).toBe("EMERGENCY_FIRST_RESPONDER");
  });

  it("classifies oxygen concentrator / life-support outage as P1 medical baseline", () => {
    const res = evaluateOutage({
      utterances: ["Power is out and we have an oxygen concentrator with 2 hours left on battery."],
      language: "en-US",
      telemetry: getDefaultTelemetry("FDR-218"),
      callerContext: getDefaultCallerContext("FDR-218"),
      dtmfHistory: []
    });

    expect(res.assessment.priority).toBe("P1_MEDICAL_BASELINE_OUTAGE");
    expect(res.assessment.severityRank).toBe(1);
    expect(res.assessment.medicalPriorityConfirmed).toBe(true);
    expect(res.assessment.scadaAction).toBe("PRIORITY_SWITCH_REROUTE");
    expect(res.assessment.bucketCrewDispatched).toBe(true);
    expect(res.spokenResponse).toContain("Priority P1 medical baseline");
    expect(res.spokenResponse).toContain("2 hours");
  });

  it("detects P1 medical baseline from Vietnamese and Spanish utterances", () => {
    const vi = evaluateOutage({
      utterances: ["Nhà tôi mất điện, ông đang chạy máy thở và máy tạo oxy."],
      language: "vi-VN",
      telemetry: getDefaultTelemetry("FDR-105"),
      callerContext: { ...getDefaultCallerContext("FDR-105"), medicalBaselineEnrolled: false },
      dtmfHistory: []
    });
    expect(vi.assessment.priority).toBe("P1_MEDICAL_BASELINE_OUTAGE");
    expect(vi.spokenResponse).toContain("ưu tiên y tế P1");

    const es = evaluateOutage({
      utterances: ["Se fue la luz y mi madre usa concentrador de oxígeno de soporte vital."],
      language: "es-US",
      telemetry: getDefaultTelemetry("FDR-105"),
      callerContext: { ...getDefaultCallerContext("FDR-105"), medicalBaselineEnrolled: false },
      dtmfHistory: []
    });
    expect(es.assessment.priority).toBe("P1_MEDICAL_BASELINE_OUTAGE");
    expect(es.spokenResponse).toContain("Prioridad medica P1");
  });

  it("classifies pole transformer explosion and blue arc flashes as P2 arc fault with 25-ft clearance", () => {
    const res = evaluateOutage({
      utterances: ["Loud bang from the pole transformer with blue arcing flashes and burnt smell."],
      language: "en-US",
      telemetry: getDefaultTelemetry("FDR-509"),
      callerContext: getDefaultCallerContext("FDR-509"),
      dtmfHistory: []
    });

    expect(res.assessment.priority).toBe("P2_TRANSFORMER_ARC_FAULT");
    expect(res.assessment.severityRank).toBe(2);
    expect(res.assessment.clearanceFeet).toBe(25);
    expect(res.assessment.scadaAction).toBe("ISOLATE_LATERAL_FUSE");
    expect(res.assessment.affectedCustomers).toBe(148);
    expect(res.spokenResponse).toContain("25 feet");
  });

  it("detects P2 transformer arc fault from partial voltage / brownout and multilingual cues", () => {
    const en = evaluateOutage({
      utterances: ["Half the building lights are flickering dim with partial voltage."],
      language: "en-US",
      telemetry: getDefaultTelemetry("FDR-509"),
      callerContext: getDefaultCallerContext("FDR-509"),
      dtmfHistory: []
    });
    expect(en.assessment.priority).toBe("P2_TRANSFORMER_ARC_FAULT");

    const vi = evaluateOutage({
      utterances: ["Vừa có tiếng nổ biến áp và cột điện tóe lửa ngoài ngõ."],
      language: "vi-VN",
      telemetry: getDefaultTelemetry("FDR-509"),
      callerContext: getDefaultCallerContext("FDR-509"),
      dtmfHistory: []
    });
    expect(vi.assessment.priority).toBe("P2_TRANSFORMER_ARC_FAULT");

    const es = evaluateOutage({
      utterances: ["El transformador explotó con chispas en el poste."],
      language: "es-US",
      telemetry: getDefaultTelemetry("FDR-509"),
      callerContext: getDefaultCallerContext("FDR-509"),
      dtmfHistory: []
    });
    expect(es.assessment.priority).toBe("P2_TRANSFORMER_ARC_FAULT");
  });

  it("classifies standard neighborhood outage without hazards or medical devices as P3", () => {
    const res = evaluateOutage({
      utterances: ["The lights went out on our block 15 minutes ago, no wires down, no medical needs."],
      language: "en-US",
      telemetry: getDefaultTelemetry("FDR-105"),
      callerContext: getDefaultCallerContext("FDR-105"),
      dtmfHistory: []
    });

    expect(res.assessment.priority).toBe("P3_RESIDENTIAL_OUTAGE");
    expect(res.assessment.severityRank).toBe(3);
    expect(res.assessment.clearanceFeet).toBe(0);
    expect(res.assessment.scadaAction).toBe("VERIFY_AMI_PING");
    expect(res.assessment.affectedCustomers).toBe(86);
    expect(res.assessment.feederCustomerCount).toBe(980);
    expect(res.spokenResponse).toContain("Residential outage P3");
  });

  it("adds storm and high-wind penalties deterministically to estimated restoration time", () => {
    const calmTelemetry = {
      ...getDefaultTelemetry("FDR-105"),
      windGustMph: 10,
      rainStormActive: false
    };
    const stormTelemetry = {
      ...calmTelemetry,
      windGustMph: 48,
      rainStormActive: true
    };

    const calm = evaluateOutage({
      utterances: ["Power is out on Linden Terrace."],
      language: "en-US",
      telemetry: calmTelemetry,
      callerContext: getDefaultCallerContext("FDR-105"),
      dtmfHistory: []
    });
    const storm = evaluateOutage({
      utterances: ["Power is out on Linden Terrace."],
      language: "en-US",
      telemetry: stormTelemetry,
      callerContext: getDefaultCallerContext("FDR-105"),
      dtmfHistory: []
    });

    expect(storm.assessment.estimatedRestorationMin).toBe(
      calm.assessment.estimatedRestorationMin + 25
    );
  });

  it("enforces strict priority precedence P0 > P1 > P2 > P3 when multiple signals combine", () => {
    const res = evaluateOutage({
      utterances: [
        "Transformer exploded, we have a ventilator on battery, AND a live wire fell across the street."
      ],
      language: "en-US",
      telemetry: getDefaultTelemetry("FDR-402"),
      callerContext: { ...getDefaultCallerContext("FDR-402"), medicalBaselineEnrolled: true },
      dtmfHistory: ["1"]
    });

    expect(res.assessment.priority).toBe("P0_DOWNED_ENERGIZED_LINE");
    expect(res.assessment.hazardLocked).toBe(true);
    expect(res.assessment.medicalPriorityConfirmed).toBe(true);
    expect(res.assessment.clearanceFeet).toBe(35);
    expect(res.spokenResponse).toContain("Medical baseline priority is also locked");
  });

  it("escalates P3 to P1 via DTMF 1 and P0 via DTMF 2", () => {
    const med = evaluateOutage({
      utterances: ["House is dark."],
      language: "en-US",
      telemetry: getDefaultTelemetry("FDR-105"),
      callerContext: getDefaultCallerContext("FDR-105"),
      dtmfHistory: ["1"]
    });
    expect(med.assessment.priority).toBe("P1_MEDICAL_BASELINE_OUTAGE");
    expect(med.assessment.medicalPriorityConfirmed).toBe(true);

    const hazard = evaluateOutage({
      utterances: ["House is dark."],
      language: "en-US",
      telemetry: getDefaultTelemetry("FDR-105"),
      callerContext: getDefaultCallerContext("FDR-105"),
      dtmfHistory: ["2"]
    });
    expect(hazard.assessment.priority).toBe("P0_DOWNED_ENERGIZED_LINE");
    expect(hazard.assessment.clearanceFeet).toBe(35);
    expect(hazard.assessment.hazardLocked).toBe(true);
  });

  it("accelerates bucket crew dispatch and verifies crew checklist item on DTMF 3", () => {
    const before = evaluateOutage({
      utterances: ["Block outage on Linden Terrace."],
      language: "en-US",
      telemetry: getDefaultTelemetry("FDR-105"),
      callerContext: getDefaultCallerContext("FDR-105"),
      dtmfHistory: []
    });
    const after = evaluateOutage({
      utterances: ["Block outage on Linden Terrace."],
      language: "en-US",
      telemetry: getDefaultTelemetry("FDR-105"),
      callerContext: getDefaultCallerContext("FDR-105"),
      dtmfHistory: ["3"]
    });

    expect(before.assessment.bucketCrewDispatched).toBe(false);
    expect(after.assessment.bucketCrewDispatched).toBe(true);
    expect(after.assessment.crewDispatchStatus).toBe("BUCKET_DISPATCHED");
    expect(after.assessment.crewEtaMin).toBeLessThan(before.assessment.crewEtaMin);
    expect(
      after.assessment.safetyChecklist.find((i) => i.id === "crew-dispatch")?.status
    ).toBe("VERIFIED");
  });

  it("sets supervisorEscalated and immediate transfer requirement on DTMF 9", () => {
    const res = evaluateOutage({
      utterances: ["Power is out."],
      language: "en-US",
      telemetry: getDefaultTelemetry("FDR-105"),
      callerContext: getDefaultCallerContext("FDR-105"),
      dtmfHistory: ["9"]
    });

    expect(res.assessment.supervisorEscalated).toBe(true);
    expect(res.assessment.requiresImmediateSupervisorTransfer).toBe(true);
    expect(res.assessment.crewDispatchStatus).toBe("SUPERVISOR_ESCALATED");
    expect(
      res.assessment.safetyChecklist.some((i) => i.id === "supervisor-transfer")
    ).toBe(true);
  });

  it("chunks spoken text cleanly for ConversationRelay streaming", () => {
    expect(tokenizeForRelay("")).toEqual([]);
    const chunks = tokenizeForRelay("Stay thirty five feet clear of the downed line now.");
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.join("")).toBe("Stay thirty five feet clear of the downed line now.");
  });
});

describe("PII & Account-Number Redaction Engine", () => {
  it("masks phone numbers, utility account numbers, and smart meter IDs consistently", () => {
    expect(maskPhoneNumber("+14155550192")).toBe("***-***-0192");
    expect(maskPhoneNumber("+84 914 713 005")).toBe("***-***-3005");
    expect(maskPhoneNumber("")).toBe("***-***-0000");

    expect(maskAccountNumber("ACCT-84920194")).toBe("ACCT-***-0194");
    expect(maskAccountNumber("4410-8821-9034")).toBe("ACCT-***-9034");
    expect(maskAccountNumber("ACCT-***-0194")).toBe("ACCT-***-0194");

    expect(maskMeterNumber("MTR-99128473")).toBe("MTR-***-8473");
    expect(maskMeterNumber("MTR-***-8473")).toBe("MTR-***-8473");
  });

  it("redacts account numbers, meters, phones, medical device serials, and emails in free text", () => {
    const raw =
      "Caller email jane.doe@example.com, Account ACCT-84920194, Meter MTR-99128473, oxygen SN-OXY-884120, callback +14155550192.";
    const res = redactUtilityText(raw);

    expect(res.redactedText).not.toContain("jane.doe@example.com");
    expect(res.redactedText).not.toContain("84920194");
    expect(res.redactedText).not.toContain("99128473");
    expect(res.redactedText).not.toContain("884120");
    expect(res.redactedText).not.toContain("4155550192");
    expect(res.redactedText).toContain("[REDACTED-EMAIL]");
    expect(res.redactedText).toContain("[REDACTED-ACCOUNT]");
    expect(res.redactedText).toContain("[REDACTED-METER]");
    expect(res.redactedText).toContain("[REDACTED-MEDICAL-ID]");
    expect(res.redactedText).toContain("***-***-0192");

    expect(res.emailAddressesRedacted).toBe(1);
    expect(res.accountNumbersRedacted).toBe(1);
    expect(res.meterIdsRedacted).toBe(1);
    expect(res.medicalSerialsRedacted).toBe(1);
    expect(res.phoneNumbersMasked).toBe(1);
  });

  it("sanitizes complete handoff packets and computes deterministic redaction audit hashes", () => {
    const base = {
      callSid: "CA-REDACT-01",
      feederId: "FDR-402",
      substationName: "Oakridge 115/12.47 kV",
      voltageKv: 12.47,
      language: "en-US" as const,
      callerMasked: "+14155550192",
      accountMasked: "ACCT-84920194",
      meterMasked: "MTR-99128473",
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
      etrLabel: "~100 min (post-clearance)",
      safetyChecklist: [],
      redactedSummary:
        "Wire down at Cedar Ridge, account ACCT-84920194, meter MTR-99128473, VENT-99182, phone +14155550192.",
      callerSafetyInstruction: "Stay 35 feet away.",
      dispatcherAction: "Lock out feeder FDR-402.",
      dtmfHistory: ["2"],
      bargeInCount: 1,
      dispatchedAt: "2026-12-04T00:00:00.000Z"
    };

    const p1 = sanitizeHandoffPacket(base, "+14155550192", "ACCT-84920194", "MTR-99128473");
    const p2 = sanitizeHandoffPacket(base, "+14155550192", "ACCT-84920194", "MTR-99128473");

    expect(p1.callerMasked).toBe("***-***-0192");
    expect(p1.accountMasked).toBe("ACCT-***-0194");
    expect(p1.meterMasked).toBe("MTR-***-8473");
    expect(p1.redactedSummary).not.toContain("84920194");
    expect(p1.redactedSummary).not.toContain("99128473");
    expect(p1.redactedSummary).not.toContain("VENT-99182");
    expect(p1.redactionAudit.safeForExternalDispatch).toBe(true);
    expect(p1.redactionAudit.accountNumbersRedacted).toBeGreaterThanOrEqual(2);
    expect(p1.redactionAudit.meterIdsRedacted).toBeGreaterThanOrEqual(2);
    expect(p1.redactionAudit.medicalSerialsRedacted).toBe(1);
    expect(p1.redactionAudit.redactionHash).toMatch(/^[0-9a-f]{16}$/);
    expect(p1.redactionAudit.redactionHash).toBe(p2.redactionAudit.redactionHash);
  });
});

describe("OutageDispatchSession stateful lifecycle", () => {
  it("binds setup customParameters, masks receipt fields, and tracks interrupts", async () => {
    const session = new OutageDispatchSession();
    const setupRes = await session.handleMessage({
      type: "setup",
      callSid: "CA-SESSION-1",
      from: "+14155550192",
      customParameters: {
        scenarioId: "p3-residential-outage",
        language: "en-US",
        accountNumber: "ACCT-11904452",
        meterNumber: "MTR-30419211"
      }
    });

    expect(setupRes.receipt.callSid).toBe("CA-SESSION-1");
    expect(setupRes.receipt.callerMasked).toBe("***-***-0192");
    expect(setupRes.receipt.callerContext.accountNumber).toBe("ACCT-***-4452");
    expect(setupRes.receipt.callerContext.meterNumber).toBe("MTR-***-9211");

    const promptRes = await session.handleMessage({
      type: "prompt",
      voicePrompt: "Power is out on our block."
    });
    expect(promptRes.tokens.length).toBeGreaterThan(3);
    expect(promptRes.receipt.assessment.priority).toBe("P3_RESIDENTIAL_OUTAGE");

    const intRes = await session.handleMessage({
      type: "interrupt",
      durationUntilInterruptMs: 140
    });
    expect(intRes.receipt.bargeInCount).toBe(1);
    expect(intRes.receipt.callState).toBe("interrupted");
    expect(intRes.receipt.transcript.some((t) => t.interrupted)).toBe(true);
  });

  it("handles DTMF 1, 2, 3, 9, and unknown digit transitions deterministically", async () => {
    const session = new OutageDispatchSession();
    await session.handleMessage({
      type: "setup",
      callSid: "CA-DTMF-SEQ",
      from: "+14155550188",
      customParameters: { scenarioId: "p3-residential-outage" }
    });

    const d1 = await session.handleMessage({ type: "dtmf", digit: "1" });
    expect(d1.receipt.assessment.priority).toBe("P1_MEDICAL_BASELINE_OUTAGE");
    expect(d1.receipt.assessment.medicalPriorityConfirmed).toBe(true);

    const d3 = await session.handleMessage({ type: "dtmf", digit: "3" });
    expect(d3.receipt.assessment.bucketCrewDispatched).toBe(true);

    const dUnknown = await session.handleMessage({ type: "dtmf", digit: "7" });
    expect(dUnknown.fullResponse).toContain("Unrecognized keypad tone");

    const d2 = await session.handleMessage({ type: "dtmf", digit: "2" });
    expect(d2.receipt.assessment.priority).toBe("P0_DOWNED_ENERGIZED_LINE");
    expect(d2.receipt.assessment.clearanceFeet).toBe(35);

    const d9 = await session.handleMessage({ type: "dtmf", digit: "9" });
    expect(d9.endCall).toBe(true);
    expect(d9.handoff).not.toBeNull();
    expect(d9.handoff?.priority).toBe("P0_DOWNED_ENERGIZED_LINE");
    expect(d9.handoff?.medicalPriorityConfirmed).toBe(true);
    expect(d9.handoff?.bucketCrewDispatched).toBe(true);
    expect(d9.receipt.callState).toBe("escalated");
  });

  it("recalculates ETR when live telemetry updates storm and wind conditions", async () => {
    const session = new OutageDispatchSession();
    await session.handleMessage({
      type: "setup",
      callSid: "CA-TEL-UNIT",
      customParameters: { scenarioId: "p3-residential-outage" }
    });
    const baseEtr = session.getReceipt().assessment.estimatedRestorationMin;
    const updated = session.updateTelemetry({ windGustMph: 52, rainStormActive: true });
    expect(updated.assessment.estimatedRestorationMin).toBeGreaterThan(baseEtr);
  });

  it("handles multilingual DTMF prompts in vi-VN and es-US", async () => {
    const viSession = new OutageDispatchSession();
    await viSession.handleMessage({
      type: "setup",
      callSid: "CA-VI-DTMF",
      customParameters: { language: "vi-VN", scenarioId: "p3-residential-outage" }
    });
    const viD2 = await viSession.handleMessage({ type: "dtmf", digit: "2" });
    expect(viD2.fullResponse).toContain("Phím 2");
    expect(viD2.receipt.assessment.clearanceFeet).toBe(35);

    const esSession = new OutageDispatchSession();
    await esSession.handleMessage({
      type: "setup",
      callSid: "CA-ES-DTMF",
      customParameters: { language: "es-US", scenarioId: "p3-residential-outage" }
    });
    const esD1 = await esSession.handleMessage({ type: "dtmf", digit: "1" });
    expect(esD1.fullResponse).toContain("Digito 1");
    expect(esD1.receipt.assessment.priority).toBe("P1_MEDICAL_BASELINE_OUTAGE");
  });

  it("preserves feeder custom parameter overrides during setup", async () => {
    const session = new OutageDispatchSession();
    const res = await session.handleMessage({
      type: "setup",
      callSid: "CA-OVERRIDE-1",
      customParameters: {
        feederId: "FDR-999",
        poleTag: "PL-999-01Z",
        feederCustomerCount: "2500",
        affectedLateralCustomers: "410",
        medicalBaselineEnrolled: "true"
      }
    });
    expect(res.receipt.telemetry.feederId).toBe("FDR-999");
    expect(res.receipt.callerContext.poleTag).toBe("PL-999-01Z");
    expect(res.receipt.assessment.feederCustomerCount).toBe(2500);
    expect(res.receipt.assessment.priority).toBe("P1_MEDICAL_BASELINE_OUTAGE");
  });

  it("never exposes raw account number or raw phone in buildRedactedHandoff()", async () => {
    const session = new OutageDispatchSession();
    await session.handleMessage({
      type: "setup",
      callSid: "CA-NO-LEAK",
      from: "+14155550199",
      customParameters: {
        accountNumber: "ACCT-77665544",
        meterNumber: "MTR-55443322"
      }
    });
    await session.handleMessage({
      type: "prompt",
      voicePrompt: "Downed wire on Cedar Ridge, my account is ACCT-77665544 and phone +14155550199."
    });

    const handoff = session.buildRedactedHandoff();
    const serialized = JSON.stringify(handoff);
    expect(serialized).not.toContain("77665544");
    expect(serialized).not.toContain("55443322");
    expect(serialized).not.toContain("4155550199");
    expect(handoff.accountMasked).toBe("ACCT-***-5544");
    expect(handoff.meterMasked).toBe("MTR-***-3322");
    expect(handoff.callerMasked).toBe("***-***-0199");
  });

  it("detects P0 live wire across car or fence and clamps emergency crew ETA to 6-12 min", () => {
    const res = evaluateOutage({
      utterances: ["There is a wire across our car and chain-link fence!"],
      language: "en-US",
      telemetry: { ...getDefaultTelemetry("FDR-402"), baseCrewEtaMin: 28 },
      callerContext: getDefaultCallerContext("FDR-402"),
      dtmfHistory: []
    });
    expect(res.assessment.priority).toBe("P0_DOWNED_ENERGIZED_LINE");
    expect(res.assessment.crewEtaMin).toBeLessThanOrEqual(12);
    expect(res.assessment.crewEtaMin).toBeGreaterThanOrEqual(6);
    expect(res.assessment.etrLabel).toContain("post-clearance");
  });

  it("detects P1 from dialysis, CPAP, and BiPAP life-support mentions", () => {
    for (const phrase of [
      "Home dialysis machine lost power",
      "Need power for medical CPAP device",
      "BiPAP machine battery running low"
    ]) {
      const res = evaluateOutage({
        utterances: [phrase],
        language: "en-US",
        telemetry: getDefaultTelemetry("FDR-105"),
        callerContext: { ...getDefaultCallerContext("FDR-105"), medicalBaselineEnrolled: false },
        dtmfHistory: []
      });
      expect(res.assessment.priority).toBe("P1_MEDICAL_BASELINE_OUTAGE");
      expect(res.assessment.etrLabel).toContain("medical priority");
    }
  });

  it("promotes generic outage to P1 automatically when callerContext.medicalBaselineEnrolled is true", () => {
    const res = evaluateOutage({
      utterances: ["Power went off at our house."],
      language: "en-US",
      telemetry: getDefaultTelemetry("FDR-218"),
      callerContext: { ...getDefaultCallerContext("FDR-218"), medicalBaselineEnrolled: true },
      dtmfHistory: []
    });
    expect(res.assessment.priority).toBe("P1_MEDICAL_BASELINE_OUTAGE");
    expect(res.assessment.medicalPriorityConfirmed).toBe(true);
  });

  it("detects P2 from blown fuse cutout without mentioning transformer explicitly", () => {
    const res = evaluateOutage({
      utterances: ["The fuse cutout dropped open with a loud flash on pole PL-509-33C."],
      language: "en-US",
      telemetry: getDefaultTelemetry("FDR-509"),
      callerContext: getDefaultCallerContext("FDR-509"),
      dtmfHistory: []
    });
    expect(res.assessment.priority).toBe("P2_TRANSFORMER_ARC_FAULT");
    expect(res.assessment.clearanceFeet).toBe(25);
  });

  it("applies +5 min wind penalty for moderate 25-39 mph gusts", () => {
    const lowWind = evaluateOutage({
      utterances: ["Power out on block."],
      language: "en-US",
      telemetry: { ...getDefaultTelemetry("FDR-105"), windGustMph: 15, rainStormActive: false },
      callerContext: getDefaultCallerContext("FDR-105"),
      dtmfHistory: []
    });
    const modWind = evaluateOutage({
      utterances: ["Power out on block."],
      language: "en-US",
      telemetry: { ...getDefaultTelemetry("FDR-105"), windGustMph: 30, rainStormActive: false },
      callerContext: getDefaultCallerContext("FDR-105"),
      dtmfHistory: []
    });
    expect(modWind.assessment.estimatedRestorationMin).toBe(
      lowWind.assessment.estimatedRestorationMin + 5
    );
  });

  it("redacts Vietnamese and Spanish account and meter identifiers cleanly", () => {
    const vi = redactUtilityText("Tài khoản 84920194 và công tơ 99128473 bị mất điện.");
    expect(vi.redactedText).toContain("[REDACTED-ACCOUNT]");
    expect(vi.redactedText).toContain("[REDACTED-METER]");
    expect(vi.redactedText).not.toContain("84920194");
    expect(vi.redactedText).not.toContain("99128473");

    const es = redactUtilityText("Cuenta 44108821903 y medidor 77412908 sin servicio.");
    expect(es.redactedText).toContain("[REDACTED-ACCOUNT]");
    expect(es.redactedText).toContain("[REDACTED-METER]");
    expect(es.redactedText).not.toContain("44108821903");
    expect(es.redactedText).not.toContain("77412908");
  });

  it("preserves benign engineering numbers like 35 feet, 12.47 kV, and 75 kVA during redaction", () => {
    const clean = "Maintain 35 feet clearance from 12.47 kV line and 75 kVA transformer at 1400 Block Cedar Ridge.";
    const res = redactUtilityText(clean);
    expect(res.redactedText).toBe(clean);
    expect(res.accountNumbersRedacted).toBe(0);
    expect(res.phoneNumbersMasked).toBe(0);
  });

  it("retains P0 hazard lockout monotonically even if a subsequent caller prompt is calm", async () => {
    const session = new OutageDispatchSession();
    await session.handleMessage({
      type: "setup",
      callSid: "CA-MONO-P0",
      customParameters: { scenarioId: "p3-residential-outage" }
    });
    await session.handleMessage({
      type: "prompt",
      voicePrompt: "There is a downed power line sparking on the wet road."
    });
    const follow = await session.handleMessage({
      type: "prompt",
      voicePrompt: "Okay I stepped back inside my house, what is the restoration time?"
    });
    expect(follow.receipt.assessment.priority).toBe("P0_DOWNED_ENERGIZED_LINE");
    expect(follow.receipt.assessment.hazardLocked).toBe(true);
    expect(follow.receipt.assessment.clearanceFeet).toBe(35);
  });

  it("falls back safely to deterministic speech when BYO-LLM provider lacks apiKey", async () => {
    const session = new OutageDispatchSession({ provider: "openai", apiKey: "" });
    await session.handleMessage({ type: "setup", callSid: "CA-NO-KEY" });
    const out = await session.handleMessage({
      type: "prompt",
      voicePrompt: "Power out on Linden Terrace."
    });
    expect(out.fullResponse.length).toBeGreaterThan(20);
    expect(out.tokens.length).toBeGreaterThan(2);
  });
});
