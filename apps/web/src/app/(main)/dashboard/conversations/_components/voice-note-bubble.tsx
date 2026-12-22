"use client";

import * as React from "react";
import { Mic, Pause, Play } from "lucide-react";

import { cn } from "@/lib/utils";

interface VoiceNoteBubbleProps {
  url: string;
  contentType: string;
  transcript?: string | null;
  inverted?: boolean;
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
}: VoiceNoteBubbleProps) {
  const audioRef = React.useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = React.useState(false);
  const [currentTime, setCurrentTime] = React.useState(0);
  const [duration, setDuration] = React.useState(0);
  const [loadFailed, setLoadFailed] = React.useState(false);

  const canPlay = isPlayableHttpsUrl(url) && !loadFailed;
  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el || !canPlay) return;
    if (playing) {
      el.pause();
      setPlaying(false);
      return;
    }
    try {
      await el.play();
      setPlaying(true);
    } catch {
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
            ref={audioRef}
            preload="metadata"
            onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime || 0)}
            onEnded={() => {
              setPlaying(false);
              setCurrentTime(0);
            }}
            onError={() => {
              setLoadFailed(true);
              setPlaying(false);
            }}
          >
            <source src={url} type={contentType.split(";")[0]?.trim() || "audio/ogg"} />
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
