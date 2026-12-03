'use client';

import React, { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { ArrowLeft, Send, LogOut, ShieldCheck, Paperclip, X } from 'lucide-react';

const SALONS = [
  { id: 'general', name: 'Général', icon: '💬' },
  { id: 'photos-familiales', name: 'Photos familiales', icon: '📸' },
  { id: 'femmes', name: 'Femmes', icon: '👩🏾' },
  { id: 'hommes', name: 'Hommes', icon: '👨🏾' },
  { id: 'filles', name: 'Filles', icon: '👧🏾' },
  { id: 'garcons', name: 'Garçons', icon: '👦🏾' },
  { id: 'petits-fils-et-filles', name: 'Petits-fils et filles', icon: '👶🏾' },
];

type GenericRow = Record<string, unknown>;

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

const AUDIO_EXT_REGEX = /\.(mp3|m4a|ogg|oga|wav|aac|opus)(?:$|[?#])/i;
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

function checkIsAdmin(rawUser: string | null | undefined): boolean {
  if (!rawUser) return false;
  let candidate = rawUser.trim();
  if (candidate.startsWith('{')) {
    try {
      const parsed = JSON.parse(candidate) as Record<string, unknown>;
      const nameVal = parsed.nom_complet ?? parsed.full_name ?? parsed.name ?? parsed.user ?? '';
      candidate = String(nameVal).trim();
    } catch {
      // garder candidate tel quel
    }
  }
  return candidate.toLowerCase().replace(/\s+/g, ' ') === 'eric mabom';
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
  remainingText: string;
} {
  const urlMatches = body.match(/https?:\/\/[^\s"'<>]+/g) ?? [];
  const audioUrls: string[] = [];
  const videoUrls: string[] = [];

  for (const rawUrl of urlMatches) {
    const cleanedUrl = rawUrl.replace(/[)\]>.,;]+$/, '');
    const decodedUrl = safeDecodeUrl(cleanedUrl);
    if (AUDIO_EXT_REGEX.test(cleanedUrl) || AUDIO_EXT_REGEX.test(decodedUrl)) {
      audioUrls.push(cleanedUrl);
    } else if (VIDEO_EXT_REGEX.test(cleanedUrl) || VIDEO_EXT_REGEX.test(decodedUrl)) {
      videoUrls.push(cleanedUrl);
    }
  }

  const mediaUrls = [...audioUrls, ...videoUrls];
  if (mediaUrls.length === 0) {
    return { audioUrls: [], videoUrls: [], remainingText: body };
  }

  const lines = body
    .split('\n')
    .map((line) => {
      let nextLine = line;
      for (const u of mediaUrls) {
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
    remainingText: lines.join('\n'),
  };
}

function WhatsAppAudioBubblePlayer({ src }: { src: string }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const title = extractAudioTitle(src);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onLoadedMetadata = () => {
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

    const onAnotherMediaPlay = (ev: Event) => {
      const custom = ev as CustomEvent<{ activeSrc: string }>;
      if (custom.detail?.activeSrc !== src && !audio.paused) {
        audio.pause();
        setIsPlaying(false);
      }
    };

    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('pause', onPause);
    window.addEventListener(MEDIA_ACTIVE_EVENT, onAnotherMediaPlay as EventListener);

    return () => {
      audio.pause();
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('pause', onPause);
      window.removeEventListener(MEDIA_ACTIVE_EVENT, onAnotherMediaPlay as EventListener);
    };
  }, [src]);

  const handleTogglePlay = async () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (!audio.paused) {
      audio.pause();
      setIsPlaying(false);
      return;
    }

    window.dispatchEvent(
      new CustomEvent(MEDIA_ACTIVE_EVENT, { detail: { activeSrc: src } })
    );

    try {
      await audio.play();
      setIsPlaying(true);
    } catch {
      setIsPlaying(false);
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
      <audio ref={audioRef} src={src} preload="metadata" className="hidden" />

      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => void handleTogglePlay()}
          aria-label={isPlaying ? 'Pause' : 'Lecture'}
          className="w-8 h-8 rounded-full bg-[#0284c7] hover:bg-sky-700 text-white flex items-center justify-center shrink-0 cursor-pointer transition active:scale-95"
        >
          {isPlaying ? (
            <span className="text-[10px] font-bold tracking-tighter">❚❚</span>
          ) : (
            <span className="text-[11px] font-bold ml-0.5">▶</span>
          )}
        </button>

        <div className="flex-1 min-w-0">
          <p className="text-[11px] font-semibold text-gray-800 truncate mb-1">
            {title}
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
            <span>{duration > 0 ? formatAudioClock(duration) : '0:00'}</span>
          </div>
        </div>
      </div>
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
          preload="metadata"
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
  const [rows, setRows] = useState<GenericRow[]>([]);
  const [textCol, setTextCol] = useState<string>('contenu');
  const [senderCol, setSenderCol] = useState<string>('expediteur');
  const [dateCol, setDateCol] = useState<string | null>('created_at');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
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

  useEffect(() => {
    const syncUser = () => {
      if (typeof window === 'undefined') return;
      const saved =
        window.localStorage.getItem('chat_user') ||
        window.localStorage.getItem('nkeuya_user') ||
        '';
      setCurrentUser(saved);
      setIsAdmin(checkIsAdmin(saved));
    };

    syncUser();
    window.addEventListener('storage', syncUser);
    return () => {
      window.removeEventListener('storage', syncUser);
    };
  }, []);

  const visibleSalons = SALONS;

  const currentSalon =
    visibleSalons.find((s) => s.id === salonId) ??
    visibleSalons[0] ??
    SALONS[0];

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
  }, [currentSalon.id, loadMessages]);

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

  const sendMessageNow = async () => {
    const clean = text.trim();
    if ((!clean && !selectedFile) || sending) return;

    const targetSalonId = currentSalon.id;
    setSending(true);
    setErrorMsg('');

    try {
      const sender =
        currentUser ||
        (typeof window !== 'undefined' && window.localStorage.getItem('chat_user')) ||
        'Eric MABOM';

      let finalContent = clean;

      if (selectedFile) {
        const safeName = selectedFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        const filePath = `${targetSalonId}/${Date.now()}-${safeName}`;

        const { error: uploadErr } = await supabase.storage
          .from('chat_media')
          .upload(filePath, selectedFile, {
            cacheControl: '3600',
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
          ? `📎 ${selectedFile.name} : ${fileUrl}`
          : `📎 ${selectedFile.name}`;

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
            salon: targetSalonId,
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
      if (fileInputRef.current) fileInputRef.current.value = '';
      shouldStickToBottomRef.current = true;

      if (insertedRow) {
        setRows((prev) => {
          const next = [...prev, insertedRow as GenericRow];
          messagesBySalonRef.current[targetSalonId] = next;
          return next;
        });
      } else {
        await loadMessages(targetSalonId);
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
    }
    router.replace('/');
  };

  return (
    <main className="h-[100dvh] w-screen flex justify-center items-center bg-[#dadbd4] overflow-hidden select-none">
      <div className="w-full h-full sm:max-w-md sm:h-[92vh] sm:rounded-3xl sm:shadow-2xl flex flex-col bg-[#efeae2] overflow-hidden border border-gray-300">
        <header className="bg-[#0284c7] text-white px-4 py-3.5 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => router.replace('/')}
              className="p-2 rounded-full bg-sky-700/60 hover:bg-sky-800 cursor-pointer shrink-0"
              title="Accueil"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <span className="text-xl shrink-0">{currentSalon.icon}</span>
            <div className="min-w-0">
              <h1 className="font-bold text-base truncate">{currentSalon.name}</h1>
              <p className="text-[11px] text-sky-100 truncate">
                {currentUser || 'Membre'}
              </p>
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
            return (
              <button
                key={salon.id}
                type="button"
                onClick={() => handleOpenSalon(salon.id)}
                className={`flex flex-col items-center shrink-0 cursor-pointer w-16 rounded-xl py-1 ${
                  active ? 'bg-sky-100 border border-[#0284c7]' : ''
                }`}
              >
                <div className="w-11 h-11 rounded-full bg-white border border-gray-200 flex items-center justify-center text-lg">
                  {salon.icon}
                </div>
                <span className="text-[10px] text-gray-800 font-medium text-center mt-1 truncate w-full">
                  {salon.name}
                </span>
              </button>
            );
          })}
        </nav>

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
            const { audioUrls, videoUrls, remainingText } = parseMediaFromBody(bodyLabel);

            return (
              <div
                key={rowKey}
                className="bg-white rounded-xl px-3.5 py-2.5 border border-gray-200/80 text-xs"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <p className="font-bold text-[#0284c7]">{authorLabel}</p>
                  {timeLabel && (
                    <span className="text-[10px] text-gray-500 shrink-0">
                      {timeLabel}
                    </span>
                  )}
                </div>
                {remainingText && (
                  <p className="text-gray-800 mt-0.5 whitespace-pre-wrap break-words">
                    {remainingText}
                  </p>
                )}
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

        {selectedFile && (
          <div className="bg-[#f8fafc] border-t border-gray-300 px-3 py-2 flex items-center justify-between gap-2 text-xs text-gray-800 shrink-0">
            <span className="truncate font-medium">📎 {selectedFile.name}</span>
            <button
              type="button"
              onClick={() => {
                setSelectedFile(null);
                if (fileInputRef.current) fileInputRef.current.value = '';
              }}
              className="p-1 rounded-full hover:bg-gray-200 text-gray-600 cursor-pointer shrink-0"
              title="Retirer le fichier"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <form
          onSubmit={handleSend}
          className="bg-[#f0f2f5] border-t border-gray-300 p-3 flex items-center gap-2 shrink-0"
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
            className="bg-white hover:bg-gray-100 text-gray-700 border border-gray-300 p-2.5 rounded-full cursor-pointer shrink-0"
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
            className="flex-1 bg-white border border-gray-300 rounded-full px-4 py-2.5 text-sm focus:outline-none focus:border-[#0284c7]"
          />
          <button
            type="button"
            onClick={() => void sendMessageNow()}
            disabled={sending}
            className="bg-[#0284c7] hover:bg-sky-700 text-white p-2.5 rounded-full cursor-pointer shrink-0"
            title="Envoyer"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </main>
  );
}