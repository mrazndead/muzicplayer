import { useState, useRef, useCallback, useEffect } from "react";
import { toast } from "sonner";
import { defaultEqualizerGain } from "@/lib/equalizer";
import { AudiusTrack, getStreamUrl, getArtworkUrl } from "@/lib/audius";
import {
  isYouTubeTrack,
  youTubeVideoId,
  playYouTube,
  pauseYouTube,
  resumeYouTube,
  stopYouTube,
  setYouTubeBridgeCallbacks,
  setYouTubeVolume,
  seekYouTube,
} from "@/lib/youtubeBridge";

export interface PlayerState {
  currentTrack: AudiusTrack | null;
  isPlaying: boolean;
  buffering: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  queue: AudiusTrack[];
  queueIndex: number;
  shuffle: boolean;
  repeat: "off" | "all" | "one";
}

export function useAudioPlayer() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [state, setState] = useState<PlayerState>({
    currentTrack: null,
    isPlaying: false,
    buffering: false,
    currentTime: 0,
    duration: 0,
    volume: 0.7,
    queue: [],
    queueIndex: -1,
    shuffle: false,
    repeat: "off",
  });


  // Store state ref for use in callbacks
  const stateRef = useRef(state);
  stateRef.current = state;

  const handleTrackEndRef = useRef<() => void>(() => {});
  const nextTrackRef = useRef<() => void>(() => {});
  const prevTrackRef = useRef<() => void>(() => {});

  const audioContextRef = useRef<AudioContext | null>(null);
  const filtersRef = useRef<BiquadFilterNode[]>([]);
  const sourceRef = useRef<MediaElementAudioSourceNode | null>(null);

  useEffect(() => {
    const audio = new Audio();
    audio.volume = 0.7;
    audio.preload = "auto";
    audio.crossOrigin = "anonymous";
    audioRef.current = audio;

    audio.addEventListener("timeupdate", () => {
      setState((s) => ({ ...s, currentTime: audio.currentTime }));
    });
    audio.addEventListener("loadedmetadata", () => {
      setState((s) => ({ ...s, duration: audio.duration }));
    });
    audio.addEventListener("waiting", () => {
      setState((s) => (s.buffering ? s : { ...s, buffering: true }));
    });
    audio.addEventListener("playing", () => {
      setState((s) => ({ ...s, buffering: false, isPlaying: true }));
    });
    audio.addEventListener("canplay", () => {
      setState((s) => (s.buffering ? { ...s, buffering: false } : s));
    });
    audio.addEventListener("ended", () => {
      handleTrackEndRef.current();
    });
    audio.addEventListener("pause", () => {
      if (isYouTubeTrack(stateRef.current.currentTrack?.id)) return;
      setState((s) => ({ ...s, isPlaying: false }));
      if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused";
    });
    audio.addEventListener("play", () => {
      if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing";

      // Lazily create AudioContext + EQ filters on first play
      if (!audioContextRef.current) {
        try {
          const ctx = new AudioContext();
          audioContextRef.current = ctx;
          const source = ctx.createMediaElementSource(audio);
          sourceRef.current = source;

          const EQ_FREQS = [60, 230, 910, 3600, 14000];
          const filters = EQ_FREQS.map((freq, i) => {
            const f = ctx.createBiquadFilter();
            f.type = i === 0 ? "lowshelf" : i === EQ_FREQS.length - 1 ? "highshelf" : "peaking";
            f.frequency.value = freq;
            f.gain.value = defaultEqualizerGain(i);
            f.Q.value = 1;
            return f;
          });
          // Chain: source -> filters -> destination
          let prev: AudioNode = source;
          filters.forEach((f) => { prev.connect(f); prev = f; });
          prev.connect(ctx.destination);
          filtersRef.current = filters;
        } catch (err) {
          console.warn("AudioContext/EQ unavailable, falling back to plain playback:", err);
        }
      }
      if (audioContextRef.current && audioContextRef.current.state === "suspended") {
        audioContextRef.current.resume().catch(() => {});
      }
      setState((s) => ({ ...s, isPlaying: true }));
    });
    audio.addEventListener("error", async () => {
      const err = audio.error;
      console.error("Audio playback error:", err?.code, err?.message);
      const track = stateRef.current.currentTrack;
      if (!track || track.isLocal) {
        setState((s) => ({ ...s, isPlaying: false, buffering: false }));
        return;
      }
      // Retry with rotated Audius discovery hosts (up to 2 attempts) before giving up.
      const isAudius = (track.source ?? "audius") === "audius";
      const store = audio as unknown as { __pulseRetryId?: string; __pulseRetryCount?: number };
      if (store.__pulseRetryId !== track.id) {
        store.__pulseRetryId = track.id;
        store.__pulseRetryCount = 0;
      }
      if (isAudius && (store.__pulseRetryCount ?? 0) < 2) {
        store.__pulseRetryCount = (store.__pulseRetryCount ?? 0) + 1;
        try {
          const { rotateStreamHost, getStreamUrl } = await import("@/lib/audius");
          rotateStreamHost();
          const url = await getStreamUrl(track.id);
          audio.src = url;
          audio.load();
          await audio.play();
          return;
        } catch (e) {
          console.warn("Retry with rotated host failed:", e);
        }
      }
      setState((s) => ({ ...s, isPlaying: false, buffering: false }));
      // Auto-skip broken tracks so the queue keeps flowing.
      setTimeout(() => handleTrackEndRef.current?.(), 400);
    });


    return () => {
      stopYouTube();
      audio.pause();
      audio.src = "";
    };
  }, []);

  const updateMediaSession = useCallback((track: AudiusTrack) => {
    if (!("mediaSession" in navigator)) return;
    const artworkSources: MediaImage[] = [
      { src: getArtworkUrl(track, "150x150"), sizes: "150x150", type: "image/jpeg" },
      { src: getArtworkUrl(track, "480x480"), sizes: "480x480", type: "image/jpeg" },
      { src: getArtworkUrl(track, "1000x1000"), sizes: "1000x1000", type: "image/jpeg" },
    ];

    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.user.name,
      album: track.genre || "Pulse",
      artwork: artworkSources,
    });
  }, []);

  // Keep MediaSession action handlers in sync
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.setActionHandler("play", () => {
      if (isYouTubeTrack(stateRef.current.currentTrack?.id)) resumeYouTube();
      else audioRef.current?.play().catch(() => toast.error("Tap Play to start audio."));
    });
    navigator.mediaSession.setActionHandler("pause", () => {
      if (isYouTubeTrack(stateRef.current.currentTrack?.id)) pauseYouTube();
      else audioRef.current?.pause();
    });
    navigator.mediaSession.setActionHandler("previoustrack", () => handleTrackEndRef.current && prevTrackRef.current());
    navigator.mediaSession.setActionHandler("nexttrack", () => nextTrackRef.current());
    return () => {
      navigator.mediaSession.setActionHandler("play", null);
      navigator.mediaSession.setActionHandler("pause", null);
      navigator.mediaSession.setActionHandler("previoustrack", null);
      navigator.mediaSession.setActionHandler("nexttrack", null);
    };
  }, []);

  const playAudioForTrack = useCallback(async (track: AudiusTrack) => {
    const audio = audioRef.current;
    if (!audio) return;
    setState((s) => ({ ...s, buffering: true, isPlaying: false }));
    // YouTube tracks play through the hidden iframe bridge (audio-only).
    if (isYouTubeTrack(track.id)) {
      audio.pause();
      audio.removeAttribute("src");
      setYouTubeVolume(stateRef.current.volume);
      playYouTube(youTubeVideoId(track.id));
      setState((s) => ({ ...s, duration: track.duration || 0 }));
      updateMediaSession(track);
      return;
    }
    stopYouTube();
    let url: string;
    try {
      url = track.streamUrl ? track.streamUrl : await getStreamUrl(track.id);
    } catch (err) {
      console.error("Could not resolve stream URL:", err);
      setState((s) => ({ ...s, buffering: false, isPlaying: false }));
      return;
    }
    // Blob URLs are same-origin and don't need (and may be tripped up by) crossOrigin.
    // Remote streams need crossOrigin="anonymous" so the AudioContext EQ can read samples.
    const isBlob = url.startsWith("blob:");
    if (isBlob) {
      if (audio.crossOrigin !== null) audio.removeAttribute("crossorigin");
    } else {
      if (audio.crossOrigin !== "anonymous") audio.crossOrigin = "anonymous";
    }
    audio.src = url;
    try {
      audio.load();
    } catch {
      /* some browsers throw if load() races a pending source change */
    }
    try {
      await audio.play();
    } catch (err) {
      console.error("audio.play() failed:", err);
      setState((s) => ({ ...s, buffering: false, isPlaying: false }));
      toast.error("Audio couldn't start. Tap Play to try again.");
    }
    updateMediaSession(track);
  }, [updateMediaSession]);

  /** Next index respecting shuffle (never immediately repeats the same track) and repeat mode. */
  const pickNextIndex = useCallback((s: PlayerState, wrap: boolean): number => {
    if (s.queue.length === 0) return -1;
    if (s.shuffle) {
      if (s.queue.length === 1) return 0;
      let idx = Math.floor(Math.random() * s.queue.length);
      if (idx === s.queueIndex) idx = (idx + 1) % s.queue.length;
      return idx;
    }
    const next = s.queueIndex + 1;
    if (next < s.queue.length) return next;
    return wrap ? 0 : -1;
  }, []);

  const goToIndex = useCallback((idx: number) => {
    const s = stateRef.current;
    const track = s.queue[idx];
    if (!track) return;
    playAudioForTrack(track);
    setState((prev) => ({ ...prev, currentTrack: track, queueIndex: idx, currentTime: 0 }));
  }, [playAudioForTrack]);

  const handleTrackEnd = useCallback(() => {
    const s = stateRef.current;
    if (s.repeat === "one") {
      if (s.currentTrack && isYouTubeTrack(s.currentTrack.id)) {
        seekYouTube(0);
        resumeYouTube();
        return;
      }
      const audio = audioRef.current;
      if (audio) {
        audio.currentTime = 0;
        audio.play().catch(console.error);
      }
      return;
    }

    const nextIdx = pickNextIndex(s, s.repeat === "all");
    if (nextIdx >= 0) {
      goToIndex(nextIdx);
    } else {
      setState((prev) => ({ ...prev, isPlaying: false, buffering: false }));
    }
  }, [pickNextIndex, goToIndex]);


  // Keep refs in sync so listeners always call the latest version
  handleTrackEndRef.current = handleTrackEnd;

  const playTrack = useCallback(async (track: AudiusTrack, queue?: AudiusTrack[], index?: number) => {
    setState((s) => ({
      ...s,
      currentTrack: track,
      isPlaying: false,
      currentTime: 0,
      queue: queue || s.queue,
      queueIndex: index ?? s.queueIndex,
    }));
    await playAudioForTrack(track);
  }, [playAudioForTrack]);

  // YouTube bridge events feed the same player state.
  useEffect(() => {
    setYouTubeBridgeCallbacks({
      onEnded: () => handleTrackEndRef.current(),
      onState: (playing) => {
        setState((s) => ({ ...s, isPlaying: playing, buffering: false }));
        if ("mediaSession" in navigator) navigator.mediaSession.playbackState = playing ? "playing" : "paused";
      },
      onProgress: (currentTime, duration) => setState((s) => ({ ...s, currentTime, duration: duration || s.duration })),
      onError: (message) => {
        // Unplayable YouTube songs skip ahead so AI DJ and radio queues keep flowing.
        const s = stateRef.current;
        if (s.queue.length > 1) {
          toast.error("That YouTube song can't play here — skipping to the next one.");
          setTimeout(() => nextTrackRef.current(), 400);
        } else toast.error(message);
      },
    });
    return () => setYouTubeBridgeCallbacks({});
  }, []);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    const cur = stateRef.current.currentTrack;
    if (!audio || !cur) return;
    if (isYouTubeTrack(cur.id)) {
      if (stateRef.current.isPlaying || stateRef.current.buffering) {
        pauseYouTube();
        setState((s) => ({ ...s, isPlaying: false, buffering: false }));
      } else {
        resumeYouTube();
        setState((s) => ({ ...s, buffering: true }));
      }
      return;
    }
    if (audio.paused) {
      audio.play().catch(console.error);
    } else {
      audio.pause();
    }
  }, []);

  /** Unconditional pause — used by the sleep timer so it can never resume playback. */
  const pause = useCallback(() => {
    audioRef.current?.pause();
    if (isYouTubeTrack(stateRef.current.currentTrack?.id)) {
      pauseYouTube();
      setState((s) => ({ ...s, isPlaying: false }));
    }
  }, []);


  const seek = useCallback((time: number) => {
    if (isYouTubeTrack(stateRef.current.currentTrack?.id)) {
      seekYouTube(time);
      return;
    }
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = time;
  }, []);

  const setVolume = useCallback((vol: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = vol;
    setYouTubeVolume(vol);
    setState((s) => ({ ...s, volume: vol }));
  }, []);

  const nextTrack = useCallback(() => {
    // Manual skip always wraps so the button never feels dead at the end of a queue.
    const nextIdx = pickNextIndex(stateRef.current, true);
    if (nextIdx >= 0) goToIndex(nextIdx);
  }, [pickNextIndex, goToIndex]);

  const prevTrack = useCallback(() => {
    const s = stateRef.current;
    // If more than 3 seconds in, restart current track
    if (s.currentTime > 3) {
      if (isYouTubeTrack(s.currentTrack?.id)) {
        seekYouTube(0);
        return;
      }
      const audio = audioRef.current;
      if (audio) audio.currentTime = 0;
      return;
    }
    if (s.queue.length === 0) return;
    const prevIdx = s.queueIndex - 1 >= 0 ? s.queueIndex - 1 : s.queue.length - 1;
    goToIndex(prevIdx);
  }, [goToIndex]);


  // Sync refs for MediaSession handlers
  nextTrackRef.current = nextTrack;
  prevTrackRef.current = prevTrack;

  const toggleShuffle = useCallback(() => {
    setState((s) => ({ ...s, shuffle: !s.shuffle }));
  }, []);

  const toggleRepeat = useCallback(() => {
    setState((s) => ({
      ...s,
      repeat: s.repeat === "off" ? "all" : s.repeat === "all" ? "one" : "off",
    }));
  }, []);

  /** Append tracks to the end of the queue without interrupting playback (skips duplicates). */
  const appendToQueue = useCallback((more: AudiusTrack[]) => {
    setState((s) => {
      const seen = new Set(s.queue.map((t) => t.id));
      const fresh = more.filter((t) => !seen.has(t.id));
      return fresh.length ? { ...s, queue: [...s.queue, ...fresh] } : s;
    });
  }, []);

  return {
    ...state,
    playTrack,
    appendToQueue,
    togglePlay,
    pause,
    seek,
    setVolume,
    nextTrack,
    prevTrack,
    toggleShuffle,
    toggleRepeat,
    audioContext: audioContextRef.current,
    eqFilters: filtersRef.current,
  };
}
