import { useState } from 'react';
import { MessageSquare, ScrollText } from 'lucide-react';
import type { ChatFeedItem, GameFeedItem, GameTelemetry } from '../types.ts';

interface FeedsPanelProps {
  telemetry: GameTelemetry;
}

type EventFilter = 'all' | GameFeedItem['kind'];
type ChatFilter = 'all' | ChatFeedItem['channel'];

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function FeedsPanel({ telemetry }: FeedsPanelProps) {
  const [eventFilter, setEventFilter] = useState<EventFilter>('all');
  const [chatFilter, setChatFilter] = useState<ChatFilter>('all');

  const filteredEvents =
    eventFilter === 'all'
      ? telemetry.gameEvents
      : telemetry.gameEvents.filter((e) => e.kind === eventFilter);

  const filteredChat =
    chatFilter === 'all'
      ? telemetry.chatMessages
      : telemetry.chatMessages.filter((c) => c.channel === chatFilter);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="flex flex-col rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3.5">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
            <ScrollText className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
            Events
          </h3>
          <div className="flex flex-wrap items-center gap-1">
            {(['all', 'exp', 'loot', 'attack', 'taken', 'alert'] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                onClick={() => setEventFilter(kind)}
                aria-pressed={eventFilter === kind}
                className={`min-h-[28px] rounded px-2 py-0.5 text-[11px] font-medium capitalize ${
                  eventFilter === kind
                    ? 'border border-[var(--accent-border)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                    : 'border border-transparent text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                }`}
              >
                {kind}
              </button>
            ))}
          </div>
        </div>

        {filteredEvents.length === 0 ? (
          <p className="py-8 text-center text-xs text-[var(--text-muted)]">No events yet.</p>
        ) : (
          <ul className="max-h-56 space-y-1 overflow-y-auto font-mono text-[11px]">
            {filteredEvents.map((evt) => (
              <li
                key={evt.id}
                className="flex items-baseline gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
              >
                <span className="shrink-0 tabular-nums text-[var(--text-muted)]">
                  {formatTime(evt.timestamp)}
                </span>
                <span
                  className={`shrink-0 rounded px-1 text-[10px] font-semibold uppercase ${
                    evt.kind === 'alert'
                      ? 'bg-[var(--signal-danger-soft)] text-[var(--signal-danger-text)]'
                      : evt.kind === 'loot'
                        ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                        : evt.kind === 'exp'
                          ? 'bg-[var(--signal-live-soft)] text-[var(--signal-live-text)]'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                  }`}
                >
                  {evt.kind}
                </span>
                <span className="break-words text-[var(--text-primary)]">{evt.text}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-col rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3.5">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <MessageSquare className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
              Chat
            </h3>
            {telemetry.chatRoom && (
              <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                {telemetry.chatRoom}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {(['all', 'world', 'party', 'guild', 'whisper', 'trade'] as const).map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => setChatFilter(ch)}
                aria-pressed={chatFilter === ch}
                className={`min-h-[28px] rounded px-2 py-0.5 text-[11px] font-medium capitalize ${
                  chatFilter === ch
                    ? 'border border-[var(--accent-border)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                    : 'border border-transparent text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                }`}
              >
                {ch}
              </button>
            ))}
          </div>
        </div>

        {filteredChat.length === 0 ? (
          <p className="py-8 text-center text-xs text-[var(--text-muted)]">No chat messages yet.</p>
        ) : (
          <ul className="max-h-56 space-y-1 overflow-y-auto font-mono text-[11px]">
            {filteredChat.map((msg) => (
              <li
                key={msg.id}
                className="flex items-baseline gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
              >
                <span className="shrink-0 tabular-nums text-[var(--text-muted)]">
                  {formatTime(msg.timestamp)}
                </span>
                <span
                  className={`shrink-0 rounded px-1 text-[10px] font-semibold uppercase ${
                    msg.channel === 'whisper'
                      ? 'bg-[var(--signal-danger-soft)] text-[var(--signal-danger-text)]'
                      : msg.channel === 'party'
                        ? 'bg-[var(--signal-info-soft)] text-[var(--signal-info-text)]'
                        : msg.channel === 'guild'
                          ? 'bg-[var(--signal-live-soft)] text-[var(--signal-live-text)]'
                          : msg.channel === 'system'
                            ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                            : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                  }`}
                >
                  {msg.channel}
                </span>
                <span className="break-words text-[var(--text-primary)]">
                  {msg.sender && (
                    <strong className="mr-1.5 text-[var(--accent-text)]">{msg.sender}:</strong>
                  )}
                  {msg.text}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
