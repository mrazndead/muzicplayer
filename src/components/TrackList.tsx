import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Play, Pause, Heart, Headphones, Share2, Download, Loader2, Radio } from "lucide-react";
import { AudiusTrack, getShareUrl, formatPlayCount, getDownloadUrl, canDownload } from "@/lib/audius";
import { isYouTubeTrack, downloadYouTubeTrack } from "@/lib/youtubeMp3";
import { Artwork } from "./Artwork";
import { EqualizerBars } from "./EqualizerBars";
import { toast } from "sonner";

interface TrackListProps {
  tracks: AudiusTrack[];
  currentTrackId?: string;
  isPlaying: boolean;
  onPlay: (track: AudiusTrack, index: number) => void;
  title?: string;
  isFavorite?: (id: string) => boolean;
  onToggleFavorite?: (track: AudiusTrack) => void;
  onLoadMore?: () => void;
  isLoadingMore?: boolean;
  hasMore?: boolean;
  onStartRadio?: (track: AudiusTrack) => void;
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function shareTrack(track: AudiusTrack) {
  const url = getShareUrl(track);
  if (navigator.share) {
    navigator.share({ title: track.title, text: `${track.title} by ${track.user.name}`, url }).catch(() => {});
  } else {
    navigator.clipboard.writeText(url).then(() => toast.success("Link copied!")).catch(() => {});
  }
}

function safeFileName(track: AudiusTrack) {
  return `${track.user.name} - ${track.title}`.replace(/[^\w\s.-]/g, "").trim().slice(0, 120) || "track";
}

async function downloadTrack(track: AudiusTrack) {
  let url: string | null = null;
  try {
    url = await getDownloadUrl(track);
    if (!url) {
      toast.error("This track can't be downloaded");
      return;
    }
    const res = await fetch(url);
    if (!res.ok) throw new Error(String(res.status));
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = `${safeFileName(track)}.mp3`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
    toast.success("Saved as MP3");
  } catch {
    // Fall back to opening the file directly (e.g. when CORS blocks the fetch).
    if (url) window.open(url, "_blank", "noopener");
    else toast.error("Couldn't prepare the download. Please try again.");
  }
}

const SOURCE_LABELS: Record<string, { label: string; className: string }> = {
  audius: { label: "AUDIUS", className: "bg-fuchsia-500/15 text-fuchsia-300 ring-fuchsia-400/20" },
  jamendo: { label: "JAMENDO", className: "bg-emerald-500/15 text-emerald-300 ring-emerald-400/20" },
  ccmixter: { label: "CCMIXTER", className: "bg-primary/15 text-primary ring-primary/20" },
  archive: { label: "ARCHIVE", className: "bg-amber-500/15 text-amber-300 ring-amber-400/20" },
  local: { label: "LOCAL", className: "bg-sky-500/15 text-sky-300 ring-sky-400/20" },
  youtube: { label: "YOUTUBE", className: "bg-red-500/15 text-red-300 ring-red-400/20" },
};

export function TrackList({ tracks, currentTrackId, isPlaying, onPlay, title, isFavorite, onToggleFavorite, onLoadMore, isLoadingMore, hasMore, onStartRadio }: TrackListProps) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  // Infinite scroll via IntersectionObserver
  useEffect(() => {
    if (!onLoadMore || !hasMore || isLoadingMore) return;
    const sentinel = sentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          onLoadMore();
        }
      },
      { rootMargin: "200px" }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [onLoadMore, hasMore, isLoadingMore]);

  if (!tracks.length) return null;

  return (
    <div>
      {title && (
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-heading text-sm font-semibold text-foreground tracking-wide uppercase opacity-70">
            {title}
          </h2>
          <span className="text-[10px] text-muted-foreground font-medium tracking-wider uppercase">{tracks.length} tracks</span>
        </div>
      )}
      <div className="space-y-1">
        {tracks.map((track, i) => {
          const isCurrent = track.id === currentTrackId;
          const liked = isFavorite?.(track.id) ?? false;
          return (
            <motion.div
              key={track.id}
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: Math.min(i * 0.02, 0.5) }}
              className={`w-full flex items-center gap-3 p-2.5 rounded-2xl transition-all duration-200 text-left group
                ${isCurrent
                  ? "glass-card ring-1 ring-primary/30"
                  : "hover:bg-secondary/40"
                }`}
            >
              {/* Track number or equalizer */}
              <span className="text-xs text-muted-foreground w-5 flex items-center justify-end font-medium tabular-nums flex-shrink-0">
                {isCurrent ? <EqualizerBars isPlaying={isPlaying} barCount={3} /> : String(i + 1).padStart(2, "0")}
              </span>

              <button
                onClick={() => onPlay(track, i)}
                aria-label={`Play ${track.title}`}
                className="relative w-12 h-12 rounded-xl overflow-hidden flex-shrink-0 bg-muted"
              >
                <Artwork track={track} size="150x150" className="w-full h-full object-cover" />
                <div className={`absolute inset-0 bg-background/50 flex items-center justify-center transition-opacity
                  ${isCurrent ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}>
                  {isCurrent && isPlaying ? (
                    <Pause className="w-4 h-4 text-primary" />
                  ) : (
                    <Play className="w-4 h-4 text-primary ml-0.5" />
                  )}
                </div>
              </button>

              <button onClick={() => onPlay(track, i)} className="flex-1 min-w-0 text-left">
                <p className={`text-sm font-medium line-clamp-1 ${isCurrent ? "text-primary" : "text-foreground"}`}>
                  {track.title}
                </p>
                <div className="flex items-center gap-2 mt-0.5">
                  <p className="text-xs text-muted-foreground line-clamp-1">
                    {track.user.name}
                  </p>
                  {(() => {
                    const src = track.source ?? (track.isLocal ? "local" : "audius");
                    const meta = SOURCE_LABELS[src];
                    if (!meta || src === "audius") return null;
                    return (
                      <span className={`text-[8px] font-bold tracking-wider px-1.5 py-0.5 rounded ring-1 ${meta.className} flex-shrink-0`}>
                        {meta.label}
                      </span>
                    );
                  })()}
                  {track.play_count > 0 && (
                    <span className="hidden sm:flex items-center gap-0.5 text-[10px] text-muted-foreground/60 flex-shrink-0">
                      <Headphones className="w-2.5 h-2.5" />
                      {formatPlayCount(track.play_count)}
                    </span>
                  )}
                </div>
              </button>

              {onStartRadio && (
                <button
                  onClick={(e) => { e.stopPropagation(); onStartRadio(track); }}
                  aria-label={`Start radio from ${track.title}`}
                  className="p-1.5 rounded-full transition-colors flex-shrink-0 opacity-60 hover:opacity-100 md:opacity-0 md:group-hover:opacity-100"
                >
                  <Radio className="w-3.5 h-3.5 text-muted-foreground hover:text-primary" />
                </button>
              )}

              {/* Share */}
              <button
                onClick={(e) => { e.stopPropagation(); shareTrack(track); }}
                aria-label="Share track"
                className="hidden sm:block p-1.5 rounded-full transition-colors flex-shrink-0 opacity-60 hover:opacity-100 md:opacity-0 md:group-hover:opacity-100"
              >
                <Share2 className="w-3.5 h-3.5 text-muted-foreground hover:text-foreground" />
              </button>

              {/* Download: converter for YouTube songs, direct file for freely licensed sources */}
              {(isYouTubeTrack(track) || canDownload(track)) && (
                <button
                  onClick={async (e) => {
                    e.stopPropagation();
                    setDownloadingId(track.id);
                    try {
                      if (isYouTubeTrack(track)) await downloadYouTubeTrack(track);
                      else await downloadTrack(track);
                    } finally { setDownloadingId(null); }
                  }}
                  disabled={downloadingId === track.id}
                  aria-label={`Download ${track.title} as MP3`}
                  title={isYouTubeTrack(track) ? "Convert to MP3 and download" : "Download as MP3"}
                  className="p-1.5 rounded-full transition-colors flex-shrink-0 opacity-60 hover:opacity-100 md:opacity-0 md:group-hover:opacity-100 disabled:opacity-100"
                >
                  {downloadingId === track.id ? (
                    <Loader2 className="w-3.5 h-3.5 text-primary animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5 text-muted-foreground hover:text-foreground" />
                  )}
                </button>
              )}

              {onToggleFavorite && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleFavorite(track);
                  }}
                  className="p-1.5 rounded-full transition-colors flex-shrink-0"
                >
                  <Heart
                    className={`w-4 h-4 transition-colors ${liked ? "fill-accent text-accent" : "text-muted-foreground/40 hover:text-muted-foreground"}`}
                  />
                </button>
              )}

              <span className="text-xs text-muted-foreground flex-shrink-0 tabular-nums">
                {formatDuration(track.duration)}
              </span>
            </motion.div>
          );
        })}
      </div>

      {/* Infinite scroll sentinel */}
      {onLoadMore && hasMore && (
        <div ref={sentinelRef} className="flex justify-center py-6">
          {isLoadingMore && (
            <span className="flex items-center gap-2 text-sm text-muted-foreground">
              <div className="w-4 h-4 rounded-full border-2 border-primary border-t-transparent animate-spin" />
              Loading more...
            </span>
          )}
        </div>
      )}
    </div>
  );
}
