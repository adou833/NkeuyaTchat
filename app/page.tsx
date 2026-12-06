'use client';

import React, { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { ArrowLeft, Send, LogOut, ShieldCheck, Paperclip, X, Mic, Square, Phone, PhoneOff, PhoneIncoming, MicOff, UserPlus } from 'lucide-react';
import { useAudioCall } from '@/hooks/useAudioCall';

const SALONS = [
  { id: 'general', name: 'Général', icon: '💬' },
  { id: 'photos-familiales', name: 'Photos familiales', icon: '📸' },
  { id: 'femmes', name: 'Femmes', icon: '👩🏾' },
  { id: 'hommes', name: 'Hommes', icon: '👨🏾' },
  { id: 'filles', name: 'Filles', icon: '👧🏾' },
  { id: 'garcons', name: 'Garçons', icon: '👦🏾' },
  { id: 'petits-fils-et-filles', name: 'Petits-fils et filles', icon: '👶🏾' },
];

const DEFAULT_SALON_IDS = ['general', 'photos-familiales'];
const ALL_SALON_IDS = SALONS.map((s) => s.id);
const ALLOWED_SALONS_STORAGE_KEY = 'nkeuya_allowed_salons';

type GenericRow = Record<string, unknown>;

type DocumentAttachment = {
  name: string;
  url: string;
};

const TEXT_CANDIDATES = ['contenu', 'message', 'texte', 'content', 'body', 'text'];
const SENDER_CANDIDATES = [
  'expediteur',
  'expéditeur',
  'sender_name',
  'sender',
  'author',
  'auteur',
  'nom_complet',
  'full_name',
];
const DATE_CANDIDATES = ['created_at', 'créer_à', 'cree_a', 'créé_à', 'date'];

const AUDIO_EXT_REGEX = /\.(mp3|m4a|ogg|oga|wav|aac|opus|webm)(?:$|[?#])/i;
const VIDEO_EXT_REGEX = /\.(mp4|mov|webm|m4v|3gp|mkv|avi)(?:$|[?#])/i;
const MEDIA_ACTIVE_EVENT = 'nkeuya-media-active';

function pickField(row: GenericRow | null, candidates: string[]): string | null {
  if (!row) return null;
  for (const key of candidates) {
    if (key in row) return key;
  }
  const lowerMap = new Map<string, string>();
  for (const k of Object.keys(row)) {
    lowerMap.set(k.toLowerCase().trim(), k);
  }
  for (const cand of candidates) {
    const found = lowerMap.get(cand.toLowerCase().trim());
    if (found) return found;
  }
  return null;
}

function formatMessageTime(rawDate: unknown): string {
  if (rawDate === undefined || rawDate === null || String(rawDate).trim() === '') {
    return '';
  }
  const d = new Date(String(rawDate));
  if (Number.isNaN(d.getTime())) {
    return '';
  }
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function getSalonIdFromLocation(): string {
  if (typeof window === 'undefined') return 'general';
  const parts = window.location.pathname.split('/').filter(Boolean);
  const salonIndex = parts.indexOf('salon');
  if (salonIndex !== -1 && parts[salonIndex + 1]) {
    return parts[salonIndex + 1];
  }
  return 'general';
}

function extractUserDisplayName(rawUser: string | null | undefined): string {
  if (!rawUser) return '';
  let candidate = rawUser.trim();
  if (!candidate) return '';
  if (candidate.startsWith('{')) {
    try {
      const parsed = JSON.parse(candidate) as Record<string, unknown>;
      const nameVal =
        parsed.nom_complet ??
        parsed.full_name ??
        parsed.name ??
        parsed.user ??
        parsed.nom ??
        '';
      candidate = String(nameVal).trim();
    } catch {
      // garder candidate tel quel
    }
  }
  return candidate;
}

function checkIsAdmin(rawUser: string | null | undefined): boolean {
  const candidate = extractUserDisplayName(rawUser);
  if (!candidate) return false;
  return candidate.toLowerCase().replace(/\s+/g, ' ') === 'eric mabom';
}

function normalizeSalonList(raw: unknown): string[] {
  let list: string[] = [];
  if (Array.isArray(raw)) {
    list = raw.map((item) => String(item).trim()).filter(Boolean);
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed) {
      if (trimmed.startsWith('[')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) {
            list = parsed.map((item) => String(item).trim()).filter(Boolean);
          }
        } catch {
          // fallback séparateur virgule
        }
      }
      if (list.length === 0) {
        list = trimmed
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      }
    }
  }
  const validKnown = list.filter((id) => ALL_SALON_IDS.includes(id));
  return Array.from(new Set([...DEFAULT_SALON_IDS, ...validKnown]));
}

function readStoredAllowedSalons(isAdminUser: boolean): string[] {
  if (isAdminUser) return ALL_SALON_IDS;
  if (typeof window === 'undefined') return DEFAULT_SALON_IDS;
  const raw = window.localStorage.getItem(ALLOWED_SALONS_STORAGE_KEY);
  return normalizeSalonList(raw);
}

function extractAllowedSalonsFromRow(row: GenericRow, isAdminUser: boolean): string[] {
  if (isAdminUser) return ALL_SALON_IDS;
  const rawSalons =
    row.allowed_salons ??
    row['salons_autorisés'] ??
    row['salons_autorises'] ??
    row.salons;
  return normalizeSalonList(rawSalons);
}

function formatAudioClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function extractAudioTitle(url: string): string {
  try {
    const pathname = new URL(url).pathname;
    const raw = decodeURIComponent(pathname.split('/').pop() || 'Audio');
    const cleaned = raw
      .replace(/^\d+-/, '')
      .replace(/\.[^.]+$/, '')
      .replace(/_+/g, ' ')
      .replace(/\s*-\s*/g, ' - ')
      .trim();
    return cleaned || 'Audio';
  } catch {
    return 'Audio';
  }
}

function extractFileNameFromUrl(url: string): string {
  try {
    const pathname = new URL(url).pathname;
    const raw = decodeURIComponent(pathname.split('/').pop() || 'Document');
    return raw.replace(/^\d+-/, '').trim() || 'Document';
  } catch {
    return 'Document';
  }
}

function safeDecodeUrl(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

function parseMediaFromBody(body: string): {
  audioUrls: string[];
  videoUrls: string[];
  docAttachments: DocumentAttachment[];
  remainingText: string;
} {
  const urlMatches = body.match(/https?:\/\/[^\s"'<>]+/g) ?? [];
  const audioUrls: string[] = [];
  const videoUrls: string[] = [];
  const docAttachments: DocumentAttachment[] = [];

  for (const rawUrl of urlMatches) {
    const cleanedUrl = rawUrl.replace(/[)\]>.,;]+$/, '');
    const decodedUrl = safeDecodeUrl(cleanedUrl);
    if (AUDIO_EXT_REGEX.test(cleanedUrl) || AUDIO_EXT_REGEX.test(decodedUrl)) {
      audioUrls.push(cleanedUrl);
    } else if (VIDEO_EXT_REGEX.test(cleanedUrl) || VIDEO_EXT_REGEX.test(decodedUrl)) {
      videoUrls.push(cleanedUrl);
    } else {
      docAttachments.push({
        name: extractFileNameFromUrl(cleanedUrl),
        url: cleanedUrl,
      });
    }
  }

  const allUrls = [...audioUrls, ...videoUrls, ...docAttachments.map((d) => d.url)];
  if (allUrls.length === 0) {
    return { audioUrls: [], videoUrls: [], docAttachments: [], remainingText: body };
  }

  const lines = body
    .split('\n')
    .map((line) => {
      let nextLine = line;
      for (const u of allUrls) {
        if (nextLine.includes(u)) {
          nextLine = nextLine
            .replace(/^📎\s*[^:\n]*:\s*/, '')
            .replace(u, '')
            .trim();
        }
      }
      return nextLine;
    })
    .filter((line) => line.length > 0);

  return {
    audioUrls,
    videoUrls,
    docAttachments,
    remainingText: lines.join('\n'),
  };
}

function WhatsAppAudioBubblePlayer({ src }: { src: string }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const [effectiveSrc, setEffectiveSrc] = useState(src);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [audioError, setAudioError] = useState<string | null>(null);
  const title = extractAudioTitle(src);

  useEffect(() => {
    setEffectiveSrc(src);
    setAudioError(null);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, [src]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.muted = false;
    audio.volume = 1;

    const onLoadedMetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
      setAudioError(null);
    };

    const onDurationChange = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
    };

    const onTimeUpdate = () => {
      setCurrentTime(audio.currentTime || 0);
    };

    const onEnded = () => {
      setIsPlaying(false);
      setCurrentTime(0);
    };

    const onPause = () => {
      setIsPlaying(false);
    };

    const onError = () => {
      setIsPlaying(false);
      setAudioError("Impossible de lire ce vocal directement.");
    };

    const onAnotherMediaPlay = (ev: Event) => {
      const custom = ev as CustomEvent<{ activeSrc: string }>;
      if (custom.detail?.activeSrc !== src && !audio.paused) {
        audio.pause();
        setIsPlaying(false);
      }
    };

    audio.addEventListener("loadedmetadata", onLoadedMetadata);
    audio.addEventListener("durationchange", onDurationChange);
    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("error", onError);
    window.addEventListener(MEDIA_ACTIVE_EVENT, onAnotherMediaPlay as EventListener);

    return () => {
      audio.pause();
      audio.removeEventListener("loadedmetadata", onLoadedMetadata);
      audio.removeEventListener("durationchange", onDurationChange);
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("error", onError);
      window.removeEventListener(MEDIA_ACTIVE_EVENT, onAnotherMediaPlay as EventListener);
    };
  }, [effectiveSrc, src]);

  const handleTogglePlay = async () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (!audio.paused) {
      audio.pause();
      setIsPlaying(false);
      return;
    }

    setAudioError(null);
    audio.muted = false;
    audio.volume = 1;
    window.dispatchEvent(
      new CustomEvent(MEDIA_ACTIVE_EVENT, { detail: { activeSrc: src } })
    );

    try {
      if (audio.readyState === 0) {
        audio.load();
      }
      await audio.play();
      setIsPlaying(true);
    } catch {
      try {
        const res = await fetch(src);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const rawBlob = await res.blob();
        if (rawBlob.size < 400) {
          setAudioError("Fichier vocal vide (micro silencieux lors de l'enregistrement).");
          setIsPlaying(false);
          return;
        }
        const cleanType = rawBlob.type ? rawBlob.type.split(";")[0] : "audio/webm";
        const typedBlob = new Blob([rawBlob], { type: cleanType });
        if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
        const localUrl = URL.createObjectURL(typedBlob);
        blobUrlRef.current = localUrl;
        setEffectiveSrc(localUrl);
        audio.src = localUrl;
        audio.load();
        await audio.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
        setAudioError("Lecture audio bloquée sur cet appareil.");
      }
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const audio = audioRef.current;
    const nextVal = Number(e.target.value);
    setCurrentTime(nextVal);
    if (audio) {
      audio.currentTime = nextVal;
    }
  };

  const maxSec = duration > 0 ? duration : 1;
  const pct = Math.min(100, Math.max(0, (currentTime / maxSec) * 100));

  return (
    <div className="mt-1.5 bg-[#f0f2f5] rounded-xl px-2.5 py-2 border border-gray-200/90 max-w-full">
      <audio ref={audioRef} src={effectiveSrc} preload="none" playsInline className="hidden" />

      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => void handleTogglePlay()}
          aria-label={isPlaying ? "Pause" : "Lecture"}
          className="w-8 h-8 rounded-full bg-[#0284c7] hover:bg-sky-700 text-white flex items-center justify-center shrink-0 cursor-pointer transition active:scale-95"
        >
          {isPlaying ? (
            <span className="text-[10px] font-bold tracking-tighter">⏸</span>
          ) : (
            <span className="text-[11px] font-bold ml-0.5">▶</span>
          )}
        </button>

        <div className="flex-1 min-w-0">
          <p className="text-[11px] font-semibold text-gray-800 truncate mb-1 flex items-center gap-1">
            <Mic className="w-3.5 h-3.5 text-[#0284c7] shrink-0" />
            <span className="truncate">{title}</span>
          </p>
          <div className="relative flex items-center h-3.5">
            <div className="w-full h-1.5 bg-gray-300 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#0284c7] rounded-full transition-[width] duration-100"
                style={{ width: `${pct}%` }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={maxSec}
              step={0.1}
              value={Math.min(currentTime, maxSec)}
              onChange={handleSeek}
              aria-label="Position audio"
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
          </div>
          <div className="flex items-center justify-between text-[10px] text-gray-500 tabular-nums mt-0.5">
            <span>{formatAudioClock(currentTime)}</span>
            <span>{duration > 0 ? formatAudioClock(duration) : "Vocal"}</span>
          </div>
        </div>
      </div>

      {audioError && (
        <div className="mt-1.5 text-[10px] text-rose-700 flex items-center justify-between gap-2">
          <span>{audioError}</span>
          <a
            href={src}
            target="_blank"
            rel="noopener noreferrer"
            className="underline font-semibold text-[#0284c7] shrink-0"
          >
            Ouvrir
          </a>
        </div>
      )}
    </div>
  );
}


function WhatsAppVideoBubblePlayer({ src }: { src: string }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const title = extractAudioTitle(src);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const onPlay = () => {
      window.dispatchEvent(
        new CustomEvent(MEDIA_ACTIVE_EVENT, { detail: { activeSrc: src } })
      );
    };

    const onAnotherMediaPlay = (ev: Event) => {
      const custom = ev as CustomEvent<{ activeSrc: string }>;
      if (custom.detail?.activeSrc !== src && !video.paused) {
        video.pause();
      }
    };

    video.addEventListener('play', onPlay);
    window.addEventListener(MEDIA_ACTIVE_EVENT, onAnotherMediaPlay as EventListener);

    return () => {
      video.pause();
      video.removeEventListener('play', onPlay);
      window.removeEventListener(MEDIA_ACTIVE_EVENT, onAnotherMediaPlay as EventListener);
    };
  }, [src]);

  return (
    <div className="mt-1.5 bg-[#f0f2f5] rounded-xl p-2 border border-gray-200/90 max-w-full">
      <div className="overflow-hidden rounded-lg bg-black">
        <video
          ref={videoRef}
          src={src}
          controls
          playsInline
          preload="none"
          className="w-full max-h-56 bg-black object-contain"
        />
      </div>
      <p className="text-[11px] font-semibold text-gray-800 truncate mt-1.5 px-0.5">
        {title}
      </p>
    </div>
  );
}

export default function SalonPage() {
  const router = useRouter();

  const [salonId, setSalonId] = useState<string>(() => getSalonIdFromLocation());
  const [currentUser, setCurrentUser] = useState<string>('');
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [allowedSalons, setAllowedSalons] = useState<string[]>(DEFAULT_SALON_IDS);
  const [sessionLoaded, setSessionLoaded] = useState<boolean>(false);

  // Écran Connexion / Demande d'accès
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [loginName, setLoginName] = useState<string>('');
  const [loginPassword, setLoginPassword] = useState<string>('');
  const [authSubmitting, setAuthSubmitting] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string>('');
  const [authNotice, setAuthNotice] = useState<string>('');

  // Champs S'inscrire / Demande d'accès
  const [regNom, setRegNom] = useState<string>('');
  const [regPrenom, setRegPrenom] = useState<string>('');
  const [regPhone, setRegPhone] = useState<string>('');
  const [regPassword, setRegPassword] = useState<string>('');
  const [regConfirmPassword, setRegConfirmPassword] = useState<string>('');

  const [rows, setRows] = useState<GenericRow[]>([]);
  const [textCol, setTextCol] = useState<string>('contenu');
  const [senderCol, setSenderCol] = useState<string>('expediteur');
  const [dateCol, setDateCol] = useState<string | null>('created_at');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const [recordedVoiceFile, setRecordedVoiceFile] = useState<File | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceSendAfterStopRef = useRef(false);
  const voicePendingReleaseRef = useRef<boolean>(false);
  const voiceTimerRef = useRef<number | null>(null);
  const [activeDoc, setActiveDoc] = useState<DocumentAttachment | null>(null);
  const [onlineUsers, setOnlineUsers] = useState<string[]>([]);
  const [unreadBySalon, setUnreadBySalon] = useState<Record<string, number>>({});


  const playNkeuyaAlert = useCallback(() => {
    if (typeof window === 'undefined') return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        const now = ctx.currentTime;
        const osc1 = ctx.createOscillator();
        const gain1 = ctx.createGain();
        osc1.type = 'triangle';
        osc1.frequency.setValueAtTime(587.33, now);
        osc1.frequency.setValueAtTime(880, now + 0.11);
        gain1.gain.setValueAtTime(0.001, now);
        gain1.gain.exponentialRampToValueAtTime(0.14, now + 0.02);
        gain1.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
        osc1.connect(gain1);
        gain1.connect(ctx.destination);
        osc1.start(now);
        osc1.stop(now + 0.3);
        setTimeout(() => {
          void ctx.close().catch(() => {});
        }, 450);
      }
    } catch {
      // ignorer si audio bloque par le navigateur
    }
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate([120, 60, 120]);
      }
    } catch {
      // ignorer si vibration non supportee
    }
  }, []);
  const [downloadingDocUrl, setDownloadingDocUrl] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const shouldStickToBottomRef = useRef<boolean>(true);
  const forceBottomOnSalonChangeRef = useRef<boolean>(true);
  const activeSalonRequestRef = useRef<string>('');
  const messagesBySalonRef = useRef<Record<string, GenericRow[]>>({});
  const navRef = useRef<HTMLElement | null>(null);
  const isDraggingRef = useRef(false);
  const dragMovedRef = useRef(false);
  const startXRef = useRef(0);
  const startScrollLeftRef = useRef(0);

  const handleDownloadInApp = async (doc: DocumentAttachment) => {
    if (!doc.url || downloadingDocUrl === doc.url) return;
    setDownloadingDocUrl(doc.url);
    try {
      const response = await fetch(doc.url);
      const blob = await response.blob();
      const objectUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = doc.name || 'document';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => {
        window.URL.revokeObjectURL(objectUrl);
      }, 1500);
    } catch {
      setErrorMsg('Téléchargement impossible pour le moment.');
    } finally {
      setDownloadingDocUrl('');
    }
  };

  const syncSalonFromUrl = useCallback(() => {
    setSalonId(getSalonIdFromLocation());
  }, []);

  useEffect(() => {
    syncSalonFromUrl();
    window.addEventListener('popstate', syncSalonFromUrl);
    return () => {
      window.removeEventListener('popstate', syncSalonFromUrl);
    };
  }, [syncSalonFromUrl]);

  const refreshAllowedSalonsForUser = useCallback(
    async (displayName: string, adminFlag: boolean) => {
      if (!displayName) {
        setAllowedSalons(DEFAULT_SALON_IDS);
        return;
      }
      if (adminFlag) {
        setAllowedSalons(ALL_SALON_IDS);
        if (typeof window !== 'undefined') {
          window.localStorage.setItem(
            ALLOWED_SALONS_STORAGE_KEY,
            JSON.stringify(ALL_SALON_IDS)
          );
        }
        return;
      }

      const cached = readStoredAllowedSalons(false);
      setAllowedSalons(cached);

      try {
        const { data } = await supabase.from('users').select('*');
        if (Array.isArray(data)) {
          const targetNorm = displayName.toLowerCase().replace(/\s+/g, ' ');
          const matched = (data as GenericRow[]).find((row) => {
            const candidate = String(
              row.full_name ?? row.nom_complet ?? row.name ?? row.nom ?? ''
            )
              .trim()
              .toLowerCase()
              .replace(/\s+/g, ' ');
            return candidate === targetNorm;
          });
          if (matched) {
            const freshSalons = extractAllowedSalonsFromRow(matched, false);
            setAllowedSalons(freshSalons);
            if (typeof window !== 'undefined') {
              window.localStorage.setItem(
                ALLOWED_SALONS_STORAGE_KEY,
                JSON.stringify(freshSalons)
              );
            }
          }
        }
      } catch {
        // conserver les salons déjà chargés
      }
    },
    []
  );

  useEffect(() => {
    const syncUser = () => {
      if (typeof window === 'undefined') return;
      const saved =
        window.localStorage.getItem('chat_user') ||
        window.localStorage.getItem('nkeuya_user') ||
        '';
      const displayName = extractUserDisplayName(saved);
      const adminFlag = checkIsAdmin(saved);

      setCurrentUser(displayName);
      setIsAdmin(adminFlag);
      if (displayName) {
        setAllowedSalons(readStoredAllowedSalons(adminFlag));
        void refreshAllowedSalonsForUser(displayName, adminFlag);
      } else {
        setAllowedSalons(DEFAULT_SALON_IDS);
      }
      setSessionLoaded(true);
    };

    syncUser();
    window.addEventListener('storage', syncUser);
    return () => {
      window.removeEventListener('storage', syncUser);
    };
  }, [refreshAllowedSalonsForUser]);

  const visibleSalons = SALONS.filter((s) => allowedSalons.includes(s.id));
  const [targetSalonId, setTargetSalonId] = useState<string>(salonId);
  const [transferringMediaKey, setTransferringMediaKey] = useState<string | null>(null);
  const [openTransferKey, setOpenTransferKey] = useState<string | null>(null);
  const [transferDestByKey, setTransferDestByKey] = useState<Record<string, string>>({});


  const currentSalon =
    visibleSalons.find((s) => s.id === salonId) ??
    visibleSalons[0] ??
    SALONS[0];

  const handleTransferExistingMedia = async (destSalonId: string, mediaUrl: string, labelText: string, transferKey: string) => {
    if (!destSalonId || destSalonId === currentSalon.id || !mediaUrl || transferringMediaKey) return;
    const sender =
      currentUser ||
      (typeof window !== 'undefined' &&
        extractUserDisplayName(
          window.localStorage.getItem('chat_user') ||
            window.localStorage.getItem('nkeuya_user')
        )) ||
      'Eric MABOM';
    const finalContent = labelText + ' : ' + mediaUrl;
    setTransferringMediaKey(transferKey);
    setErrorMsg('');
    try {
      const detected = await detectColumnsFromSample();
      const candidateTextCols = Array.from(new Set([detected.textKey, textCol, ...TEXT_CANDIDATES])).filter((col): col is string => Boolean(col) && col !== 'username' && col !== 'user_name');
      const candidateSenderCols = Array.from(new Set([detected.senderKey, senderCol, ...SENDER_CANDIDATES])).filter((col): col is string => Boolean(col) && col !== 'username' && col !== 'user_name');
      let lastErrorMsg = '';
      let matchedSenderCol: string | null = null;
      let matchedTextCol: string | null = null;
      for (const sCol of candidateSenderCols) {
        for (const tCol of candidateTextCols) {
          const payload: GenericRow = { salon: destSalonId, [sCol]: sender, [tCol]: finalContent };
          const { error } = await supabase.from('messages').insert([payload]);
          if (!error) {
            matchedSenderCol = sCol;
            matchedTextCol = tCol;
            lastErrorMsg = '';
            break;
          }
          lastErrorMsg = error.message;
          const isMissingCol = error.message.includes('schema cache') || error.message.includes('column');
          if (!isMissingCol) break;
        }
        if (matchedTextCol || (lastErrorMsg && !lastErrorMsg.includes('schema cache') && !lastErrorMsg.includes('column'))) break;
      }
      if (matchedSenderCol) setSenderCol(matchedSenderCol);
      if (matchedTextCol) setTextCol(matchedTextCol);
      if (lastErrorMsg) {
        setErrorMsg('Erreur transfert : ' + lastErrorMsg);
      }
    } catch (err: unknown) {
      setErrorMsg('Erreur transfert : ' + (err instanceof Error ? err.message : 'Erreur inconnue'));
    } finally {
      setTransferringMediaKey(null);
    }
  };
  const [showAddCallMember, setShowAddCallMember] = useState<boolean>(false);
  const {
    callPhase,
    remotePeers,
    incomingCall,
    isMuted,
    callError,
    callDurationSec,
    startCallToUser,
    acceptIncomingCall,
    rejectIncomingCall,
    toggleMute,
    hangupCall,
  } = useAudioCall(currentUser, currentSalon.id);

  useEffect(() => {
    if (!currentUser || visibleSalons.length === 0) return;
    if (!visibleSalons.some((s) => s.id === salonId)) {
      const fallbackId = visibleSalons[0].id;
      setSalonId(fallbackId);
      if (typeof window !== 'undefined' && window.location.pathname.startsWith('/salon/')) {
        window.history.replaceState(null, '', `/salon/${fallbackId}`);
      }
    }
  }, [currentUser, salonId, visibleSalons]);

  const handleLoginSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setAuthError('');
    setAuthNotice('');

    const cleanName = loginName.trim();
    const cleanPass = loginPassword;

    if (!cleanName || !cleanPass) {
      setAuthError('Veuillez saisir votre Nom / Prénom et votre mot de passe.');
      return;
    }

    setAuthSubmitting(true);
    try {
      const normInput = cleanName.toLowerCase().replace(/\s+/g, ' ');
      const { data, error } = await supabase.from('users').select('*');

      if (error) {
        setAuthError(`Connexion impossible : ${error.message}`);
        return;
      }

      const list = Array.isArray(data) ? (data as GenericRow[]) : [];
      const foundUser = list.find((row) => {
        const fullName = String(
          row.full_name ?? row.nom_complet ?? row.name ?? ''
        )
          .trim()
          .toLowerCase()
          .replace(/\s+/g, ' ');
        const nomVal = String(row.nom ?? '').trim();
        const prenomVal = String(row.prenom ?? row['prénom'] ?? '').trim();
        const combined = `${prenomVal} ${nomVal}`.trim().toLowerCase().replace(/\s+/g, ' ');
        const combinedRev = `${nomVal} ${prenomVal}`.trim().toLowerCase().replace(/\s+/g, ' ');
        return (
          (fullName && fullName === normInput) ||
          (combined && combined === normInput) ||
          (combinedRev && combinedRev === normInput)
        );
      });

      if (!foundUser) {
        setAuthError('Compte introuvable. Vérifiez votre Nom / Prénom ou faites une demande d’accès.');
        return;
      }

      const storedPass = String(
        foundUser.password ??
          foundUser.mot_de_passe ??
          foundUser['mot de passe'] ??
          foundUser.mdp ??
          ''
      );

      if (storedPass && storedPass !== cleanPass) {
        setAuthError('Mot de passe incorrect.');
        return;
      }

      const rawStatus = String(foundUser.status ?? foundUser.statut ?? 'actif')
        .trim()
        .toLowerCase();
      if (
        rawStatus === 'en_attente' ||
        rawStatus === 'pending' ||
        rawStatus === 'en attente'
      ) {
        setAuthError(
          'Votre demande d’accès est encore en attente de validation par l’administrateur.'
        );
        return;
      }

      const displayName =
        extractUserDisplayName(
          String(
            foundUser.full_name ??
              foundUser.nom_complet ??
              foundUser.name ??
              `${String(foundUser.prenom ?? foundUser['prénom'] ?? '').trim()} ${String(foundUser.nom ?? '').trim()}`
          )
        ) || cleanName;

      const adminFlag = checkIsAdmin(displayName);
      const userSalons = extractAllowedSalonsFromRow(foundUser, adminFlag);

      if (typeof window !== 'undefined') {
        window.localStorage.setItem('chat_user', displayName);
        window.localStorage.setItem('nkeuya_user', displayName);
        window.localStorage.setItem(
          ALLOWED_SALONS_STORAGE_KEY,
          JSON.stringify(userSalons)
        );
      }

      setCurrentUser(displayName);
      setIsAdmin(adminFlag);
      setAllowedSalons(userSalons);
      setLoginPassword('');
      const firstSalon = userSalons[0] || 'general';
      setSalonId(firstSalon);
      if (typeof window !== 'undefined' && window.location.pathname.startsWith('/salon/')) {
        window.history.replaceState(null, '', `/salon/${firstSalon}`);
      }
    } catch (err: unknown) {
      setAuthError(`Erreur : ${err instanceof Error ? err.message : 'Erreur inconnue'}`);
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setAuthError('');
    setAuthNotice('');

    const cleanNom = regNom.trim();
    const cleanPrenom = regPrenom.trim();
    const cleanPhone = regPhone.trim();
    const cleanPass = regPassword;
    const cleanConfirm = regConfirmPassword;

    if (!cleanNom || !cleanPrenom) {
      setAuthError('Veuillez renseigner votre Nom et votre Prénom.');
      return;
    }

    if (!cleanPhone) {
      setAuthError('Veuillez renseigner votre numéro de téléphone.');
      return;
    }

    if (!cleanPass) {
      setAuthError('Veuillez créer un mot de passe.');
      return;
    }

    if (cleanPass !== cleanConfirm) {
      setAuthError('La confirmation du mot de passe ne correspond pas.');
      return;
    }

    setAuthSubmitting(true);
    try {
      const fullName = `${cleanPrenom} ${cleanNom}`.trim();
      const payload: Record<string, unknown> = {
        full_name: fullName,
        nom_complet: fullName,
        nom: cleanNom,
        prenom: cleanPrenom,
        phone: cleanPhone,
        password: cleanPass,
        status: 'en_attente',
        allowed_salons: DEFAULT_SALON_IDS,
        salons: DEFAULT_SALON_IDS,
      };

      const { error } = await supabase.from('users').insert([payload]);
      if (error) {
        setAuthError(`Envoi de la demande impossible : ${error.message}`);
        return;
      }

      setRegNom('');
      setRegPrenom('');
      setRegPhone('');
      setRegPassword('');
      setRegConfirmPassword('');
      setAuthMode('login');
      setLoginName(fullName);
      setAuthNotice(
        'Demande d’accès envoyée. Une fois validée par l’administrateur, vous aurez accès aux salons autorisés.'
      );
    } catch (err: unknown) {
      setAuthError(`Erreur : ${err instanceof Error ? err.message : 'Erreur inconnue'}`);
    } finally {
      setAuthSubmitting(false);
    }
  };

  const detectColumnsFromSample = useCallback(async () => {
    const { data } = await supabase.from('messages').select('*').limit(1);
    const sample = Array.isArray(data) && data.length > 0 ? (data[0] as GenericRow) : null;
    if (sample) {
      const detectedText = pickField(sample, TEXT_CANDIDATES);
      const detectedSender = pickField(sample, SENDER_CANDIDATES);
      const detectedDate =
        'created_at' in sample ? 'created_at' : pickField(sample, DATE_CANDIDATES);
      if (detectedText) setTextCol(detectedText);
      if (detectedSender) setSenderCol(detectedSender);
      if (detectedDate) setDateCol(detectedDate);
      return {
        textKey: detectedText ?? textCol,
        senderKey: detectedSender ?? senderCol,
        dateKey: detectedDate ?? 'created_at',
      };
    }
    return { textKey: textCol, senderKey: senderCol, dateKey: dateCol ?? 'created_at' };
  }, [textCol, senderCol, dateCol]);

  const loadMessages = useCallback(
    async (targetSalonId: string) => {
      activeSalonRequestRef.current = targetSalonId;
      const { data, error } = await supabase
        .from('messages')
        .select('*')
        .eq('salon', targetSalonId);

      if (activeSalonRequestRef.current !== targetSalonId) return;

      if (error) {
        setErrorMsg(`Lecture impossible : ${error.message}`);
        return;
      }

      if (Array.isArray(data)) {
        const list = data as GenericRow[];
        let activeDateKey = dateCol ?? 'created_at';
        if (list.length > 0) {
          const foundText = pickField(list[0], TEXT_CANDIDATES);
          const foundSender = pickField(list[0], SENDER_CANDIDATES);
          const foundDate =
            'created_at' in list[0] ? 'created_at' : pickField(list[0], DATE_CANDIDATES);
          if (foundText) setTextCol(foundText);
          if (foundSender) setSenderCol(foundSender);
          if (foundDate) {
            activeDateKey = foundDate;
            setDateCol(foundDate);
          }
        }

        const sorted = [...list].sort((a, b) => {
          const rawA = a[activeDateKey] ?? a.created_at;
          const rawB = b[activeDateKey] ?? b.created_at;
          const da = rawA ? new Date(String(rawA)).getTime() : 0;
          const db = rawB ? new Date(String(rawB)).getTime() : 0;
          return da - db;
        });

        messagesBySalonRef.current[targetSalonId] = sorted;
        forceBottomOnSalonChangeRef.current = true;
        shouldStickToBottomRef.current = true;
        setRows(sorted);
      }
    },
    [dateCol]
  );

  useEffect(() => {
    if (!currentUser) return;
    setErrorMsg('');
    forceBottomOnSalonChangeRef.current = true;
    shouldStickToBottomRef.current = true;

    const cachedRows = messagesBySalonRef.current[currentSalon.id];
    if (cachedRows) {
      setRows(cachedRows);
    } else {
      setRows([]);
    }

    void loadMessages(currentSalon.id);
    setUnreadBySalon((prev) => {
      if (!prev[currentSalon.id]) return prev;
      const next = { ...prev };
      delete next[currentSalon.id];
      return next;
    });
  }, [currentUser, currentSalon.id, loadMessages]);

  useEffect(() => {
    if (!currentUser) {
      setOnlineUsers([]);
      return;
    }

    const activeSalon = currentSalon.id;
    const cleanUser = currentUser.trim();

    if (!cleanUser) {
      setOnlineUsers([]);
      return;
    }

    const collectPresenceUsers = (channelObj: ReturnType<typeof supabase.channel>): string[] => {
      const state = channelObj.presenceState() as Record<
        string,
        Array<{ user?: string; online_at?: string }>
      >;
      const names = new Set<string>();
      Object.values(state).forEach((entries) => {
        if (!Array.isArray(entries)) return;
        entries.forEach((entry) => {
          const u = String(entry?.user ?? '').trim();
          if (u) names.add(u);
        });
      });
      names.add(cleanUser);
      return Array.from(names);
    };

    const globalChannel = supabase
      .channel('nkeuya-global-presence', {
        config: { presence: { key: cleanUser.toLowerCase() } },
      })
      .on('presence', { event: 'sync' }, () => {
        setOnlineUsers(collectPresenceUsers(globalChannel));
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          setOnlineUsers(collectPresenceUsers(globalChannel));
          await globalChannel.track({
            user: cleanUser,
            salon: activeSalon,
            online_at: new Date().toISOString(),
          });
        }
      });

    const channel = supabase
      .channel('salon-live-' + activeSalon, {
        config: { presence: { key: cleanUser.toLowerCase() } },
      })
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'messages',
          filter: 'salon=eq.' + activeSalon,
        },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            const newRow = (payload.new ?? {}) as GenericRow;
            const newId = String(newRow.id ?? '');
            setRows((prev) => {
              if (newId && prev.some((r) => String(r.id ?? '') === newId)) {
                return prev;
              }
              const next = [...prev, newRow];
              messagesBySalonRef.current[activeSalon] = next;
              return next;
            });
          } else if (payload.eventType === 'UPDATE') {
            const updatedRow = (payload.new ?? {}) as GenericRow;
            const updatedId = String(updatedRow.id ?? '');
            setRows((prev) => {
              const next = prev.map((r) =>
                String(r.id ?? '') === updatedId ? { ...r, ...updatedRow } : r
              );
              messagesBySalonRef.current[activeSalon] = next;
              return next;
            });
          } else if (payload.eventType === 'DELETE') {
            const oldRow = (payload.old ?? {}) as GenericRow;
            const deletedId = String(oldRow.id ?? '');
            setRows((prev) => {
              const next = prev.filter((r) => String(r.id ?? '') !== deletedId);
              messagesBySalonRef.current[activeSalon] = next;
              return next;
            });
          }
        }
      )
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await channel.track({
            user: cleanUser,
            salon: activeSalon,
            online_at: new Date().toISOString(),
          });
        }
      });

    return () => {
      void supabase.removeChannel(channel);
      void supabase.removeChannel(globalChannel);
    };
  }, [currentUser, currentSalon.id]);

  useEffect(() => {
    if (!currentUser || allowedSalons.length === 0) return;
    const allowedSet = new Set(allowedSalons.map((s) => String(s).trim().toLowerCase()));
    const activeSenderKey = senderCol || 'expediteur';
    const activeTextKey = textCol || 'contenu';
    const meNorm = currentUser.trim().toLowerCase();

    const notifChannel = supabase
      .channel('nkeuya-salon-alerts-' + encodeURIComponent(meNorm))
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
        },
        (payload) => {
          const row = payload.new as GenericRow | undefined;
          if (!row) return;
          const msgSalon = String(row.salon ?? '').trim();
          if (!msgSalon || !allowedSet.has(msgSalon.toLowerCase())) return;

          const rawSender = row[activeSenderKey] ?? row.expediteur ?? row.sender ?? '';
          const senderName = String(rawSender).trim();
          if (senderName && senderName.toLowerCase() === meNorm) return;

          const rawBody = row[activeTextKey] ?? row.contenu ?? row.message ?? '';
          const hasContent = String(rawBody).trim().length > 0;
          if (!hasContent) return;

          const isViewingThisSalon =
            msgSalon.toLowerCase() === currentSalon.id.toLowerCase() &&
            (typeof document === 'undefined' || document.visibilityState === 'visible');

          if (!isViewingThisSalon) {
            setUnreadBySalon((prev) => ({
              ...prev,
              [msgSalon]: (prev[msgSalon] ?? 0) + 1,
            }));
            playNkeuyaAlert();
          }
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(notifChannel);
    };
  }, [currentUser, allowedSalons, currentSalon.id, senderCol, textCol, playNkeuyaAlert]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const totalUnread = Object.values(unreadBySalon).reduce((acc, n) => acc + (n || 0), 0);
    document.title = totalUnread > 0 ? '(' + String(totalUnread) + ') NkeuyaTchat' : 'NkeuyaTchat';
  }, [unreadBySalon]);

  const handleMessagesScroll = () => {
    const el = messagesContainerRef.current;
    if (!el || forceBottomOnSalonChangeRef.current) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldStickToBottomRef.current = distanceFromBottom <= 80;
  };

  useLayoutEffect(() => {
    const el = messagesContainerRef.current;
    if (!el) return;

    if (forceBottomOnSalonChangeRef.current) {
      el.scrollTop = el.scrollHeight;
      forceBottomOnSalonChangeRef.current = false;
      return;
    }

    if (shouldStickToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [rows, currentSalon.id]);

  const handleOpenSalon = (targetId: string) => {
    if (dragMovedRef.current) {
      dragMovedRef.current = false;
      return;
    }
    if (!allowedSalons.includes(targetId)) return;
    if (targetId === salonId) return;
    forceBottomOnSalonChangeRef.current = true;
    shouldStickToBottomRef.current = true;
    setSalonId(targetId);
    if (typeof window !== 'undefined') {
      window.history.pushState(null, '', `/salon/${targetId}`);
    }
  };

  const handleNavMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    const el = navRef.current;
    if (!el) return;
    isDraggingRef.current = true;
    dragMovedRef.current = false;
    startXRef.current = e.pageX - el.offsetLeft;
    startScrollLeftRef.current = el.scrollLeft;
  };

  const handleNavMouseMove = (e: React.MouseEvent<HTMLElement>) => {
    if (!isDraggingRef.current || !navRef.current) return;
    const x = e.pageX - navRef.current.offsetLeft;
    const walk = x - startXRef.current;
    if (Math.abs(walk) > 4) {
      dragMovedRef.current = true;
    }
    navRef.current.scrollLeft = startScrollLeftRef.current - walk;
  };

  const handleNavMouseUpOrLeave = () => {
    isDraggingRef.current = false;
  };

  const handleNavWheel = (e: React.WheelEvent<HTMLElement>) => {
    const el = navRef.current;
    if (!el) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      el.scrollLeft += e.deltaY;
    }
  };

  const sendMessageRef = useRef<((overrideVoice?: File | null) => Promise<void>) | null>(null);

  useEffect(() => {
    if (!isRecordingVoice || typeof window === "undefined") {
      if (voiceTimerRef.current !== null && typeof window !== "undefined") {
        window.cancelAnimationFrame(voiceTimerRef.current);
        voiceTimerRef.current = null;
      }
      return;
    }
    const startedAt = Date.now();
    let lastRenderedSec = 0;
    setVoiceSeconds(0);
    const tick = () => {
      const elapsedSec = Math.floor((Date.now() - startedAt) / 1000);
      if (elapsedSec !== lastRenderedSec) {
        lastRenderedSec = elapsedSec;
        setVoiceSeconds(elapsedSec);
      }
      voiceTimerRef.current = window.requestAnimationFrame(tick);
    };
    voiceTimerRef.current = window.requestAnimationFrame(tick);
    return () => {
      if (voiceTimerRef.current !== null) {
        window.cancelAnimationFrame(voiceTimerRef.current);
        voiceTimerRef.current = null;
      }
    };
  }, [isRecordingVoice]);

  const cleanupVoiceStream = useCallback(() => {
    if (voiceTimerRef.current !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
    if (voiceStreamRef.current) {
      voiceStreamRef.current.getTracks().forEach((track) => track.stop());
      voiceStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
  
    voicePendingReleaseRef.current = false;}, []);

  const startVoiceRecording = async () => {
    if (isRecordingVoice || sending) return;
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function" ||
      typeof MediaRecorder === "undefined"
    ) {
      setErrorMsg("Enregistrement vocal non supporté sur cet appareil ou navigateur.");
      return;
    }

    try {
      setErrorMsg("");
      setRecordedVoiceFile(null);
      voiceSendAfterStopRef.current = false;
      setVoiceSeconds(0);
      setIsRecordingVoice(true);


      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: false,
          autoGainControl: true,
        },
      });

      const audioTracks = stream.getAudioTracks();
      if (!audioTracks || audioTracks.length === 0) {
        stream.getTracks().forEach((t) => t.stop());
        setErrorMsg("Aucun microphone actif détecté.");
        return;
      }
      audioTracks.forEach((t) => {
        t.enabled = true;
      });

      voiceStreamRef.current = stream;
      voiceChunksRef.current = [];

      const preferredTypes = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"];
      let chosenMime = "";
      for (const mime of preferredTypes) {
        if (typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported(mime)) {
          chosenMime = mime;
          break;
        }
      }

      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (ev: BlobEvent) => {
        if (ev.data && ev.data.size > 0) {
          voiceChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const rawMime = recorder.mimeType || chosenMime || "audio/webm";
        const cleanMime = rawMime.split(";")[0] || "audio/webm";
        const ext = cleanMime.includes("mp4") || cleanMime.includes("m4a")
          ? "m4a"
          : cleanMime.includes("ogg")
          ? "ogg"
          : "webm";
        const blob = new Blob(voiceChunksRef.current, { type: cleanMime });
        const shouldSendNow = voiceSendAfterStopRef.current;
        voiceSendAfterStopRef.current = false;
        cleanupVoiceStream();
        setIsRecordingVoice(false);
        setVoiceSeconds(0);

        if (!shouldSendNow) {
          setRecordedVoiceFile(null);
          return;
        }

        if (blob.size < 400) {
          setErrorMsg("Aucun son capté par le micro. Parlez plus près ou vérifiez le micro.");
          return;
        }

        const fileObj = new File([blob], `voice-${Date.now()}.${ext}`, { type: cleanMime });
        if (sendMessageRef.current) {
          void sendMessageRef.current(fileObj);
        } else {
          setRecordedVoiceFile(fileObj);
        }
      };

      mediaRecorderRef.current = recorder;
      setIsRecordingVoice(true);
      recorder.start(250);

      if (voicePendingReleaseRef.current) {
        voicePendingReleaseRef.current = false;
        voiceSendAfterStopRef.current = true;
        recorder.stop();
      }
    } catch {
      cleanupVoiceStream();
      setIsRecordingVoice(false);
      setErrorMsg("Impossible d'accéder au microphone. Vérifiez l'autorisation.");
    }
  };

  const stopVoiceRecording = (shouldSend: boolean) => {
    voiceSendAfterStopRef.current = shouldSend;
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== "inactive") {
      voicePendingReleaseRef.current = false;
      try {
        rec.stop();
      } catch {
        cleanupVoiceStream();
        setIsRecordingVoice(false);
      }
    } else {
      cleanupVoiceStream();
      setIsRecordingVoice(false);
    }
  };


  const sendMessageNow = async (overrideVoice?: File | null) => {
    const clean = text.trim();
    const activeAttachment = overrideVoice ?? recordedVoiceFile ?? selectedFile;
    if ((!clean && !activeAttachment) || sending) return;
    const destSalonId = targetSalonId || currentSalon.id;
    setSending(true);
    setErrorMsg('');

    try {
      const sender =
        currentUser ||
        (typeof window !== 'undefined' &&
          extractUserDisplayName(
            window.localStorage.getItem('chat_user') ||
              window.localStorage.getItem('nkeuya_user')
          )) ||
        'Eric MABOM';

      let finalContent = clean;

      if (activeAttachment) {
        const safeName = activeAttachment.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        const filePath = `${targetSalonId}/${Date.now()}-${safeName}`;

        const { error: uploadErr } = await supabase.storage
          .from('chat_media')
          .upload(filePath, activeAttachment, {
            cacheControl: '31536000',
            contentType: activeAttachment.type || undefined,
            upsert: false,
          });

        if (uploadErr) {
          setErrorMsg(`Erreur envoi fichier : ${uploadErr.message}`);
          return;
        }

        const { data: publicUrlData } = supabase.storage
          .from('chat_media')
          .getPublicUrl(filePath);

        const fileUrl = publicUrlData?.publicUrl || '';
        const fileLine = fileUrl
          ? `🎤 ${activeAttachment.name} : ${fileUrl}`
          : `🎤 ${activeAttachment.name}`;

        finalContent = clean ? `${clean}\n${fileLine}` : fileLine;
      }

      const detected = await detectColumnsFromSample();
      const candidateTextCols = Array.from(
        new Set([detected.textKey, textCol, ...TEXT_CANDIDATES])
      );
      const candidateSenderCols = Array.from(
        new Set([detected.senderKey, senderCol, ...SENDER_CANDIDATES])
      );

      let insertedRow: GenericRow | null = null;
      let lastErrorMsg = '';
      let matchedSenderCol: string | null = null;
      let matchedTextCol: string | null = null;

      for (const sCol of candidateSenderCols) {
        for (const tCol of candidateTextCols) {
          const payload: GenericRow = {
            salon: destSalonId,
            [sCol]: sender,
            [tCol]: finalContent,
          };

          const { data, error } = await supabase
            .from('messages')
            .insert([payload])
            .select('*');

          if (!error) {
            matchedSenderCol = sCol;
            matchedTextCol = tCol;
            if (Array.isArray(data) && data.length > 0) {
              insertedRow = data[0] as GenericRow;
            }
            lastErrorMsg = '';
            break;
          }

          lastErrorMsg = error.message;
          const isMissingCol =
            error.message.includes('schema cache') || error.message.includes('column');
          if (!isMissingCol) {
            break;
          }
        }
        if (
          matchedTextCol ||
          (lastErrorMsg &&
            !lastErrorMsg.includes('schema cache') &&
            !lastErrorMsg.includes('column'))
        ) {
          break;
        }
      }

      if (matchedSenderCol) setSenderCol(matchedSenderCol);
      if (matchedTextCol) setTextCol(matchedTextCol);

      if (lastErrorMsg) {
        setErrorMsg(`Erreur : ${lastErrorMsg}`);
        return;
      }

      setText('');
      setSelectedFile(null);
      setRecordedVoiceFile(null);
      setVoiceSeconds(0);

      if (insertedRow) {
        setRows((prev) => {
          const next = [...prev, insertedRow as GenericRow];
          messagesBySalonRef.current[destSalonId] = next;
          if (destSalonId === currentSalon.id) return next;
          return prev;
          return next;
        });
      } else {
        if (destSalonId === currentSalon.id) { await loadMessages(destSalonId); }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erreur inconnue';
      setErrorMsg(`Erreur : ${msg}`);
    } finally {
      setSending(false);
    }
  };

  const handleSend = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    await sendMessageNow();
  };

  const handleQuit = () => {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem('chat_user');
      window.localStorage.removeItem('nkeuya_user');
      window.localStorage.removeItem(ALLOWED_SALONS_STORAGE_KEY);
      if (window.location.pathname !== '/') {
        window.history.replaceState(null, '', '/');
      }
    }
    setCurrentUser('');
    setIsAdmin(false);
    setAllowedSalons(DEFAULT_SALON_IDS);
    setRows([]);
    setAuthError('');
    setAuthNotice('');
    setLoginPassword('');
    setAuthMode('login');
  };

  if (!sessionLoaded) {
    return (
      <main className="h-[100dvh] w-screen flex justify-center items-center bg-[#dadbd4] overflow-hidden select-none">
        <div className="w-full h-full sm:max-w-md sm:h-[92vh] sm:rounded-3xl sm:shadow-2xl flex justify-center items-center bg-sky-50 border border-sky-200 p-4">
          <div className="bg-sky-100 rounded-2xl px-6 py-4 shadow-sm text-xs font-semibold text-sky-950 border border-sky-300">
            Chargement de NkeuyaTchat...
          </div>
        </div>
      </main>
    );
  }

  if (!currentUser) {
    return (
      <main className="h-[100dvh] w-screen flex justify-center items-center bg-[#dadbd4] overflow-hidden select-none">
        <div className="w-full h-full sm:max-w-md sm:h-[92vh] sm:rounded-3xl sm:shadow-2xl flex flex-col bg-sky-50 overflow-hidden border border-sky-200">
          <header className="bg-[#0284c7] text-white px-4 py-3.5 text-center shrink-0">
            
            <h1 className="font-bold text-base" style={{ color: '#66b4ff' }}>NkeuyaTchat</h1>
            <p className="text-[11px] text-sky-100 mt-0.5">
              Espace familial privé
            </p>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y p-4 flex flex-col justify-center select-text [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
            <div className="w-full my-auto bg-sky-100 rounded-2xl p-5 border border-sky-300 shadow-sm min-h-[390px] flex flex-col justify-between space-y-4 text-xs">
              <div className="space-y-4">
                <div className="bg-sky-200/70 border border-sky-300 p-1.5 rounded-xl grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthError('');
                      setAuthNotice('');
                      setAuthMode('login');
                    }}
                    className={`py-2.5 rounded-xl text-xs font-bold cursor-pointer transition ${
                      authMode === 'login'
                        ? 'bg-[#0284c7] text-white shadow-sm'
                        : 'bg-sky-50 text-sky-950 border border-sky-300'
                    }`}
                  >
                    Connexion
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthError('');
                      setAuthNotice('');
                      setAuthMode('register');
                    }}
                    className={`py-2.5 rounded-xl text-xs font-bold cursor-pointer transition ${
                      authMode === 'register'
                        ? 'bg-[#0284c7] text-white shadow-sm'
                        : 'bg-sky-50 text-sky-950 border border-sky-300'
                    }`}
                  >
                    S&apos;inscrire
                  </button>
                </div>

                {authNotice && (
                  <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium px-3.5 py-2.5 rounded-xl">
                    {authNotice}
                  </div>
                )}

                {authError && (
                  <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-medium px-3.5 py-2.5 rounded-xl">
                    {authError}
                  </div>
                )}

                {authMode === 'login' ? (
                  <form
                    onSubmit={(e) => void handleLoginSubmit(e)}
                    className="space-y-4 text-xs"
                  >
                    <div>
                      <label className="block font-semibold text-sky-950 mb-1.5">
                        Nom / Prénom
                      </label>
                      <input
                        type="text"
                        value={loginName}
                        onChange={(e) => setLoginName(e.target.value)}
                        placeholder="Ex. : Eric MABOM"
                        className="w-full bg-sky-50 border border-sky-300 rounded-xl px-3.5 py-2.5 text-xs text-gray-900 focus:outline-none focus:border-[#0284c7]"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-sky-950 mb-1.5">
                        Mot de passe
                      </label>
                      <input
                        type="password"
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        placeholder="Votre mot de passe"
                        className="w-full bg-sky-50 border border-sky-300 rounded-xl px-3.5 py-2.5 text-xs text-gray-900 focus:outline-none focus:border-[#0284c7]"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={authSubmitting}
                      className="w-full py-3 rounded-xl bg-[#0284c7] hover:bg-sky-700 text-white text-xs font-bold cursor-pointer transition"
                    >
                      {authSubmitting ? 'Connexion...' : 'Se connecter'}
                    </button>
                  </form>
                ) : (
                  <form
                    onSubmit={(e) => void handleRegisterSubmit(e)}
                    className="space-y-3.5 text-xs"
                  >
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block font-semibold text-sky-950 mb-1">
                          Nom
                        </label>
                        <input
                          type="text"
                          value={regNom}
                          onChange={(e) => setRegNom(e.target.value)}
                          placeholder="Nom"
                          className="w-full bg-sky-50 border border-sky-300 rounded-xl px-3 py-2.5 text-xs text-gray-900 focus:outline-none focus:border-[#0284c7]"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-sky-950 mb-1">
                          Prénom
                        </label>
                        <input
                          type="text"
                          value={regPrenom}
                          onChange={(e) => setRegPrenom(e.target.value)}
                          placeholder="Prénom"
                          className="w-full bg-sky-50 border border-sky-300 rounded-xl px-3 py-2.5 text-xs text-gray-900 focus:outline-none focus:border-[#0284c7]"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block font-semibold text-sky-950 mb-1">
                        Numéro de téléphone
                      </label>
                      <input
                        type="tel"
                        value={regPhone}
                        onChange={(e) => setRegPhone(e.target.value)}
                        placeholder="Numéro de téléphone"
                        className="w-full bg-sky-50 border border-sky-300 rounded-xl px-3.5 py-2.5 text-xs text-gray-900 focus:outline-none focus:border-[#0284c7]"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-sky-950 mb-1">
                        Création d&apos;un mot de passe
                      </label>
                      <input
                        type="password"
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        placeholder="Créer un mot de passe"
                        className="w-full bg-sky-50 border border-sky-300 rounded-xl px-3.5 py-2.5 text-xs text-gray-900 focus:outline-none focus:border-[#0284c7]"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-sky-950 mb-1">
                        Confirmation
                      </label>
                      <input
                        type="password"
                        value={regConfirmPassword}
                        onChange={(e) => setRegConfirmPassword(e.target.value)}
                        placeholder="Confirmer le mot de passe"
                        className="w-full bg-sky-50 border border-sky-300 rounded-xl px-3.5 py-2.5 text-xs text-gray-900 focus:outline-none focus:border-[#0284c7]"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={authSubmitting}
                      className="w-full py-3 rounded-xl bg-[#0284c7] hover:bg-sky-700 text-white text-xs font-bold cursor-pointer transition"
                    >
                      {authSubmitting ? 'Envoi...' : "Demande d'accès"}
                    </button>
                  </form>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="h-[100dvh] w-screen flex justify-center items-center bg-[#dadbd4] overflow-hidden select-none">
      <div className="w-full h-full sm:max-w-md sm:h-[92vh] sm:rounded-3xl sm:shadow-2xl flex flex-col bg-[#efeae2] overflow-hidden border border-gray-300">
        <header className="bg-[#0284c7] text-white px-4 py-3.5 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => handleOpenSalon(visibleSalons[0]?.id || 'general')}
              className="p-2 rounded-full bg-sky-700/60 hover:bg-sky-800 cursor-pointer shrink-0"
              title="Accueil"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <span className="text-xl shrink-0">{currentSalon.icon}</span>
            <div className="min-w-0">
              <h1 className="font-bold text-lg truncate">{currentSalon.name}</h1>
              <p className="text-xs text-sky-100 truncate">
                {currentUser}
              </p>
              <p className="text-xs text-emerald-100 truncate">
                {onlineUsers.length > 0
                  ? 'En ligne (' + String(onlineUsers.length) + ') : ' + onlineUsers.join(', ')
                  : 'En ligne : ' + currentUser}
              </p>
              {currentUser && onlineUsers.some((u) => u.trim().toLowerCase() !== currentUser.trim().toLowerCase()) && (
                <div className="mt-1 flex items-center gap-1 overflow-x-auto pb-0.5">
                  {onlineUsers
                    .filter((u) => u.trim().toLowerCase() !== currentUser.trim().toLowerCase())
                    .map((peerName) => {
                      const isInCall = remotePeers.some((p) => p.trim().toLowerCase() === peerName.trim().toLowerCase());
                      return (
                        <button
                          key={peerName}
                          type="button"
                          onClick={() => void startCallToUser(peerName)}
                          title={'Appeler ' + peerName}
                          className={"px-2 py-0.5 rounded-full text-[11px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer transition "+ (isInCall ? 'bg-emerald-500 text-white' : 'bg-white/20 hover:bg-white/30 text-white')}
                        >
                          <Phone className="w-3 h-3" />
                          <span className="truncate max-w-[90px]">{peerName}</span>
                        </button>
                      );
                    })}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isAdmin && (
              <button
                type="button"
                onClick={() => router.push('/admin')}
                className="px-2.5 py-1.5 rounded-full bg-amber-400 hover:bg-amber-300 text-gray-900 font-bold cursor-pointer flex items-center gap-1 text-xs shadow-sm"
                title="Administration"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Admin</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleQuit}
              className="p-2 rounded-full bg-sky-700/60 hover:bg-sky-800 cursor-pointer flex items-center gap-1 text-xs"
              title="Quitter"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>
        {callError && (
          <div className="bg-amber-50 border-b border-amber-300 px-3 py-1.5 flex items-center justify-between text-xs text-amber-900 shrink-0">
            <span>{callError}</span>
          </div>
        )}
        {callPhase === 'incoming' && incomingCall && (() => {
          const matchedSalon =
            SALONS.find(
              (s) =>
                s.id.toLowerCase() === String(incomingCall.salonId || '').trim().toLowerCase() ||
                s.name.toLowerCase() === String(incomingCall.salonId || '').trim().toLowerCase()
            ) ?? currentSalon;
          return (
            <div className="mx-2.5 mt-2 rounded-2xl bg-emerald-950 border border-emerald-500/50 text-white px-3.5 py-3 shadow-lg flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0 flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-full bg-emerald-500/25 border border-emerald-400/50 flex items-center justify-center shrink-0 animate-pulse">
                  <PhoneIncoming className="w-4 h-4 text-emerald-300" />
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] uppercase tracking-wider font-semibold text-emerald-300 truncate">
                    {incomingCall.isGroupInvite ? 'Appel de groupe entrant' : 'Appel audio entrant'}
                  </p>
                  <p className="text-sm font-bold text-white truncate">
                    {incomingCall.fromUser}
                  </p>
                  <p className="text-[11px] text-emerald-100/90 truncate">
                    Salon : {matchedSalon.icon} {matchedSalon.name}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void acceptIncomingCall()}
                  className="px-3 py-2 rounded-full bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-bold flex items-center gap-1.5 shadow cursor-pointer transition active:scale-95"
                >
                  <PhoneIncoming className="w-3.5 h-3.5" />
                  <span>Répondre</span>
                </button>
                <button
                  type="button"
                  onClick={rejectIncomingCall}
                  className="px-3 py-2 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 shadow cursor-pointer transition active:scale-95"
                >
                  <PhoneOff className="w-3.5 h-3.5" />
                  <span>Refuser</span>
                </button>
              </div>
            </div>
          );
        })()}
        {(callPhase === 'outgoing' || callPhase === 'connected') && (
          <div className="bg-slate-900 text-white px-3 py-2 flex flex-col gap-1.5 text-xs shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                <span className="font-semibold truncate">
                  {callPhase === 'outgoing'
                    ? 'Appel en cours...'
                    : 'En appel (' + String(Math.floor(callDurationSec / 60)).padStart(2, '0') + ':' + String(callDurationSec % 60).padStart(2, '0') + ')' + (remotePeers.length > 0 ? ' — ' + remotePeers.join(', ') : '')}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowAddCallMember((prev) => !prev)}
                  className="px-2 py-1 rounded-full bg-sky-600 hover:bg-sky-500 text-white font-semibold flex items-center gap-1 cursor-pointer"
                  title="Ajouter un membre en ligne à l'appel"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>+ Ajouter</span>
                </button>
                <button
                  type="button"
                  onClick={toggleMute}
                  className={"px-2 py-1 rounded-full font-semibold flex items-center gap-1 cursor-pointer " + (isMuted ? "bg-amber-500 text-slate-950" : "bg-white/15 hover:bg-white/25 text-white")}
                >
                  {isMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                  <span>{isMuted ? 'Muet' : 'Micro'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setShowAddCallMember(false); hangupCall(); }}
                  className="px-2.5 py-1 rounded-full bg-rose-600 hover:bg-rose-500 text-white font-bold flex items-center gap-1 cursor-pointer"
                >
                  <PhoneOff className="w-3.5 h-3.5" />
                  <span>Raccrocher</span>
                </button>
              </div>
            </div>
            {showAddCallMember && (
              <div className="flex items-center gap-1.5 overflow-x-auto pt-1 border-t border-white/15">
                <span className="text-[11px] text-sky-200 shrink-0">Ajouter en ligne :</span>
                {onlineUsers
                  .filter((u) => {
                    const norm = u.trim().toLowerCase();
                    const isMe = norm === currentUser.trim().toLowerCase();
                    const alreadyInCall = remotePeers.some((p) => p.trim().toLowerCase() === norm);
                    return !isMe && !alreadyInCall;
                  })
                  .map((candidate) => (
                    <button
                      key={candidate}
                      type="button"
                      onClick={() => { setShowAddCallMember(false); void startCallToUser(candidate); }}
                      className="px-2 py-0.5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold shrink-0 cursor-pointer"
                    >
                      + {candidate}
                    </button>
                  ))}
              </div>
            )}
          </div>
        )}

        <nav
          ref={navRef}
          onMouseDown={handleNavMouseDown}
          onMouseMove={handleNavMouseMove}
          onMouseUp={handleNavMouseUpOrLeave}
          onMouseLeave={handleNavMouseUpOrLeave}
          onWheel={handleNavWheel}
          className="bg-[#f0f2f5] border-b border-gray-300 py-2.5 px-3 shrink-0 overflow-x-auto flex gap-2.5 cursor-grab active:cursor-grabbing [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
        >
          {visibleSalons.map((salon) => {
            const active = salon.id === currentSalon.id;
            const unreadCount = unreadBySalon[salon.id] ?? 0;
            return (
              <button
                key={salon.id}
                type="button"
                onClick={() => handleOpenSalon(salon.id)}
                className={`relative flex flex-col items-center shrink-0 cursor-pointer w-16 rounded-xl py-1 ${
                  active ? 'bg-sky-100 border border-[#0284c7]' : ''
                }`}
              >
                <div className="relative w-11 h-11 rounded-full bg-white border border-gray-200 flex items-center justify-center text-lg">
                  <span>{salon.icon}</span>
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center shadow">
                      {unreadCount}
                    </span>
                  )}
                </div>
                <span className="text-xs text-gray-800 font-semibold text-center mt-1 truncate w-full">
                  {salon.name}
                </span>
              </button>
            );
          })}
        </nav>

        <div className="relative min-h-0 flex-1 flex flex-col overflow-hidden">
          <div
            ref={messagesContainerRef}
            onScroll={handleMessagesScroll}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y p-4 space-y-2.5 select-text [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
          >
            {errorMsg && (
              <div className="bg-red-50 text-red-700 text-xs p-2.5 rounded-xl border border-red-200 font-medium">
                {errorMsg}
              </div>
            )}
            {rows.map((row, idx) => {
              const rowKey = typeof row.id === 'string' && row.id ? row.id : String(idx);
              const authorVal = row[senderCol];
              const bodyVal = row[textCol];
              const rawDate = row.created_at ?? (dateCol ? row[dateCol] : null);
              const timeLabel = formatMessageTime(rawDate);
              const authorLabel =
                typeof authorVal === 'string' && authorVal.trim() ? authorVal : 'Membre';
              const bodyLabel = typeof bodyVal === 'string' ? bodyVal : '';
              const { audioUrls, videoUrls, docAttachments, remainingText } =
                parseMediaFromBody(bodyLabel);

              const normalizeName = (v: string) => v.trim().toLowerCase();
              const isOwnMessage =
                Boolean(currentUser) &&
                normalizeName(authorLabel) === normalizeName(currentUser);

              const authorPalette = [
                'text-[#0284c7]',
                'text-purple-700',
                'text-amber-700',
                'text-emerald-700',
                'text-rose-700',
                'text-indigo-700',
              ];
              let paletteIdx = 0;
              const normAuthor = normalizeName(authorLabel);
              for (let c = 0; c < normAuthor.length; c += 1) {
                paletteIdx = (paletteIdx + normAuthor.charCodeAt(c)) % authorPalette.length;
              }
              const otherAuthorColor = authorPalette[paletteIdx];

              return (
                <div
                  key={rowKey}
                  className={
                    isOwnMessage
                      ? 'ml-auto max-w-[86%] bg-[#dcf8c6] rounded-2xl rounded-tr-sm px-3.5 py-2.5 border border-emerald-300/90 shadow-xs text-[15px] leading-snug'
                      : 'mr-auto max-w-[86%] bg-white rounded-2xl rounded-tl-sm px-3.5 py-2.5 border border-gray-200/90 shadow-xs text-[15px] leading-snug'
                  }
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <p
                      className={
                        isOwnMessage
                          ? 'font-bold text-xs text-emerald-900'
                          : 'font-bold text-xs ' + otherAuthorColor
                      }
                    >
                      {isOwnMessage ? 'Moi (' + authorLabel + ')' : authorLabel}
                    </p>
                    {timeLabel && (
                      <span className="text-[11px] text-gray-600 shrink-0">
                        {timeLabel}
                      </span>
                    )}
                  </div>
                  {remainingText && (
                    <p className="text-gray-900 mt-1 whitespace-pre-wrap break-words text-[15px] leading-snug">
                      {remainingText}
                    </p>
                  )}
                  {docAttachments.map((doc, docIdx) => (
                    <div className="mt-1.5 max-w-full">
                    <div
                      key={`${rowKey}-doc-${docIdx}`}
                      className="mt-1.5 flex items-center justify-between gap-2 bg-[#f0f2f5] rounded-xl px-3 py-2 border border-gray-200/90 max-w-full"
                    >
                      <button
                        type="button"
                        onClick={() => setActiveDoc(doc)}
                        className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
                      >
                        <span className="shrink-0">📎</span>
                        <span className="text-[11px] font-semibold text-gray-800 truncate underline decoration-[#0284c7]">
                          {doc.name}
                        </span>
                      </button>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setActiveDoc(doc)}
                          className="px-2 py-1 rounded-lg bg-sky-100 hover:bg-sky-200 text-[#0284c7] text-[10px] font-bold cursor-pointer transition"
                        >
                          Ouvrir
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDownloadInApp(doc)}
                          disabled={downloadingDocUrl === doc.url}
                          className="px-2.5 py-1 rounded-lg bg-[#0284c7] hover:bg-sky-700 text-white text-[10px] font-bold cursor-pointer transition"
                        >
                          {downloadingDocUrl === doc.url ? '...' : 'Télécharger'}
                        </button>
                        {visibleSalons.filter((s) => s.id !== currentSalon.id).length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const k = rowKey + "-doc-" + docIdx;
                              setOpenTransferKey((prev) => (prev === k ? null : k));
                              setTransferDestByKey((prev) => ({ ...prev, [k]: prev[k] || visibleSalons.filter((s) => s.id !== currentSalon.id)[0]?.id || "" }));
                            }}
                            className="px-2 py-1 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 text-[10px] font-bold cursor-pointer transition"
                          >
                            Transférer
                          </button>
                        )}
                      </div>
                    </div>
                    {openTransferKey === rowKey + "-doc-" + docIdx && visibleSalons.filter((s) => s.id !== currentSalon.id).length > 0 && (
                      <div className="mt-1 flex items-center gap-1.5">
                        <select
                          aria-label="Choisir le salon de transfert"
                          value={transferDestByKey[rowKey + "-doc-" + docIdx] || ""}
                          onChange={(e) => { const v = e.target.value; setTransferDestByKey((prev) => ({ ...prev, [rowKey + "-doc-" + docIdx]: v })); }}
                          className="max-w-[155px] rounded-md border border-gray-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-gray-700 outline-none"
                        >
                          {visibleSalons.filter((s) => s.id !== currentSalon.id).map((s) => (<option key={s.id} value={s.id}>{s.name}</option>))}
                        </select>
                        <button
                          type="button"
                          disabled={transferringMediaKey === rowKey + "-doc-" + docIdx || !(transferDestByKey[rowKey + "-doc-" + docIdx] || visibleSalons.filter((s) => s.id !== currentSalon.id)[0]?.id)}
                          onClick={() => {
                            const k = rowKey + "-doc-" + docIdx;
                            const chosen = transferDestByKey[k] || visibleSalons.filter((s) => s.id !== currentSalon.id)[0]?.id || "";
                            if (chosen) { void handleTransferExistingMedia(chosen, doc.url, doc.name ? "Fichier transfere : " + doc.name : "Fichier transfere", k); setOpenTransferKey(null); }
                          }}
                          className="px-2 py-0.5 rounded-md bg-[#0284c7] hover:bg-sky-700 text-white text-[10px] font-bold cursor-pointer transition"
                        >
                          {transferringMediaKey === rowKey + "-doc-" + docIdx ? "..." : "Envoyer"}
                        </button>
                      </div>
                    )}
                    </div>
                  ))}

                  {audioUrls.map((audioUrl, audioIdx) => (
                    <WhatsAppAudioBubblePlayer
                      key={`${rowKey}-audio-${audioIdx}`}
                      src={audioUrl}
                    />
                  ))}
                  {videoUrls.map((videoUrl, videoIdx) => (
                    <WhatsAppVideoBubblePlayer
                      key={`${rowKey}-video-${videoIdx}`}
                      src={videoUrl}
                    />
                  ))}
                </div>
              );
            })}
          </div>

          {activeDoc && (
            <div className="absolute inset-0 z-20 bg-black/60 flex flex-col">
              <div className="bg-[#0284c7] text-white px-3.5 py-2.5 flex items-center justify-between gap-2 shrink-0">
                <span className="text-xs font-bold truncate">{activeDoc.name}</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleDownloadInApp(activeDoc)}
                    disabled={downloadingDocUrl === activeDoc.url}
                    className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold cursor-pointer transition"
                  >
                    {downloadingDocUrl === activeDoc.url ? '...' : 'Télécharger'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveDoc(null)}
                    className="p-1.5 rounded-full bg-sky-800/70 hover:bg-sky-900 text-white cursor-pointer"
                    title="Fermer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="flex-1 bg-white overflow-hidden">
                <iframe
                  src={activeDoc.url}
                  title={activeDoc.name}
                  className="w-full h-full border-0"
                />
              </div>
            </div>
          )}
        </div>

        {recordedVoiceFile && !isRecordingVoice && (
          <div className="bg-[#f8fafc] border-t border-gray-300 px-3 py-2 flex items-center justify-between gap-2 text-xs text-gray-800 shrink-0">
            <span className="truncate font-medium flex items-center gap-1.5">
              <Mic className="w-3.5 h-3.5 text-[#0284c7] shrink-0" />
              <span>Message vocal prêt ({recordedVoiceFile.name})</span>
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void sendMessageNow(recordedVoiceFile)}
                disabled={sending}
                className="px-2.5 py-1 rounded-lg bg-[#0284c7] hover:bg-sky-700 text-white text-[11px] font-bold cursor-pointer"
              >
                Envoyer
              </button>
              <button
                type="button"
                onClick={() => {
                  setRecordedVoiceFile(null);
                  setVoiceSeconds(0);
                }}
                className="p-1 rounded-full hover:bg-gray-200 text-gray-600 cursor-pointer"
                title="Supprimer le vocal"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
        {isRecordingVoice && (
          <div className="bg-rose-50 border-t border-rose-200 px-3 py-2 flex items-center justify-between gap-2 text-xs text-rose-800 shrink-0">
            <span className="font-semibold flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-600 animate-pulse" />
              <span>Enregistrement vocal... {String(Math.floor(voiceSeconds / 60)).padStart(2, '0')}:{String(voiceSeconds % 60).padStart(2, '0')}</span>
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => stopVoiceRecording(false)}
                className="px-2 py-1 rounded-lg bg-white border border-rose-300 text-rose-700 text-[11px] font-bold cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => stopVoiceRecording(true)}
                className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer flex items-center gap-1"
              >
                <Square className="w-3 h-3" />
                <span>Envoyer</span>
              </button>
            </div>
          </div>
        )}
        {selectedFile && (
          <div className="bg-[#f8fafc] border-t border-gray-300 px-3 py-2 flex items-center justify-between gap-2 text-xs text-gray-800 shrink-0">
            <span className="truncate font-medium">📎 {selectedFile.name}</span>
            <button
              type="button"
              onClick={() => {
      setSelectedFile(null);
      setRecordedVoiceFile(null);
      setVoiceSeconds(0);
              }}
              className="p-1 rounded-full hover:bg-gray-200 text-gray-600 cursor-pointer shrink-0"
              title="Retirer le fichier"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {selectedFile && (
          <div className="bg-[#e6f3fa] border-t border-sky-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="min-w-0 flex-1 text-xs font-medium text-gray-800 truncate">{selectedFile.name}</div>
            <div className="flex items-center gap-2 shrink-0">
              {visibleSalons.length > 1 && (
                <select aria-label="Salon cible pour le fichier" value={targetSalonId || currentSalon.id} onChange={(e) => setTargetSalonId(e.target.value)} className="max-w-[140px] rounded-full border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 outline-none focus:border-[#0284c7]">
                  {visibleSalons.map((s) => (<option key={s.id} value={s.id}>{s.name}</option>))}
                </select>
              )}
              <button type="button" onClick={() => void sendMessageNow()} disabled={sending} className="rounded-full bg-[#0284c7] hover:bg-sky-700 text-white px-3 py-1 text-xs font-semibold cursor-pointer">Envoyer</button>
            </div>
          </div>
        )}

        <form
          onSubmit={handleSend}
          className="bg-[#f0f2f5] border-t border-gray-300 px-2.5 py-2.5 sm:rounded-b-3xl flex items-center gap-2 shrink-0"
        >
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setSelectedFile(f);
            }}
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={sending}
            className="w-10 h-10 bg-white hover:bg-gray-100 text-gray-700 border border-gray-300 rounded-full flex items-center justify-center cursor-pointer shrink-0"
            title="Joindre un fichier"
          >
            <Paperclip className="w-4 h-4" />
          </button>
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void sendMessageNow();
              }
            }}
            placeholder={`Écrire dans ${currentSalon.name}...`}
            className="min-w-0 flex-1 bg-white border border-gray-300 rounded-2xl px-4 py-3 text-[15px] text-gray-900 focus:outline-none focus:border-[#0284c7]"
          />
          {text.trim().length > 0 || selectedFile || recordedVoiceFile ? (
            <button
              type="button"
              onClick={() => void sendMessageNow()}
              disabled={sending}
              className="w-10 h-10 bg-[#0284c7] hover:bg-sky-700 text-white rounded-full flex items-center justify-center cursor-pointer shrink-0 touch-none select-none"
              title="Envoyer"
            >
              <Send className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onPointerDown={(e) => { e.preventDefault(); voicePendingReleaseRef.current = false; void startVoiceRecording(); }} onPointerUp={(e) => { e.preventDefault(); if (isRecordingVoice) { stopVoiceRecording(true); } else { voicePendingReleaseRef.current = true; } }} onPointerCancel={() => { if (isRecordingVoice) { stopVoiceRecording(true); } else { voicePendingReleaseRef.current = true; } }} onPointerLeave={() => { if (isRecordingVoice) { stopVoiceRecording(true); } }}
              disabled={sending}
              className="w-10 h-10 bg-[#0284c7] hover:bg-sky-700 text-white rounded-full flex items-center justify-center cursor-pointer shrink-0 touch-none select-none"
              title="Enregistrer un message vocal"
            >
              <Mic className="w-4 h-4" />
            </button>
          )}
        </form>
      </div>
    </main>
  );
}























