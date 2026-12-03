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
  const trimmed = rawUser.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const nameVal = parsed.nom_complet ?? parsed.full_name ?? parsed.name ?? parsed.user ?? '';
      return String(nameVal).trim();
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

function checkIsAdmin(rawUser: string | null | undefined): boolean {
  const candidate = extractUserDisplayName(rawUser);
  if (!candidate) return false;
  return candidate.toLowerCase().replace(/\s+/g, ' ') === 'eric mabom';
}

function parseMessageBody(rawBody: string): { displayText: string; mediaUrl: string | null } {
  const urlMatch = rawBody.match(/https?:\/\/[^\s)]+/i);
  const mediaUrl = urlMatch ? urlMatch[0] : null;

  if (!mediaUrl) {
    return { displayText: rawBody.trim(), mediaUrl: null };
  }

  const filteredLines = rawBody
    .split(/\r?\n/)
    .filter((line) => {
      const trimmed = line.trim();
      if (!trimmed) return false;
      if (trimmed.includes(mediaUrl)) return false;
      if (/^https?:\/\/\S+$/i.test(trimmed)) return false;
      return true;
    });

  return {
    displayText: filteredLines.join('\n').trim(),
    mediaUrl,
  };
}

function isImageUrl(url: string): boolean {
  return /\.(png|jpe?g|gif|webp|bmp|svg)(\?.*)?$/i.test(url);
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
      setCurrentUser(extractUserDisplayName(saved));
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
        (typeof window !== 'undefined' &&
          extractUserDisplayName(
            window.localStorage.getItem('chat_user') ||
              window.localStorage.getItem('nkeuya_user')
          )) ||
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
        if (fileUrl) {
          finalContent = clean ? `${clean}\n${fileUrl}` : fileUrl;
        } else if (!clean) {
          finalContent = selectedFile.name;
        }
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
    setCurrentUser('');
    setIsAdmin(false);
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem('chat_user');
      window.localStorage.removeItem('nkeuya_user');
      window.location.replace('/');
      return;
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
            const { displayText, mediaUrl } = parseMessageBody(bodyLabel);
            const showImage = mediaUrl ? isImageUrl(mediaUrl) : false;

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
                {displayText && (
                  <p className="text-gray-800 mt-0.5 whitespace-pre-wrap break-words">
                    {displayText}
                  </p>
                )}
                {mediaUrl && (
                  <div className={displayText ? 'mt-2' : 'mt-1'}>
                    {showImage ? (
                      <a
                        href={mediaUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block"
                      >
                        <img
                          src={mediaUrl}
                          alt="Fichier partagé"
                          className="max-h-48 rounded-lg border border-gray-200 object-cover"
                        />
                      </a>
                    ) : (
                      <a
                        href={mediaUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-block text-[#0284c7] underline font-medium break-all"
                      >
                        Ouvrir le fichier
                      </a>
                    )}
                  </div>
                )}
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
          className="bg-[#f0f2f5] border-t border-gray-300 p-2.5 flex items-center gap-1.5 shrink-0"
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
            className="bg-sky-50 hover:bg-sky-100 text-[#0284c7] border border-[#0284c7] px-2.5 py-2 rounded-full cursor-pointer shrink-0 flex items-center gap-1 text-xs font-semibold"
            title="Joindre un fichier"
          >
            <Paperclip className="w-4 h-4 shrink-0" />
            <span>Fichier</span>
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
            className="min-w-0 flex-1 bg-white border border-gray-300 rounded-full px-3.5 py-2 text-sm focus:outline-none focus:border-[#0284c7]"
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