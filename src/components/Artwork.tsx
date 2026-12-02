import { forwardRef, useEffect, useState } from "react";
import { ArtworkTrack, getArtworkUrl, getYouTubeArtworkUrl, pickLocalCover } from "@/lib/audius";

type Size = "150x150" | "480x480" | "1000x1000";

interface ArtworkProps {
  track: ArtworkTrack;
  size?: Size;
  className?: string;
  alt?: string;
  eager?: boolean;
  /** "square" thumbnails may be styled as vinyl records; "wide" ones never are. */
  shape?: "square" | "wide";
}

/**
 * Artwork with a guaranteed visual: if a remote cover 404s or is blocked,
 * it silently swaps to a deterministic local cover instead of a broken image.
 */
export const Artwork = forwardRef<HTMLImageElement, ArtworkProps>(function Artwork({ track, size = "480x480", className, alt, eager, shape = "square" }, ref) {
  const primary = getArtworkUrl(track, size);
  const [src, setSrc] = useState(primary);

  useEffect(() => {
    setSrc(primary);
  }, [primary]);

  return (
    <img
      ref={ref}
      src={src}
      data-artwork={shape}
      alt={alt ?? track.title}
      className={className}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      referrerPolicy="no-referrer"
      draggable={false}
      onError={() => {
        const fb = pickLocalCover(track.id);
        const youtube = getYouTubeArtworkUrl(track);
        // Provider proxies can expire: try the original thumbnail before the local cover.
        if (src === primary && youtube && src !== youtube) setSrc(youtube);
        else if (src !== fb) setSrc(fb);
      }}
    />
  );
});
