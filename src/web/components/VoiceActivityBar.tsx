interface VoiceActivityBarProps {
  streaming: boolean;
  interrupted: boolean;
  escalated: boolean;
  bargeInCount: number;
  tokensSent: number;
}

const BAR_HEIGHTS = [10, 18, 14, 22, 12, 20, 16, 24, 14, 18, 12, 16];

export function VoiceActivityBar({
  streaming,
  interrupted,
  escalated,
  bargeInCount,
  tokensSent
}: VoiceActivityBarProps) {
  const stateLabel = streaming
    ? "Streaming ConversationRelay TTS"
    : escalated
      ? "Transferred to Control-Room Supervisor"
      : interrupted
        ? "Token stream aborted on barge-in"
        : "Channel standing by";

  return (
    <div className="voice-bar" aria-live="polite">
      <div className="voice-bar-left">
        <span
          className={`voice-led ${
            streaming
              ? "voice-led--amber"
              : escalated
                ? "voice-led--danger"
                : interrupted
                  ? "voice-led--amber"
                  : "voice-led--idle"
          }`}
        />
        <span className="voice-bar-status">{stateLabel}</span>
      </div>

      <div className="voice-bar-right">
        <div className="voice-bars" aria-hidden="true">
          {BAR_HEIGHTS.map((h, idx) => {
            const activeHeight = streaming
              ? ((h + ((tokensSent * 3 + idx * 5) % 12)) % 22) + 6
              : 4;
            return (
              <span
                key={idx}
                className={`voice-bar-stick ${streaming ? "voice-bar-stick--active" : ""}`}
                style={{ height: `${activeHeight}px` }}
              />
            );
          })}
        </div>
        <span className="voice-metric">
          Tokens {tokensSent} · Barge-ins {bargeInCount}
        </span>
      </div>
    </div>
  );
}
