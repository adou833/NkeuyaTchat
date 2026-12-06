'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { Paperclip } from 'lucide-react';
import { supabase } from '@/lib/supabase';

interface Message {
  id: string;
  content: string;
  username: string;
  sender?: string;
  salon_id: string;
  file_url?: string;
  file_type?: 'image' | 'audio' | 'video' | 'document';
  created_at: string;
}

interface UserRecord {
  id: string;
  full_name: string;
  status: string;
  salons?: string[];
  allowed_salons?: string[];
  password?: string;
}

interface ChatRoomProps {
  salonId: string;
}

const DEFAULT_SALONS = [
  { id: 'general', label: 'Général' },
  { id: 'photos-familiales', label: 'Photos familiales' },
  { id: 'femmes', label: 'Femmes' },
  { id: 'hommes', label: 'Hommes' },
  { id: 'filles', label: 'Filles' },
  { id: 'garcons', label: 'Garçons' },
  { id: 'petits-fils-et-filles', label: 'Petits fils et filles' },
];

const SALON_COLORS: Record<string, { bg: string; text: string; lightBg: string; border: string }> = {
  general: { bg: '#005c4b', text: '#005c4b', lightBg: '#e6f4f1', border: '#005c4b' },
  'photos-familiales': { bg: '#d97706', text: '#b45309', lightBg: '#fef3c7', border: '#f59e0b' },
  femmes: { bg: '#db2777', text: '#be185d', lightBg: '#fce7f3', border: '#f472b6' },
  hommes: { bg: '#2563eb', text: '#1d4ed8', lightBg: '#dbeafe', border: '#60a5fa' },
  filles: { bg: '#7c3aed', text: '#6d28d9', lightBg: '#ede9fe', border: '#a78bfa' },
  garcons: { bg: '#0284c7', text: '#0369a1', lightBg: '#e0f2fe', border: '#38bdf8' },
  'petits-fils-et-filles': { bg: '#ea580c', text: '#c2410c', lightBg: '#ffedd5', border: '#fb923c' },
};

const ADMIN_NAME = 'Eric MABOM';
const AUDIO_EXT_REGEX = /\.(mp3|m4a|ogg|oga|wav|aac|opus)(?:$|[?#])/i;
const VIDEO_EXT_REGEX = /\.(mp4|mov|webm|m4v|3gp|mkv|avi)(?:$|[?#])/i;
const MEDIA_PLAY_EVENT = 'nkeuya-media-playing';

function normalizeSalonId(rawId: string): string {
  try {
    return decodeURIComponent(rawId) || 'general';
  } catch {
    return rawId || 'general';
  }
}

function extractMediaUrl(text: string, pattern: RegExp): string | null {
  if (!text) return null;
  const matches = text.match(/https?:\/\/[^\s"'<>]+/g) ?? [];
  for (const rawUrl of matches) {
    const cleanedUrl = rawUrl.replace(/[)\]>.,;]+$/, '');
    if (pattern.test(cleanedUrl) || pattern.test(decodeURIComponentSafe(cleanedUrl))) {
      return cleanedUrl;
    }
  }
  return null;
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function getAudioSource(msg: Message): string | null {
  if (msg.file_url && (msg.file_type === 'audio' || AUDIO_EXT_REGEX.test(msg.file_url))) {
    return msg.file_url;
  }
  const fromContent = extractMediaUrl(msg.content, AUDIO_EXT_REGEX);
  if (fromContent) return fromContent;
  return msg.file_type === 'audio' ? msg.file_url || null : null;
}

function isAudioMessage(msg: Message): boolean {
  if (msg.file_type === 'audio') return true;
  if (msg.file_url && AUDIO_EXT_REGEX.test(msg.file_url)) return true;
  if (extractMediaUrl(msg.content, AUDIO_EXT_REGEX)) return true;
  return false;
}

function getVideoSource(msg: Message): string | null {
  if (isAudioMessage(msg)) return null;
  if (msg.file_url && (msg.file_type === 'video' || VIDEO_EXT_REGEX.test(msg.file_url))) {
    return msg.file_url;
  }
  const fromContent = extractMediaUrl(msg.content, VIDEO_EXT_REGEX);
  if (fromContent) return fromContent;
  return msg.file_type === 'video' ? msg.file_url || null : null;
}

function isVideoMessage(msg: Message): boolean {
  if (isAudioMessage(msg)) return false;
  if (msg.file_type === 'video') return true;
  if (msg.file_url && VIDEO_EXT_REGEX.test(msg.file_url)) return true;
  if (extractMediaUrl(msg.content, VIDEO_EXT_REGEX)) return true;
  return false;
}

function formatAudioDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function extractReadableAudioName(url: string, fallbackText?: string): string {
  try {
    const pathname = new URL(url).pathname;
    const rawName = decodeURIComponentSafe(pathname.split('/').pop() || '');
    const cleaned = rawName
      .replace(/^\d+[_-][a-zA-Z0-9]*[_-]?/, '')
      .replace(/\.[^.]+$/, '')
      .replace(/_+/g, ' ')
      .replace(/\s*-\s*/g, ' - ')
      .trim();
    if (cleaned) return cleaned;
  } catch {
    // repli sur fallbackText
  }
  if (fallbackText) {
    return (
      fallbackText
        .replace(/^📎\s*/, '')
        .replace(/^Fichier partagé\s*:\s*/i, '')
        .replace(/:\s*https?:\/\/\S+$/i, '')
        .trim() || 'Fichier audio'
    );
  }
  return 'Fichier audio';
}

function WhatsAppAudioPlayer({ src, label }: { src: string; label?: string }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const title = extractReadableAudioName(src, label);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const handleLoadedMetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
    };

    const handleTimeUpdate = () => {
      setCurrentTime(audio.currentTime || 0);
    };

    const handleEnded = () => {
      setIsPlaying(false);
      setCurrentTime(0);
    };

    const handlePause = () => {
      setIsPlaying(false);
    };

    const handleExternalPlay = (ev: Event) => {
      const customEv = ev as CustomEvent<{ activeSrc: string }>;
      if (customEv.detail?.activeSrc !== src && !audio.paused) {
        audio.pause();
        setIsPlaying(false);
      }
    };

    audio.addEventListener('loadedmetadata', handleLoadedMetadata);
    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('ended', handleEnded);
    audio.addEventListener('pause', handlePause);
    window.addEventListener(MEDIA_PLAY_EVENT, handleExternalPlay as EventListener);

    return () => {
      audio.pause();
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata);
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.removeEventListener('ended', handleEnded);
      audio.removeEventListener('pause', handlePause);
      window.removeEventListener(MEDIA_PLAY_EVENT, handleExternalPlay as EventListener);
    };
  }, [src]);

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (!audio.paused) {
      audio.pause();
      setIsPlaying(false);
      return;
    }

    window.dispatchEvent(
      new CustomEvent(MEDIA_PLAY_EVENT, { detail: { activeSrc: src } })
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
    const nextSec = Number(e.target.value);
    setCurrentTime(nextSec);
    if (audio) {
      audio.currentTime = nextSec;
    }
  };

  const maxDuration = duration > 0 ? duration : 1;
  const progress = Math.min(100, Math.max(0, (currentTime / maxDuration) * 100));

  return (
    <div className="mt-1.5 rounded-xl border border-gray-200 bg-[#f0f2f5] px-2.5 py-2">
      <audio ref={audioRef} src={src} preload="metadata" className="hidden" />
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => void togglePlay()}
          aria-label={isPlaying ? 'Pause' : 'Lecture'}
          className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#1e3a8a] text-white transition hover:bg-blue-800 active:scale-95"
        >
          {isPlaying ? (
            <span className="text-[10px] font-bold tracking-tighter">❚❚</span>
          ) : (
            <span className="ml-0.5 text-[11px] font-bold">▶</span>
          )}
        </button>

        <div className="min-w-0 flex-1">
          <p className="mb-1 truncate text-[11px] font-semibold text-gray-800">
            {title}
          </p>
          <div className="relative flex h-3.5 items-center">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-300">
              <div
                className="h-full rounded-full bg-[#1e3a8a] transition-[width] duration-100"
                style={{ width: `${progress}%` }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={maxDuration}
              step={0.1}
              value={Math.min(currentTime, maxDuration)}
              onChange={handleSeek}
              aria-label="Position de lecture"
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
          </div>
          <div className="mt-0.5 flex items-center justify-between text-[10px] tabular-nums text-gray-500">
            <span>{formatAudioDuration(currentTime)}</span>
            <span>{duration > 0 ? formatAudioDuration(duration) : '0:00'}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function ChatVideoPlayer({ src }: { src: string }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const handlePlay = () => {
      window.dispatchEvent(
        new CustomEvent(MEDIA_PLAY_EVENT, { detail: { activeSrc: src } })
      );
    };

    const handleExternalPlay = (ev: Event) => {
      const customEv = ev as CustomEvent<{ activeSrc: string }>;
      if (customEv.detail?.activeSrc !== src && !video.paused) {
        video.pause();
      }
    };

    video.addEventListener('play', handlePlay);
    window.addEventListener(MEDIA_PLAY_EVENT, handleExternalPlay as EventListener);

    return () => {
      video.pause();
      video.removeEventListener('play', handlePlay);
      window.removeEventListener(MEDIA_PLAY_EVENT, handleExternalPlay as EventListener);
    };
  }, [src]);

  return (
    <div className="mt-1.5 overflow-hidden rounded-xl border border-gray-200 bg-black">
      <video
        ref={videoRef}
        src={src}
        controls
        playsInline
        preload="metadata"
        className="max-h-56 w-full bg-black object-contain"
      />
    </div>
  );
}

export default function ChatRoom({ salonId }: ChatRoomProps) {
  const router = useRouter();
  const currentSalonKey = normalizeSalonId(salonId);



  const [messages, setMessages] = useState<Message[]>([]);
  const [newMessage, setNewMessage] = useState('');
  const [fullName, setFullName] = useState('');
  const [allowedSalons, setAllowedSalons] = useState<string[]>(
    DEFAULT_SALONS.map((s) => s.id)
  );

  useEffect(() => {
    setTargetSalon((prev: string) => {
      if (prev && allowedSalons.includes(prev)) return prev;
      return currentSalonKey;
    });
  }, [currentSalonKey, allowedSalons]);
  const [allSalons, setAllSalons] = useState<string[]>(
    DEFAULT_SALONS.map((s) => s.id)
  );

  useEffect(() => {
    setTargetSalon((prev: string) => {
      if (prev && allowedSalons.includes(prev)) return prev;
      return currentSalonKey;
    });
  }, [currentSalonKey, allowedSalons]);
  const [onlineUsers, setOnlineUsers] = useState<string[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [targetSalon, setTargetSalon] = useState<string>('');
  const [transferringMsgId, setTransferringMsgId] = useState<string | null>(null);
  const [isLoadingProfile, setIsLoadingProfile] = useState(true);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  const [activeCall, setActiveCall] = useState<'audio' | 'video' | null>(null);

  const [showAdminPanel, setShowAdminPanel] = useState(false);
  const [adminTab, setAdminTab] = useState<
    'users' | 'passwords' | 'salons' | 'en_ligne' | 'moderation' | 'annonces'
  >('users');
  const [adminUsers, setAdminUsers] = useState<UserRecord[]>([]);
  const [adminMessages, setAdminMessages] = useState<Message[]>([]);
  const [newSalonName, setNewSalonName] = useState('');
  const [announcementText, setAnnouncementText] = useState('');

  const [editingPasswordUserId, setEditingPasswordUserId] = useState<string | null>(null);
  const [newPasswordInput, setNewPasswordInput] = useState('');

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isAdmin = fullName.toLowerCase() === ADMIN_NAME.toLowerCase();

  const getSalonLabel = (sId: string) => {
    const found = DEFAULT_SALONS.find((s) => s.id === sId);
    if (found) return found.label;
    return sId
      .split('-')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  };

  const getUserSalons = (u: UserRecord): string[] => {
    if (Array.isArray(u.salons) && u.salons.length > 0) return u.salons;
    if (Array.isArray(u.allowed_salons) && u.allowed_salons.length > 0) {
      return u.allowed_salons;
    }
    return DEFAULT_SALONS.map((s) => s.id);
  };

  const handleSelectSalon = (targetSalonId: string) => {
    if (targetSalonId === currentSalonKey && !showAdminPanel) return;
    setShowAdminPanel(false);
    router.replace(`/salon/${encodeURIComponent(targetSalonId)}`);
  };

  useEffect(() => {
    const user =
      typeof window !== 'undefined' ? window.localStorage.getItem('chat_user') : null;

    if (!user) {
      router.push('/');
      return;
    }

    let cancelled = false;

    const initProfile = async () => {
      try {
        const { data: usersData } = await supabase.from('users').select('*');
        if (cancelled) return;

        setFullName(user);

        if (usersData) {
          setAdminUsers(usersData);

          const dynamicSalons = new Set(DEFAULT_SALONS.map((s) => s.id));
          usersData.forEach((u: UserRecord) => {
            getUserSalons(u).forEach((s: string) => dynamicSalons.add(s));
          });
          const salonList = Array.from(dynamicSalons);
          setAllSalons(salonList);

          if (user.toLowerCase() === ADMIN_NAME.toLowerCase()) {
            setAllowedSalons(salonList);
          } else {
            const uRecord = usersData.find(
              (u: UserRecord) => u.full_name?.toLowerCase() === user.toLowerCase()
            );
            if (uRecord) {
              const isApproved =
                uRecord.status === 'valide' || uRecord.status === 'approved';
              if (!isApproved) {
                router.push('/');
                return;
              }
              const recordSalons = getUserSalons(uRecord);
              setAllowedSalons(recordSalons.length > 0 ? recordSalons : salonList);
            } else {
              setAllowedSalons(salonList);
            }
          }
        }
      } finally {
        if (!cancelled) {
          setIsLoadingProfile(false);
        }
      }
    };

    initProfile();

    const presenceChannel = supabase.channel('nkeuya_presence', {
      config: { presence: { key: user } },
    });

    presenceChannel
      .on('presence', { event: 'sync' }, () => {
        const state = presenceChannel.presenceState();
        setOnlineUsers(Object.keys(state));
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await presenceChannel.track({ online_at: new Date().toISOString() });
        }
      });

    return () => {
      cancelled = true;
      supabase.removeChannel(presenceChannel);
    };
  }, [router]);

  useEffect(() => {
    if (!currentSalonKey || isLoadingProfile) return;

    let cancelled = false;

    const fetchMessages = async () => {
      const { data, error } = await supabase
        .from('messages')
        .select('*')
        .eq('salon_id', currentSalonKey)
        .order('created_at', { ascending: true });

      if (cancelled) return;

      if (!error && data) {
        setMessages(data);
        requestAnimationFrame(() => {
          messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
        });
      } else {
        setMessages([]);
      }
    };

    fetchMessages();

    const roomChannel = supabase
      .channel(`room-${currentSalonKey}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'messages' },
        (payload) => {
          if (
            payload.eventType === 'INSERT' &&
            (payload.new as Message).salon_id === currentSalonKey
          ) {
            setMessages((prev) => {
              const exists = prev.some((m) => m.id === (payload.new as Message).id);
              if (exists) return prev;
              return [...prev, payload.new as Message];
            });
            requestAnimationFrame(() => {
              messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
            });
          } else if (payload.eventType === 'DELETE') {
            setMessages((prev) => prev.filter((m) => m.id !== payload.old.id));
          }
        }
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(roomChannel);
    };
  }, [currentSalonKey, isLoadingProfile]);

  const fetchAdminData = useCallback(async () => {
    const { data: usersData } = await supabase
      .from('users')
      .select('*')
      .order('created_at', { ascending: false });
    if (usersData) setAdminUsers(usersData);

    const { data: msgData } = await supabase
      .from('messages')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(40);
    if (msgData) setAdminMessages(msgData);
  }, []);

  useEffect(() => {
    if (showAdminPanel && isAdmin) {
      void fetchAdminData();
    }
  }, [showAdminPanel, isAdmin, fetchAdminData]);

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    await fetchAdminData();
    setIsRefreshing(false);
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMessage.trim() || !fullName) return;

    const contentToSend = newMessage.trim();
    setNewMessage('');
    setStatusFeedback(null);

    const destinationSalon = targetSalon || currentSalonKey;
    const { data, error } = await supabase
      .from('messages')
      .insert({
        content: contentToSend,
        username: fullName,
        sender: fullName,
        salon_id: currentSalonKey,
      })
      .select();

    if (error) {
      setStatusFeedback("Erreur d'envoi du message : " + error.message);
      return;
    }

    if (data && data.length > 0) {
      setMessages((prev) => {
        const exists = prev.some((m) => m.id === data[0].id);
        if (exists) return prev;
        return [...prev, data[0] as Message];
      });
      requestAnimationFrame(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
      });
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !fullName) return;

    setUploading(true);
    setStatusFeedback('Envoi du fichier en cours...');

    const rawExt = file.name.includes('.') ? file.name.split('.').pop() || '' : '';
    const safeExt = rawExt.toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
    const fileName = `${Date.now()}_${Math.random().toString(36).substring(2)}.${safeExt}`;
    const filePath = `${currentSalonKey}/${fileName}`;

    let fileType: 'audio' | 'video' | 'document' = 'document';
    if (file.type.startsWith('audio/') || AUDIO_EXT_REGEX.test(file.name)) {
      fileType = 'audio';
    } else if (file.type.startsWith('video/') || VIDEO_EXT_REGEX.test(file.name)) {
      fileType = 'video';
    }

    const { error: uploadError } = await supabase.storage
      .from('chat_media')
      .upload(filePath, file, {
        cacheControl: '31536000',
        contentType: file.type || undefined,
        upsert: false,
      });

    if (uploadError) {
      setStatusFeedback("Erreur lors de l'envoi du fichier : " + uploadError.message);
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    const { data: publicUrlData } = supabase.storage
      .from('chat_media')
      .getPublicUrl(filePath);
    const fileUrl = publicUrlData.publicUrl;

    const destinationSalon = targetSalon || currentSalonKey;
    const { data, error } = await supabase
      .from('messages')
      .insert({
        content: `Fichier partagé : ${file.name}`,
        username: fullName,
        sender: fullName,
        salon_id: destinationSalon,
        file_url: fileUrl,
        file_type: fileType,
      })
      .select();

    if (error) {
      setStatusFeedback("Erreur d'enregistrement du fichier : " + error.message);
    } else {
      setStatusFeedback(null);
      if (data && data.length > 0) {
        setMessages((prev) => {
          const exists = prev.some((m) => m.id === data[0].id);
          if (exists) return prev;
          return [...prev, data[0] as Message];
        });
        requestAnimationFrame(() => {
          messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
        });
      }
    }

    setUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleTransferFile = async (msg: Message, destSalon: string) => {
    if (!msg.file_url || !destSalon || !fullName || destSalon === msg.salon_id) return;
    setTransferringMsgId(msg.id);
    setStatusFeedback(`Transfert vers ${getSalonLabel(destSalon)}...`);

    const resolvedFileType: 'image' | 'audio' | 'video' | 'document' =
      msg.file_type ||
      (isAudioMessage(msg) ? 'audio' : isVideoMessage(msg) ? 'video' : 'document');

    const destinationSalon = targetSalon || currentSalonKey;
    const { data, error } = await supabase
      .from('messages')
      .insert({
        content: msg.content || 'Fichier transféré',
        username: fullName,
        sender: fullName,
        salon_id: destSalon,
        file_url: msg.file_url,
        file_type: resolvedFileType,
      })
      .select();

    setTransferringMsgId(null);

    if (error) {
      setStatusFeedback("Erreur lors du transfert : " + error.message);
      return;
    }

    setStatusFeedback(`Fichier envoyé vers ${getSalonLabel(destSalon)}.`);
    if (destSalon === currentSalonKey && data && data.length > 0) {
      setMessages((prev) => {
        const exists = prev.some((m) => m.id === data[0].id);
        if (exists) return prev;
        return [...prev, data[0] as Message];
      });
    }
  };
  const handleLogout = () => {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem('chat_user');
    }
    router.push('/');
  };

  const updateUserStatus = async (userId: string, status: 'valide' | 'refuse') => {
    const updatePayload: { status: string; salons?: string[] } = { status };
    if (status === 'valide') {
      updatePayload.salons = DEFAULT_SALONS.map((s) => s.id);
    }

    await supabase.from('users').update(updatePayload).eq('id', userId);
    setAdminUsers((prev) =>
      prev.map((u) => (u.id === userId ? { ...u, ...updatePayload } : u))
    );
  };

  const deleteUserAccount = async (user: UserRecord) => {
    if (
      typeof window !== 'undefined' &&
      !window.confirm(`Supprimer le compte de "${user.full_name}" ?`)
    ) {
      return;
    }
    await supabase.from('users').delete().eq('id', user.id);
    setAdminUsers((prev) => prev.filter((u) => u.id !== user.id));
  };

  const forceResetUser = async (user: UserRecord) => {
    await supabase.from('users').update({ status: 'en_attente' }).eq('id', user.id);
    setAdminUsers((prev) =>
      prev.map((u) => (u.id === user.id ? { ...u, status: 'en_attente' } : u))
    );
  };

  const handleSavePassword = async (userId: string, userName: string) => {
    if (!newPasswordInput.trim()) return;
    const cleanPassword = newPasswordInput.trim();
    await supabase.from('users').update({ password: cleanPassword }).eq('id', userId);
    setAdminUsers((prev) =>
      prev.map((u) => (u.id === userId ? { ...u, password: cleanPassword } : u))
    );
    setEditingPasswordUserId(null);
    setNewPasswordInput('');
    setStatusFeedback(`Mot de passe mis à jour pour ${userName}.`);
  };

  const toggleSalonUser = async (user: UserRecord, salon: string) => {
    const currentSalons = getUserSalons(user);
    const updatedSalons = currentSalons.includes(salon)
      ? currentSalons.filter((s) => s !== salon)
      : [...currentSalons, salon];

    const { error } = await supabase
      .from('users')
      .update({ salons: updatedSalons })
      .eq('id', user.id);
    if (!error) {
      setAdminUsers((prev) =>
        prev.map((u) => (u.id === user.id ? { ...u, salons: updatedSalons } : u))
      );
    }
  };

  const handleAddSalon = async (e: React.FormEvent) => {
    e.preventDefault();
    const formattedId = newSalonName
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '-');
    if (!formattedId || allSalons.includes(formattedId)) return;

    const updatedSalons = Array.from(new Set([...allSalons, formattedId]));
    setAllSalons(updatedSalons);
    setNewSalonName('');
  };

  const deleteMessage = async (msgId: string) => {
    const { data, error } = await supabase
      .from('messages')
      .delete()
      .eq('id', msgId)
      .select('id');

    if (error) {
      setStatusFeedback(`Erreur suppression message : ${error.message}`);
      return;
    }

    if (!data || data.length === 0) {
      setStatusFeedback("Message introuvable ou suppression refusée.");
      return;
    }

    setAdminMessages((prev) => prev.filter((m) => m.id !== msgId));
    setMessages((prev) => prev.filter((m) => m.id !== msgId));
  };

  const purgeSalon = async (targetSalon: string) => {
    if (
      typeof window !== 'undefined' &&
      !window.confirm(`Purger les messages de ${getSalonLabel(targetSalon)} ?`)
    ) {
      return;
    }
    await supabase.from('messages').delete().eq('salon_id', targetSalon);
    if (targetSalon === currentSalonKey) setMessages([]);
    void fetchAdminData();
  };

  const handleSendAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!announcementText.trim()) return;

    await supabase.from('messages').insert({
      content: `ANNONCE ADMIN : ${announcementText.trim()}`,
      username: 'Eric MABOM (ADMIN)',
      sender: 'Eric MABOM (ADMIN)',
      salon_id: currentSalonKey,
    });
    setAnnouncementText('');
    setShowAdminPanel(false);
  };

  const activeTheme = SALON_COLORS[currentSalonKey] ?? {
    bg: '#1e3a8a',
    text: '#1e3a8a',
    lightBg: '#eff6ff',
    border: '#3b82f6',
  };

  if (isLoadingProfile) {
    return (
      <div className="flex h-dvh w-screen items-center justify-center bg-[#111b21] text-sm font-bold text-[#2563eb]">
        Chargement du salon NkeuyaTchat...
      </div>
    );
  }

  return (
    <div className="flex h-dvh w-screen items-center justify-center overflow-hidden bg-[#111b21] p-0 md:p-4">
      <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#efeae2] shadow-2xl md:h-[90vh] md:w-[440px] md:rounded-[40px] md:border-[8px] md:border-[#1e293b]">
        <div className="z-10 flex shrink-0 items-center justify-between bg-[#1e3a8a] px-4 py-3 text-white shadow-md">
          <div className="flex items-center space-x-3">
            <div className="relative">
              <div className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-blue-400 bg-blue-600 font-bold text-white shadow-md">
                {fullName ? fullName.charAt(0).toUpperCase() : 'N'}
              </div>
              <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-current bg-green-400" />
            </div>
            <div>
              <h2 className="text-sm font-bold tracking-wide text-white">{fullName}</h2>
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-blue-200">
                <span className="inline-block h-2 w-2 rounded-full bg-green-400" />
                <span>{getSalonLabel(currentSalonKey)}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveCall('audio')}
              className="cursor-pointer rounded-full bg-blue-900/50 p-2 text-xs text-white shadow transition hover:bg-blue-800"
              title="Appel audio"
            >
              Audio
            </button>
            <button
              type="button"
              onClick={() => setActiveCall('video')}
              className="cursor-pointer rounded-full bg-blue-900/50 p-2 text-xs text-white shadow transition hover:bg-blue-800"
              title="Appel vidéo"
            >
              Vidéo
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={() => setShowAdminPanel(!showAdminPanel)}
                className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-bold shadow transition ${
                  showAdminPanel
                    ? 'bg-amber-600 text-white'
                    : 'bg-amber-500 text-gray-900 hover:bg-amber-600'
                }`}
              >
                {showAdminPanel ? 'Chat' : 'Admin'}
              </button>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="cursor-pointer rounded-lg bg-black/30 px-2.5 py-1.5 text-xs text-white transition hover:bg-black/50"
            >
              Quitter
            </button>
          </div>
        </div>

        <div className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-gray-300/70 bg-[#f0f2f5] px-3 py-2">
          {allowedSalons.map((sId) => {
            const isActive = sId === currentSalonKey && !showAdminPanel;
            const colors = SALON_COLORS[sId];
            return (
              <button
                key={sId}
                type="button"
                onClick={() => handleSelectSalon(sId)}
                style={
                  isActive
                    ? {
                        backgroundColor: colors?.bg ?? '#1e3a8a',
                        borderColor: colors?.border ?? '#1e3a8a',
                      }
                    : undefined
                }
                className={`shrink-0 cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold transition ${
                  isActive
                    ? 'text-white shadow-sm'
                    : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-100'
                }`}
              >
                {getSalonLabel(sId)}
              </button>
            );
          })}
        </div>

        {statusFeedback && (
          <div className="shrink-0 border-b border-amber-300 bg-amber-50 px-3 py-1.5 text-center text-xs font-medium text-amber-900">
            {statusFeedback}
          </div>
        )}

        {activeCall && (
          <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-black/80 p-4 text-white">
            <div className="flex w-full max-w-md flex-col items-center space-y-4 rounded-2xl border border-blue-600 bg-[#1e293b] p-6 shadow-2xl">
              <div className="flex h-20 w-20 animate-pulse items-center justify-center rounded-full bg-blue-600 text-xl font-bold shadow-lg">
                {activeCall === 'video' ? 'VIDÉO' : 'AUDIO'}
              </div>
              <h3 className="text-lg font-bold">
                {activeCall === 'video'
                  ? 'Appel Vidéo en cours...'
                  : 'Appel Audio en cours...'}
              </h3>
              <p className="text-center text-xs text-blue-300">
                Salon {getSalonLabel(currentSalonKey)} - Famille Nkeuya
              </p>
              <button
                type="button"
                onClick={() => setActiveCall(null)}
                className="cursor-pointer rounded-full bg-red-600 px-6 py-2.5 text-xs font-bold text-white shadow transition hover:bg-red-700"
              >
                Raccrocher
              </button>
            </div>
          </div>
        )}

        {isAdmin && showAdminPanel ? (
          <div className="flex flex-1 flex-col overflow-y-auto bg-[#111b21] text-white">
            <div className="flex shrink-0 items-center justify-between gap-2 overflow-x-auto border-b border-blue-900 bg-[#1e293b] p-2">
              <div className="flex flex-1 gap-1 overflow-x-auto">
                {[
                  { id: 'users', label: 'Membres' },
                  { id: 'passwords', label: 'Mots de passe' },
                  { id: 'salons', label: 'Salons' },
                  { id: 'en_ligne', label: `En ligne (${onlineUsers.length})` },
                  { id: 'moderation', label: 'Modération' },
                  { id: 'annonces', label: 'Annonce' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setAdminTab(tab.id as typeof adminTab)}
                    className={`shrink-0 cursor-pointer rounded-lg px-2.5 py-2 text-xs font-semibold transition ${
                      adminTab === tab.id
                        ? 'bg-blue-600 text-white shadow'
                        : 'bg-[#111b21] text-gray-400 hover:bg-gray-800'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={handleManualRefresh}
                disabled={isRefreshing}
                className="flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-blue-700 p-2 text-xs font-bold text-white shadow transition hover:bg-blue-800 disabled:opacity-50"
                title="Rafraîchir"
              >
                <span>{isRefreshing ? '...' : 'Actualiser'}</span>
              </button>
            </div>

            <div className="flex-1 space-y-4 p-4">
              {adminTab === 'users' && (
                <div className="space-y-3">
                  <h3 className="text-xs font-semibold uppercase text-blue-400">
                    Gestion des Membres et Droits
                  </h3>
                  {adminUsers.map((u) => (
                    <div
                      key={u.id}
                      className="space-y-3 rounded-xl border border-blue-900 bg-[#1e293b] p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="text-sm font-bold text-gray-100">
                            {u.full_name}
                          </span>
                          <span className="ml-2 text-[10px] text-blue-300">
                            ({u.status})
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => deleteUserAccount(u)}
                          className="cursor-pointer rounded-lg border border-red-800 bg-red-950 px-2 py-1 text-[10px] font-bold text-red-300"
                        >
                          Suppr.
                        </button>
                      </div>

                      <div className="space-y-1.5 rounded-lg border border-blue-900 bg-[#111b21] p-2.5">
                        <span className="text-[10px] font-bold uppercase text-blue-400">
                          Salons autorisés :
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {allSalons.map((sId) => {
                            const hasAccess = getUserSalons(u).includes(sId);
                            return (
                              <button
                                key={sId}
                                type="button"
                                onClick={() => toggleSalonUser(u, sId)}
                                className={`flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-medium transition ${
                                  hasAccess
                                    ? 'border-blue-400 bg-blue-600 text-white'
                                    : 'border-gray-700 bg-[#1e293b] text-gray-400'
                                }`}
                              >
                                <span>{hasAccess ? '✓' : '+'}</span>
                                <span>{getSalonLabel(sId)}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="flex items-center justify-between border-t border-blue-900 pt-2">
                        <button
                          type="button"
                          onClick={() => forceResetUser(u)}
                          className="cursor-pointer text-[10px] text-amber-300"
                        >
                          En attente
                        </button>
                        <div className="flex gap-1.5">
                          {u.status !== 'valide' && u.status !== 'approved' && (
                            <button
                              type="button"
                              onClick={() => updateUserStatus(u.id, 'valide')}
                              className="cursor-pointer rounded bg-emerald-600 px-2.5 py-1 text-[10px] font-semibold text-white"
                            >
                              Valider
                            </button>
                          )}
                          {u.status !== 'refuse' && (
                            <button
                              type="button"
                              onClick={() => updateUserStatus(u.id, 'refuse')}
                              className="cursor-pointer rounded bg-red-600 px-2.5 py-1 text-[10px] font-semibold text-white"
                            >
                              Bloquer
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {adminTab === 'passwords' && (
                <div className="space-y-3">
                  <h3 className="text-xs font-semibold uppercase text-blue-400">
                    Mots de passe
                  </h3>
                  {adminUsers.map((u) => (
                    <div
                      key={u.id}
                      className="space-y-3 rounded-xl border border-blue-900 bg-[#1e293b] p-3.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-bold text-gray-100">
                          {u.full_name}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPasswordUserId(
                              editingPasswordUserId === u.id ? null : u.id
                            );
                            setNewPasswordInput('');
                          }}
                          className="cursor-pointer rounded-lg bg-blue-600 px-3 py-1.5 text-xs text-white"
                        >
                          {editingPasswordUserId === u.id ? 'Annuler' : 'Modifier'}
                        </button>
                      </div>
                      {editingPasswordUserId === u.id && (
                        <div className="flex gap-2 border-t border-blue-900 pt-2">
                          <input
                            type="text"
                            value={newPasswordInput}
                            onChange={(e) => setNewPasswordInput(e.target.value)}
                            placeholder="Nouveau mot de passe"
                            className="flex-1 rounded-lg border border-blue-800 bg-[#111b21] px-3 py-1.5 text-xs text-white"
                          />
                          <button
                            type="button"
                            onClick={() => handleSavePassword(u.id, u.full_name)}
                            className="cursor-pointer rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white"
                          >
                            OK
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {adminTab === 'salons' && (
                <div className="space-y-4">
                  <form
                    onSubmit={handleAddSalon}
                    className="space-y-3 rounded-xl border border-blue-900 bg-[#1e293b] p-4"
                  >
                    <h4 className="text-xs font-bold uppercase text-blue-400">
                      Créer un salon
                    </h4>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newSalonName}
                        onChange={(e) => setNewSalonName(e.target.value)}
                        placeholder="Nom du salon..."
                        required
                        className="flex-1 rounded-lg border border-blue-800 bg-[#111b21] px-3 py-2 text-xs text-white"
                      />
                      <button
                        type="submit"
                        className="cursor-pointer rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white"
                      >
                        Ajouter
                      </button>
                    </div>
                  </form>
                  <div className="space-y-2">
                    <h4 className="text-xs font-semibold uppercase text-blue-400">
                      Salons Actifs
                    </h4>
                    {allSalons.map((sId) => (
                      <div
                        key={sId}
                        className="flex items-center justify-between rounded-lg border border-blue-900 bg-[#1e293b] p-3"
                      >
                        <span className="text-xs font-bold text-gray-200">
                          {getSalonLabel(sId)}
                        </span>
                        {sId !== 'general' && sId !== 'photos-familiales' && (
                          <button
                            type="button"
                            onClick={() => purgeSalon(sId)}
                            className="cursor-pointer rounded bg-red-950 px-2 py-1 text-[10px] text-red-400"
                          >
                            Purger
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {adminTab === 'en_ligne' && (
                <div className="space-y-3">
                  <h3 className="text-xs font-semibold uppercase text-blue-400">
                    Membres connectés ({onlineUsers.length})
                  </h3>
                  {onlineUsers.length === 0 ? (
                    <p className="text-xs text-gray-400">Aucun membre connecté.</p>
                  ) : (
                    onlineUsers.map((uName) => (
                      <div
                        key={uName}
                        className="flex items-center justify-between rounded-lg border border-blue-900 bg-[#1e293b] p-3"
                      >
                        <span className="text-xs font-bold text-gray-100">{uName}</span>
                        <span className="text-[10px] font-semibold text-emerald-400">
                          En ligne
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}

              {adminTab === 'moderation' && (
                <div className="space-y-3">
                  <h3 className="text-xs font-semibold uppercase text-blue-400">
                    Modération des messages récents
                  </h3>
                  {adminMessages.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-start justify-between gap-2 rounded-lg border border-blue-900 bg-[#1e293b] p-3"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-bold text-blue-300">
                          {m.username || m.sender || 'Membre'} · {getSalonLabel(m.salon_id)}
                        </p>
                        <p className="mt-0.5 break-words text-xs text-gray-200">
                          {m.content}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => deleteMessage(m.id)}
                        className="shrink-0 cursor-pointer rounded bg-red-950 px-2 py-1 text-[10px] font-bold text-red-300"
                      >
                        Suppr.
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {adminTab === 'annonces' && (
                <form
                  onSubmit={handleSendAnnouncement}
                  className="space-y-3 rounded-xl border border-blue-900 bg-[#1e293b] p-4"
                >
                  <h4 className="text-xs font-bold uppercase text-blue-400">
                    Publier une annonce dans {getSalonLabel(currentSalonKey)}
                  </h4>
                  <textarea
                    rows={3}
                    value={announcementText}
                    onChange={(e) => setAnnouncementText(e.target.value)}
                    placeholder="Écrire votre annonce..."
                    className="w-full rounded-lg border border-blue-800 bg-[#111b21] p-2.5 text-xs text-white"
                  />
                  <button
                    type="submit"
                    className="cursor-pointer rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-gray-900 hover:bg-amber-400"
                  >
                    Diffuser l&apos;annonce
                  </button>
                </form>
              )}
            </div>
          </div>
        ) : (
          <>
            <div
              className="flex-1 space-y-2.5 overflow-y-auto p-4"
              style={{ backgroundColor: activeTheme.lightBg }}
            >
              {messages.map((msg) => {
                const isOwn =
                  fullName &&
                  (msg.username || msg.sender || '').toLowerCase() ===
                    fullName.toLowerCase();
                const timeText = msg.created_at
                  ? new Date(msg.created_at).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : '';
                const audioSrc = getAudioSource(msg);
                const showAudio = isAudioMessage(msg) && Boolean(audioSrc);
                const videoSrc = getVideoSource(msg);
                const showVideo = !showAudio && isVideoMessage(msg) && Boolean(videoSrc);

                return (
                  <div
                    key={msg.id}
                    className={`flex ${isOwn ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[82%] rounded-2xl px-3.5 py-2 text-xs shadow-sm ${
                        isOwn
                          ? 'bg-[#dcf8c6] text-[#111b21]'
                          : 'bg-white text-[#111b21]'
                      }`}
                    >
                      {!isOwn && (
                        <p
                          className="mb-0.5 text-[11px] font-bold"
                          style={{ color: activeTheme.text }}
                        >
                          {msg.username || msg.sender || 'Membre'}
                        </p>
                      )}
                      {!showAudio && !showVideo && (
                        <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                      )}

                      {showAudio && audioSrc ? (
                        <WhatsAppAudioPlayer src={audioSrc} label={msg.content} />
                      ) : showVideo && videoSrc ? (
                        <ChatVideoPlayer src={videoSrc} />
                      ) : (
                        msg.file_url && (
                          <a
                            href={msg.file_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-1 inline-block text-xs font-semibold text-blue-700 underline"
                          >
                            Ouvrir le fichier
                          </a>
                        )
                      )}

                      {(msg.file_url || showAudio || showVideo) &&
                        allowedSalons.filter((s) => s !== msg.salon_id).length > 0 && (
                          <div className="mt-1.5 flex items-center gap-1.5">
                            <select
                              aria-label="Choisir un salon pour transférer le fichier"
                              disabled={transferringMsgId === msg.id}
                              defaultValue=""
                              onChange={(e) => {
                                const chosen = e.target.value;
                                if (chosen) {
                                  void handleTransferFile(msg, chosen);
                                  e.target.value = '';
                                }
                              }}
                              className="max-w-[175px] rounded-md border border-gray-300 bg-white/95 px-1.5 py-0.5 text-[10px] font-medium text-gray-700 outline-none"
                            >
                              <option value="">Envoyer vers salon...</option>
                              {allowedSalons
                                .filter((s) => s !== msg.salon_id)
                                .map((sId) => (
                                  <option key={sId} value={sId}>
                                    {getSalonLabel(sId)}
                                  </option>
                                ))}
                            </select>
                          </div>
                        )}

                      {timeText && (
                        <div className="mt-1 text-right text-[10px] text-gray-500">
                          {timeText}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>

            <form
              onSubmit={handleSendMessage}
              className="flex shrink-0 items-center gap-2 border-t border-gray-300/70 bg-[#f0f2f5] px-3 py-2.5"
            >
              <input
                ref={fileInputRef}
                type="file"
                onChange={handleFileUpload}
                className="hidden"
              />
              {allowedSalons.length > 1 && (
                <select
                  aria-label="Salon cible pour le fichier"
                  value={targetSalon || currentSalonKey}
                  onChange={(e) => setTargetSalon(e.target.value)}
                  className="max-w-[115px] shrink-0 rounded-full border border-gray-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-gray-700 outline-none focus:border-blue-600"
                  title="Salon de destination du fichier"
                >
                  {allowedSalons.map((sId) => (
                    <option key={sId} value={sId}>
                      {getSalonLabel(sId)}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-gray-300 bg-white text-gray-700 shadow-sm transition hover:bg-gray-100 disabled:opacity-50"
                title="Joindre un fichier"
                aria-label="Joindre un fichier"
              >
                {uploading ? (
                  <span className="text-[10px] font-bold">...</span>
                ) : (
                  <Paperclip className="h-4 w-4" />
                )}
              </button>
              <input
                type="text"
                value={newMessage}
                onChange={(e) => setNewMessage(e.target.value)}
                placeholder="Écrire un message..."
                className="flex-1 rounded-full border border-gray-300 bg-white px-4 py-2 text-xs text-[#111b21] outline-none focus:border-blue-600"
              />
              <button
                type="submit"
                className="cursor-pointer rounded-full bg-[#1e3a8a] px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-blue-800"
              >
                Envoyer
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}