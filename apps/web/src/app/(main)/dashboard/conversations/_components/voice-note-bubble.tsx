"use client";

import * as React from "react";
import { Mic, Pause, Play } from "lucide-react";

import { authedFetch } from "@/lib/api/api-client";
import { cn } from "@/lib/utils";

interface VoiceNoteBubbleProps {
  url: string;
  contentType: string;
  transcript?: string | null;
  inverted?: boolean;
  workspaceId?: string | null;
  conversationId?: string;
  messageId?: string;
  mediaIndex?: number;
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function isPlayableHttpsUrl(url: string): boolean {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * WhatsApp-style inline voice note player with optional Gemini transcript underneath.
 * Gracefully degrades to a static pill + transcript if the audio URL requires provider
 * auth or cannot be decoded in the browser.
 */
export function VoiceNoteBubble({
  url,
  contentType,
  transcript,
  inverted = false,
  workspaceId,
  conversationId,
  messageId,
  mediaIndex = 0,
}: VoiceNoteBubbleProps) {
  const audioRef = React.useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = React.useState(false);
  const [currentTime, setCurrentTime] = React.useState(0);
  const [duration, setDuration] = React.useState(0);
  const [loadFailed, setLoadFailed] = React.useState(false);
  const [proxySrc, setProxySrc] = React.useState<string | null>(null);
  const [triedProxy, setTriedProxy] = React.useState(false);

  const hasProxy = Boolean(workspaceId && conversationId && messageId);
  const directHttps = isPlayableHttpsUrl(url);
  const activeSrc = proxySrc ?? (directHttps ? url : null);
  const canPlay = !loadFailed && (Boolean(activeSrc) || hasProxy);
  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  // Load via authenticated API proxy when direct URL is HTTP-only (blocked as mixed content)
  // or requires provider auth headers (WAHA X-Api-Key, Meta Bearer, Twilio Basic).
  const fetchProxyAudio = React.useCallback(async (): Promise<string | null> => {
    if (!workspaceId || !conversationId || !messageId || triedProxy) return null;
    setTriedProxy(true);
    try {
      const params = new URLSearchParams({ workspaceId });
      const res = await authedFetch(
        `/api/v1/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/media/${mediaIndex}?${params.toString()}`,
      );
      if (!res.ok) return null;
      const blob = await res.blob();
      if (blob.size === 0) return null;
      return URL.createObjectURL(blob);
    } catch {
      return null;
    }
  }, [workspaceId, conversationId, messageId, mediaIndex, triedProxy]);

  React.useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    if (!directHttps && hasProxy && !proxySrc && !triedProxy) {
      void fetchProxyAudio().then((blobUrl) => {
        if (!active) {
          if (blobUrl) URL.revokeObjectURL(blobUrl);
          return;
        }
        if (blobUrl) {
          createdUrl = blobUrl;
          setProxySrc(blobUrl);
        } else {
          setLoadFailed(true);
        }
      });
    }
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [directHttps, hasProxy, proxySrc, triedProxy, fetchProxyAudio]);

  React.useEffect(() => {
    return () => {
      if (proxySrc) URL.revokeObjectURL(proxySrc);
    };
  }, [proxySrc]);

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!canPlay) return;
    if (playing && el) {
      el.pause();
      setPlaying(false);
      return;
    }
    if (!activeSrc && hasProxy) {
      const blobUrl = await fetchProxyAudio();
      if (!blobUrl) {
        setLoadFailed(true);
        return;
      }
      setProxySrc(blobUrl);
      return;
    }
    if (!el) return;
    try {
      await el.play();
      setPlaying(true);
    } catch {
      if (!triedProxy && hasProxy) {
        const blobUrl = await fetchProxyAudio();
        if (blobUrl) {
          setProxySrc(blobUrl);
          return;
        }
      }
      setLoadFailed(true);
      setPlaying(false);
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const el = audioRef.current;
    const next = Number(e.target.value);
    if (!el || !Number.isFinite(next)) return;
    el.currentTime = next;
    setCurrentTime(next);
  };

  return (
    <div className="flex min-w-[210px] max-w-[280px] flex-col gap-1.5">
      {canPlay ? (
        <div className="flex items-center gap-2.5">
          <audio
            key={activeSrc ?? "pending"}
            ref={audioRef}
            preload="metadata"
            onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime || 0)}
            onEnded={() => {
              setPlaying(false);
              setCurrentTime(0);
            }}
            onError={() => {
              if (!triedProxy && hasProxy) {
                void fetchProxyAudio().then((blobUrl) => {
                  if (blobUrl) setProxySrc(blobUrl);
                  else {
                    setLoadFailed(true);
                    setPlaying(false);
                  }
                });
                return;
              }
              setLoadFailed(true);
              setPlaying(false);
            }}
          >
            {activeSrc ? <source src={activeSrc} type={contentType.split(";")[0]?.trim() || "audio/ogg"} /> : null}
          </audio>

          <button
            type="button"
            onClick={() => void togglePlay()}
            aria-label={playing ? "Pause voice note" : "Play voice note"}
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-full transition-colors",
              inverted
                ? "bg-white/20 text-white hover:bg-white/30"
                : "bg-emerald-600/15 text-emerald-700 hover:bg-emerald-600/25 dark:bg-emerald-400/20 dark:text-emerald-200",
            )}
          >
            {playing ? <Pause className="size-3.5 fill-current" /> : <Play className="ml-0.5 size-3.5 fill-current" />}
          </button>

          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="relative flex h-3 items-center">
              <div
                className={cn(
                  "h-1 w-full overflow-hidden rounded-full",
                  inverted ? "bg-white/25" : "bg-current/15",
                )}
              >
                <div
                  className={cn(
                    "h-full rounded-full transition-[width] duration-100",
                    inverted ? "bg-white" : "bg-emerald-600 dark:bg-emerald-300",
                  )}
                  style={{ width: `${progress}%` }}
                />
              </div>
              <input
                type="range"
                min={0}
                max={duration || 1}
                step={0.1}
                value={currentTime}
                onChange={handleSeek}
                aria-label="Seek voice note"
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </div>

            <div className="flex items-center justify-between text-[10px] tabular-nums opacity-75">
              <span>{playing || currentTime > 0 ? formatDuration(currentTime) : formatDuration(duration)}</span>
              <Mic className="size-2.5" />
            </div>
          </div>
        </div>
      ) : (
        <span className="inline-flex w-fit items-center gap-1 rounded-full border border-current/25 px-2 py-0.5 text-xs">
          <Mic className="size-3" />
          Voice note
        </span>
      )}

      {transcript?.trim() ? (
        <p
          className={cn(
            "border-t pt-1.5 text-xs italic leading-relaxed",
            inverted ? "border-white/20 text-white/90" : "border-current/15 text-current/80",
          )}
        >
          “{transcript.trim()}”
        </p>
      ) : null}
    </div>
  );
}
