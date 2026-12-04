import type { OutageAssessment, FeederTelemetry, CallerContext } from "../../shared/protocol.js";

interface FeederSchematicProps {
  telemetry: FeederTelemetry;
  callerContext: CallerContext;
  assessment: OutageAssessment;
}

export function FeederSchematic({
  telemetry,
  callerContext,
  assessment
}: FeederSchematicProps) {
  const isP0 = assessment.priority === "P0_DOWNED_ENERGIZED_LINE";
  const isP1 = assessment.priority === "P1_MEDICAL_BASELINE_OUTAGE";
  const isP2 = assessment.priority === "P2_TRANSFORMER_ARC_FAULT";

  const breakerOpen =
    assessment.recommendedBreakerState === "DE_ENERGIZED_LOCKED" ||
    assessment.recommendedBreakerState === "TRIPPED_LOCKOUT";

  const lateralIsolated =
    assessment.recommendedBreakerState === "LATERAL_ISOLATED" || breakerOpen;

  const primaryLineColor = breakerOpen ? "#64748B" : "#F59E0B";
  const lateralLineColor = lateralIsolated ? "#475569" : "#F59E0B";
  const faultAccent = isP0 ? "#EF4444" : isP2 ? "#F59E0B" : isP1 ? "#F59E0B" : "#94A3B8";

  const breakerLabel =
    assessment.recommendedBreakerState === "DE_ENERGIZED_LOCKED"
      ? "LOCKED OPEN"
      : assessment.recommendedBreakerState === "TRIPPED_LOCKOUT"
        ? "TRIP LOCKOUT"
        : assessment.recommendedBreakerState === "LATERAL_ISOLATED"
          ? "LATERAL OPEN"
          : "ENERGIZED";

  return (
    <div className="schematic-wrap">
      <div className="schematic-header">
        <div className="schematic-title-group">
          <span className="schematic-title">Feeder one-line schematic</span>
          <span className="mono-chip">
            {telemetry.feederId} · {telemetry.voltageKv.toFixed(2)} kV
          </span>
        </div>
        <div className="schematic-meta">
          <span className="schematic-sub">{telemetry.substationName}</span>
          <span
            className={`breaker-badge ${
              isP0
                ? "breaker-badge--danger"
                : breakerOpen || lateralIsolated
                  ? "breaker-badge--amber"
                  : "breaker-badge--ok"
            }`}
          >
            <span className="status-dot" />
            {breakerLabel}
          </span>
        </div>
      </div>

      <svg
        viewBox="0 0 720 232"
        className="schematic-svg"
        role="img"
        aria-label={`Feeder ${telemetry.feederId} distribution one-line schematic showing breaker state ${breakerLabel}, pole ${callerContext.poleTag}, and ${assessment.clearanceFeet} foot clearance zone`}
      >
        {/* Subtle technical grid */}
        <defs>
          <pattern id="scada-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path
              d="M 24 0 L 0 0 0 24"
              fill="none"
              stroke="rgba(148, 163, 184, 0.06)"
              strokeWidth="1"
            />
          </pattern>
        </defs>
        <rect x="0" y="0" width="720" height="232" fill="#0D131E" rx="8" />
        <rect x="0" y="0" width="720" height="232" fill="url(#scada-grid)" rx="8" />

        {/* Substation Bus Block */}
        <rect
          x="20"
          y="64"
          width="116"
          height="72"
          rx="8"
          fill="#131B29"
          stroke="rgba(226, 232, 240, 0.14)"
          strokeWidth="1.2"
        />
        <line x1="32" y1="88" x2="124" y2="88" stroke="#F59E0B" strokeWidth="2.5" />
        <text x="32" y="80" fill="#94A3B8" fontSize="10" fontFamily="IBM Plex Mono, monospace">
          SUB BUS
        </text>
        <text x="32" y="108" fill="#F1F5F9" fontSize="11.5" fontWeight="500" fontFamily="IBM Plex Mono, monospace">
          {telemetry.feederId}
        </text>
        <text x="32" y="124" fill="#94A3B8" fontSize="10" fontFamily="IBM Plex Mono, monospace">
          {telemetry.voltageKv.toFixed(2)} kV 3-PH
        </text>

        {/* Bus to Recloser Conductor */}
        <line x1="136" y1="100" x2="196" y2="100" stroke="#F59E0B" strokeWidth="2.5" />

        {/* Recloser / SCADA Breaker */}
        <rect
          x="196"
          y="74"
          width="88"
          height="52"
          rx="6"
          fill="#131B29"
          stroke={isP0 ? "#EF4444" : breakerOpen ? "#F59E0B" : "#22C55E"}
          strokeWidth="1.5"
        />
        <circle cx="218" cy="100" r="4" fill="#F59E0B" />
        <circle cx="262" cy="100" r="4" fill={breakerOpen ? "#64748B" : "#F59E0B"} />
        {breakerOpen ? (
          /* Open knife switch contact */
          <line
            x1="218"
            y1="100"
            x2="256"
            y2="82"
            stroke={isP0 ? "#EF4444" : "#F59E0B"}
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        ) : (
          <line
            x1="218"
            y1="100"
            x2="262"
            y2="100"
            stroke="#22C55E"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        )}
        <text
          x="240"
          y="64"
          textAnchor="middle"
          fill="#94A3B8"
          fontSize="10"
          fontFamily="IBM Plex Mono, monospace"
        >
          SCADA RECLOSER
        </text>
        <text
          x="240"
          y="142"
          textAnchor="middle"
          fill={isP0 ? "#F87171" : "#CBD5E1"}
          fontSize="10"
          fontFamily="IBM Plex Mono, monospace"
        >
          {assessment.scadaAction}
        </text>

        {/* Primary Feeder Trunk */}
        <line
          x1="284"
          y1="100"
          x2="404"
          y2="100"
          stroke={primaryLineColor}
          strokeWidth="2.5"
          strokeDasharray={breakerOpen ? "6 4" : undefined}
        />

        {/* Lateral Cutout / Pole Node */}
        <circle
          cx="412"
          cy="100"
          r="8"
          fill="#131B29"
          stroke={isP2 ? "#F59E0B" : "#94A3B8"}
          strokeWidth="2"
        />
        <circle cx="412" cy="100" r="3" fill={isP2 ? "#F59E0B" : "#E2E8F0"} />
        <text
          x="412"
          y="80"
          textAnchor="middle"
          fill="#E2E8F0"
          fontSize="10.5"
          fontWeight="500"
          fontFamily="IBM Plex Mono, monospace"
        >
          {callerContext.poleTag}
        </text>
        <text
          x="412"
          y="124"
          textAnchor="middle"
          fill="#94A3B8"
          fontSize="10"
          fontFamily="IBM Plex Mono, monospace"
        >
          75 kVA TAP
        </text>

        {/* Lateral Branch to Fault / Premise Zone */}
        <line
          x1="420"
          y1="100"
          x2="544"
          y2="100"
          stroke={lateralLineColor}
          strokeWidth="2.5"
          strokeDasharray={lateralIsolated ? "5 4" : undefined}
        />

        {/* 35-ft or 25-ft Safety Clearance Perimeter Ring */}
        {assessment.clearanceFeet > 0 ? (
          <g>
            <circle
              cx="574"
              cy="100"
              r={isP0 ? 52 : 42}
              fill={isP0 ? "rgba(239, 68, 68, 0.10)" : "rgba(245, 158, 11, 0.10)"}
              stroke={faultAccent}
              strokeWidth="1.5"
              strokeDasharray="5 4"
            />
            <circle
              cx="574"
              cy="100"
              r="18"
              fill={isP0 ? "rgba(239, 68, 68, 0.18)" : "rgba(245, 158, 11, 0.18)"}
              stroke={faultAccent}
              strokeWidth="1.5"
            />
            {/* High-voltage fault cross */}
            <path
              d="M 569 91 L 577 99 L 572 99 L 579 109"
              fill="none"
              stroke={faultAccent}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <text
              x="574"
              y="36"
              textAnchor="middle"
              fill={isP0 ? "#FCA5A5" : "#FCD34D"}
              fontSize="10.5"
              fontWeight="500"
              fontFamily="IBM Plex Mono, monospace"
            >
              {assessment.clearanceFeet} FT EXCLUSION ZONE
            </text>
            <text
              x="574"
              y="174"
              textAnchor="middle"
              fill="#CBD5E1"
              fontSize="10"
              fontFamily="IBM Plex Mono, monospace"
            >
              {isP0 ? "DOWNED CONDUCTOR" : "POLE ARC FAULT"}
            </text>
          </g>
        ) : (
          <g>
            <rect
              x="536"
              y="74"
              width="92"
              height="52"
              rx="8"
              fill="#131B29"
              stroke={isP1 ? "#F59E0B" : "rgba(226, 232, 240, 0.16)"}
              strokeWidth="1.5"
            />
            <text
              x="582"
              y="96"
              textAnchor="middle"
              fill={isP1 ? "#FCD34D" : "#E2E8F0"}
              fontSize="10.5"
              fontWeight="500"
              fontFamily="IBM Plex Mono, monospace"
            >
              {isP1 ? "MED BASELINE" : "AMI CLUSTER"}
            </text>
            <text
              x="582"
              y="114"
              textAnchor="middle"
              fill="#94A3B8"
              fontSize="10"
              fontFamily="IBM Plex Mono, monospace"
            >
              {telemetry.amiMetersOffline} meters off
            </text>
          </g>
        )}

        {/* Bottom Telemetry Strip inside SVG */}
        <line
          x1="20"
          y1="194"
          x2="700"
          y2="194"
          stroke="rgba(226, 232, 240, 0.08)"
          strokeWidth="1"
        />
        <text x="20" y="214" fill="#94A3B8" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
          AFFECTED: {assessment.affectedCustomers.toLocaleString()} / {assessment.feederCustomerCount.toLocaleString()} CUST
        </text>
        <text x="276" y="214" fill="#94A3B8" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
          WIND: {telemetry.windGustMph} mph {telemetry.rainStormActive ? "· WET/STORM" : "· DRY"}
        </text>
        <text
          x="700"
          y="214"
          textAnchor="end"
          fill="#F59E0B"
          fontSize="10.5"
          fontWeight="500"
          fontFamily="IBM Plex Mono, monospace"
        >
          CREW {assessment.crewUnitId} · ETA {assessment.crewEtaMin} MIN
        </text>
      </svg>
    </div>
  );
}
