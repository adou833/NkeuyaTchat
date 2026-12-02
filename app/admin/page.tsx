'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import {
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Megaphone,
  MessageSquare,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Users,
  Layers,
  Send,
} from 'lucide-react';

const DEFAULT_SALONS = ['general', 'photos-familiales'];

const ALL_SALONS = [
  { id: 'general', name: 'Général', icon: '💬', locked: true },
  { id: 'photos-familiales', name: 'Photos familiales', icon: '📸', locked: true },
  { id: 'femmes', name: 'Femmes', icon: '👩🏾', locked: false },
  { id: 'hommes', name: 'Hommes', icon: '👨🏾', locked: false },
  { id: 'filles', name: 'Filles', icon: '👧🏾', locked: false },
  { id: 'garcons', name: 'Garçons', icon: '👦🏾', locked: false },
  { id: 'petits-fils-et-filles', name: 'Petits-fils et filles', icon: '👶🏾', locked: false },
];

type GenericRow = Record<string, unknown>;
type AdminTab = 'moderation' | 'members' | 'salons' | 'announcements';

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

function readField(row: GenericRow, keys: string[]): string {
  const col = pickField(row, keys);
  if (!col) return '';
  const val = row[col];
  return val === undefined || val === null ? '' : String(val).trim();
}

function parseSalonArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsed.map((item) => String(item).trim()).filter(Boolean);
        }
      } catch {
        // fallback séparateur virgule
      }
    }
    return trimmed
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function normalizeSalonsWithDefault(raw: unknown): string[] {
  const parsed = parseSalonArray(raw);
  return Array.from(new Set([...DEFAULT_SALONS, ...parsed]));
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

function formatDateTime(rawDate: unknown): string {
  if (rawDate === undefined || rawDate === null || String(rawDate).trim() === '') {
    return '';
  }
  const d = new Date(String(rawDate));
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString([], {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function AdminPage() {
  const router = useRouter();

  const [currentUser, setCurrentUser] = useState<string>('');
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [authChecked, setAuthChecked] = useState<boolean>(false);

  const [activeTab, setActiveTab] = useState<AdminTab>('moderation');
  const [users, setUsers] = useState<GenericRow[]>([]);
  const [messages, setMessages] = useState<GenericRow[]>([]);
  const [loadingData, setLoadingData] = useState<boolean>(false);
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');

  // Formulaire ajout d'un membre
  const [newName, setNewName] = useState<string>('');
  const [newPhone, setNewPhone] = useState<string>('');
  const [newPassword, setNewPassword] = useState<string>('');
  const [newExtraSalons, setNewExtraSalons] = useState<string[]>([]);
  const [addingMember, setAddingMember] = useState<boolean>(false);

  // Changement de mot de passe
  const [passwordEdits, setPasswordEdits] = useState<Record<string, string>>({});

  // Attribution des salons par utilisateur
  const [salonEdits, setSalonEdits] = useState<Record<string, string[]>>({});

  // Modération : filtre par salon
  const [filterSalon, setFilterSalon] = useState<string>('all');

  // Annonces globales
  const [announcementText, setAnnouncementText] = useState<string>('');
  const [announcementTarget, setAnnouncementTarget] = useState<'general' | 'all'>('general');
  const [sendingAnnouncement, setSendingAnnouncement] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const saved =
      window.localStorage.getItem('chat_user') ||
      window.localStorage.getItem('nkeuya_user') ||
      '';
    setCurrentUser(saved);
    setIsAdmin(checkIsAdmin(saved));
    setAuthChecked(true);
  }, []);

  const loadAllData = useCallback(async () => {
    setLoadingData(true);
    setErrorMsg('');

    try {
      const [usersRes, messagesRes] = await Promise.all([
        supabase.from('users').select('*'),
        supabase.from('messages').select('*'),
      ]);

      if (usersRes.error) {
        setErrorMsg(`Erreur chargement membres : ${usersRes.error.message}`);
      } else {
        const list = Array.isArray(usersRes.data) ? (usersRes.data as GenericRow[]) : [];
        setUsers(list);

        const nextSalonsMap: Record<string, string[]> = {};
        list.forEach((u, idx) => {
          const rowId = String(u.id ?? idx);
          const rawSalons = u.allowed_salons ?? u['salons_autorisés'] ?? u.salons;
          nextSalonsMap[rowId] = normalizeSalonsWithDefault(rawSalons);
        });
        setSalonEdits(nextSalonsMap);
      }

      if (messagesRes.error) {
        setErrorMsg((prev) =>
          prev
            ? `${prev} | Erreur chargement messages : ${messagesRes.error?.message}`
            : `Erreur chargement messages : ${messagesRes.error.message}`
        );
      } else {
        const msgList = Array.isArray(messagesRes.data)
          ? (messagesRes.data as GenericRow[])
          : [];
        const sortedMsgs = [...msgList].sort((a, b) => {
          const dColA = pickField(a, DATE_CANDIDATES) ?? 'created_at';
          const dColB = pickField(b, DATE_CANDIDATES) ?? 'created_at';
          const ta = a[dColA] ? new Date(String(a[dColA])).getTime() : 0;
          const tb = b[dColB] ? new Date(String(b[dColB])).getTime() : 0;
          return tb - ta;
        });
        setMessages(sortedMsgs);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erreur inconnue';
      setErrorMsg(`Erreur : ${msg}`);
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (authChecked && isAdmin) {
      void loadAllData();
    }
  }, [authChecked, isAdmin, loadAllData]);

  const clearFeedback = () => {
    setStatusMsg('');
    setErrorMsg('');
  };

  // 1. Ajouter un membre
  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();

    const cleanName = newName.trim();
    const cleanPhone = newPhone.trim();
    const cleanPass = newPassword.trim();

    if (!cleanName || !cleanPass) {
      setErrorMsg('Veuillez saisir le nom complet et le mot de passe du membre.');
      return;
    }

    setAddingMember(true);
    try {
      const assignedSalons = normalizeSalonsWithDefault(newExtraSalons);
      const payload: Record<string, unknown> = {
        full_name: cleanName,
        password: cleanPass,
        status: 'actif',
        allowed_salons: assignedSalons,
        salons: assignedSalons,
      };
      if (cleanPhone) {
        payload.phone = cleanPhone;
      }

      const { error } = await supabase.from('users').insert([payload]);
      if (error) {
        setErrorMsg(`Ajout impossible : ${error.message}`);
        return;
      }

      setNewName('');
      setNewPhone('');
      setNewPassword('');
      setNewExtraSalons([]);
      setStatusMsg(`Membre "${cleanName}" ajouté et activé.`);
      await loadAllData();
    } catch (err: unknown) {
      setErrorMsg(`Erreur : ${err instanceof Error ? err.message : 'Erreur inconnue'}`);
    } finally {
      setAddingMember(false);
    }
  };

  // 2. Valider l'inscription d'un membre
  const handleApproveMember = async (userRow: GenericRow) => {
    clearFeedback();
    const idCol = 'id' in userRow ? 'id' : null;
    const nameLabel = readField(userRow, ['full_name', 'nom_complet', 'nom', 'name']) || 'Membre';
    const salonsList = normalizeSalonsWithDefault(
      userRow.allowed_salons ?? userRow['salons_autorisés'] ?? userRow.salons
    );

    if (!idCol || userRow.id === undefined || userRow.id === null) {
      setErrorMsg("Identifiant membre introuvable pour la validation.");
      return;
    }

    const { error } = await supabase
      .from('users')
      .update({
        status: 'actif',
        allowed_salons: salonsList,
        salons: salonsList,
      })
      .eq('id', userRow.id);

    if (error) {
      setErrorMsg(`Validation impossible : ${error.message}`);
      return;
    }

    setStatusMsg(`Inscription de "${nameLabel}" validée.`);
    await loadAllData();
  };

  // 3. Changer le mot de passe d'un membre
  const handleChangePassword = async (userRow: GenericRow, rowKey: string) => {
    clearFeedback();
    const nextPass = (passwordEdits[rowKey] || '').trim();
    const nameLabel = readField(userRow, ['full_name', 'nom_complet', 'nom', 'name']) || 'Membre';

    if (!nextPass) {
      setErrorMsg(`Entrez un nouveau mot de passe pour ${nameLabel}.`);
      return;
    }

    if (userRow.id === undefined || userRow.id === null) {
      setErrorMsg("Identifiant membre introuvable.");
      return;
    }

    const passCol = pickField(userRow, ['password', 'mot_de_passe', 'mot de passe', 'mdp']) ?? 'password';

    const { error } = await supabase
      .from('users')
      .update({ [passCol]: nextPass })
      .eq('id', userRow.id);

    if (error) {
      setErrorMsg(`Changement de mot de passe impossible : ${error.message}`);
      return;
    }

    setPasswordEdits((prev) => ({ ...prev, [rowKey]: '' }));
    setStatusMsg(`Mot de passe mis à jour pour ${nameLabel}.`);
    await loadAllData();
  };

  // 4. Supprimer un membre
  const handleDeleteMember = async (userRow: GenericRow) => {
    clearFeedback();
    const nameLabel = readField(userRow, ['full_name', 'nom_complet', 'nom', 'name']) || 'Membre';

    if (userRow.id === undefined || userRow.id === null) {
      setErrorMsg("Identifiant membre introuvable pour la suppression.");
      return;
    }

    const { error } = await supabase.from('users').delete().eq('id', userRow.id);
    if (error) {
      setErrorMsg(`Suppression impossible : ${error.message}`);
      return;
    }

    setStatusMsg(`Membre "${nameLabel}" supprimé.`);
    await loadAllData();
  };

  // 5. Basculer un salon pour un membre (tout en gardant toujours DEFAULT_SALONS)
  const toggleUserSalon = (rowKey: string, salonId: string) => {
    if (DEFAULT_SALONS.includes(salonId)) return;
    setSalonEdits((prev) => {
      const current = normalizeSalonsWithDefault(prev[rowKey] ?? DEFAULT_SALONS);
      const exists = current.includes(salonId);
      const updated = exists
        ? current.filter((id) => id !== salonId)
        : [...current, salonId];
      return {
        ...prev,
        [rowKey]: normalizeSalonsWithDefault(updated),
      };
    });
  };

  const handleSaveUserSalons = async (userRow: GenericRow, rowKey: string) => {
    clearFeedback();
    const nameLabel = readField(userRow, ['full_name', 'nom_complet', 'nom', 'name']) || 'Membre';

    if (userRow.id === undefined || userRow.id === null) {
      setErrorMsg("Identifiant membre introuvable.");
      return;
    }

    const finalSalons = normalizeSalonsWithDefault(salonEdits[rowKey] ?? DEFAULT_SALONS);

    const { error } = await supabase
      .from('users')
      .update({
        allowed_salons: finalSalons,
        salons: finalSalons,
      })
      .eq('id', userRow.id);

    if (error) {
      setErrorMsg(`Mise à jour des salons impossible : ${error.message}`);
      return;
    }

    setStatusMsg(`Salons enregistrés pour ${nameLabel}.`);
    await loadAllData();
  };

  // 6. Supprimer un message en modération
  const handleDeleteMessage = async (msgRow: GenericRow) => {
    clearFeedback();
    if (msgRow.id === undefined || msgRow.id === null) {
      setErrorMsg("Identifiant du message introuvable.");
      return;
    }

    const { error } = await supabase.from('messages').delete().eq('id', msgRow.id);
    if (error) {
      setErrorMsg(`Suppression message impossible : ${error.message}`);
      return;
    }

    setStatusMsg('Message supprimé.');
    await loadAllData();
  };

  // 7. Publier une annonce globale
  const handlePublishAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();

    const clean = announcementText.trim();
    if (!clean) {
      setErrorMsg("Veuillez écrire le texte de l'annonce globale.");
      return;
    }

    setSendingAnnouncement(true);
    try {
      const sample = messages[0] ?? null;
      const textKey = pickField(sample, TEXT_CANDIDATES) ?? 'contenu';
      const senderKey = pickField(sample, SENDER_CANDIDATES) ?? 'expediteur';
      const authorLabel = currentUser || 'Eric MABOM';
      const formattedAnnouncement = `📢 ANNONCE GLOBALE : ${clean}`;

      const targetSalons =
        announcementTarget === 'all'
          ? ALL_SALONS.map((s) => s.id)
          : ['general'];

      const payloads = targetSalons.map((salonId) => ({
        salon: salonId,
        [senderKey]: authorLabel,
        [textKey]: formattedAnnouncement,
      }));

      const { error } = await supabase.from('messages').insert(payloads);
      if (error) {
        setErrorMsg(`Publication impossible : ${error.message}`);
        return;
      }

      setAnnouncementText('');
      setStatusMsg(
        announcementTarget === 'all'
          ? 'Annonce globale publiée dans tous les salons.'
          : 'Annonce globale publiée dans le salon Général.'
      );
      await loadAllData();
    } catch (err: unknown) {
      setErrorMsg(`Erreur : ${err instanceof Error ? err.message : 'Erreur inconnue'}`);
    } finally {
      setSendingAnnouncement(false);
    }
  };

  const filteredMessages = useMemo(() => {
    if (filterSalon === 'all') return messages;
    return messages.filter((m) => String(m.salon ?? '') === filterSalon);
  }, [messages, filterSalon]);

  if (!authChecked) {
    return (
      <main className="min-h-screen bg-[#dadbd4] flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl p-6 shadow text-sm text-gray-700">
          Vérification des droits administrateur...
        </div>
      </main>
    );
  }

  if (!isAdmin) {
    return (
      <main className="min-h-screen bg-[#dadbd4] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-3xl shadow-xl p-6 border border-gray-200 text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center mx-auto">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-bold text-gray-900">Accès réservé à l&apos;administrateur</h1>
          <p className="text-xs text-gray-600">
            Connecté actuellement : <strong>{currentUser || 'Non connecté'}</strong>. Seul{' '}
            <strong>Eric MABOM</strong> peut accéder à la console d&apos;administration.
          </p>
          <div className="flex justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => router.push('/salon/general')}
              className="px-4 py-2 rounded-full bg-[#0284c7] text-white text-xs font-semibold cursor-pointer"
            >
              Retour au salon
            </button>
            <button
              type="button"
              onClick={() => router.push('/')}
              className="px-4 py-2 rounded-full bg-gray-200 text-gray-800 text-xs font-semibold cursor-pointer"
            >
              Accueil
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#dadbd4] flex justify-center p-0 sm:p-4">
      <div className="w-full max-w-4xl bg-[#f4f5f7] sm:rounded-3xl shadow-2xl border border-gray-300 flex flex-col overflow-hidden">
        {/* En-tête */}
        <header className="bg-[#0284c7] text-white px-4 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => router.push('/salon/general')}
              className="p-2 rounded-full bg-sky-700/60 hover:bg-sky-800 cursor-pointer shrink-0"
              title="Retour au salon"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <ShieldCheck className="w-6 h-6 text-amber-300 shrink-0" />
            <div className="min-w-0">
              <h1 className="font-bold text-base sm:text-lg truncate">
                Administration NkeuyaTchat
              </h1>
              <p className="text-xs text-sky-100 truncate">
                Administrateur : {currentUser || 'Eric MABOM'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadAllData()}
            disabled={loadingData}
            className="px-3 py-1.5 rounded-full bg-sky-700/70 hover:bg-sky-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
            title="Actualiser les données"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
            <span>Actualiser</span>
          </button>
        </header>

        {/* Barre des 4 onglets */}
        <nav className="bg-white border-b border-gray-200 px-3 py-2.5 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              clearFeedback();
              setActiveTab('moderation');
            }}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
              activeTab === 'moderation'
                ? 'bg-[#0284c7] text-white shadow-sm'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            }`}
          >
            <span>💬 Modération ({messages.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              clearFeedback();
              setActiveTab('members');
            }}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
              activeTab === 'members'
                ? 'bg-[#0284c7] text-white shadow-sm'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            }`}
          >
            <span>👥 Membres ({users.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              clearFeedback();
              setActiveTab('salons');
            }}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
              activeTab === 'salons'
                ? 'bg-[#0284c7] text-white shadow-sm'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            }`}
          >
            <span>🏛️ Salons ({ALL_SALONS.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              clearFeedback();
              setActiveTab('announcements');
            }}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
              activeTab === 'announcements'
                ? 'bg-[#0284c7] text-white shadow-sm'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            }`}
          >
            <span>📢 Annonces globales</span>
          </button>
        </nav>

        {/* Messages de feedback */}
        {(statusMsg || errorMsg) && (
          <div className="px-4 pt-3 space-y-2">
            {statusMsg && (
              <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium px-3.5 py-2.5 rounded-xl">
                {statusMsg}
              </div>
            )}
            {errorMsg && (
              <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-medium px-3.5 py-2.5 rounded-xl">
                {errorMsg}
              </div>
            )}
          </div>
        )}

        {/* Contenu principal selon l'onglet actif */}
        <section className="p-4 flex-1 space-y-4">
          {/* ONGLET 1 : MODÉRATION */}
          {activeTab === 'moderation' && (
            <div className="space-y-4">
              <div className="bg-white rounded-2xl p-4 border border-gray-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-[#0284c7]" />
                  <h2 className="font-bold text-sm text-gray-900">
                    Modération des messages ({filteredMessages.length})
                  </h2>
                </div>

                <select
                  value={filterSalon}
                  onChange={(e) => setFilterSalon(e.target.value)}
                  className="bg-gray-50 border border-gray-300 rounded-xl px-3 py-1.5 text-xs text-gray-800 focus:outline-none focus:border-[#0284c7]"
                >
                  <option value="all">Tous les salons ({messages.length})</option>
                  {ALL_SALONS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.icon} {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2.5">
                {filteredMessages.length === 0 ? (
                  <div className="bg-white rounded-2xl p-6 text-center text-xs text-gray-500 border border-gray-200">
                    Aucun message à afficher pour ce filtre.
                  </div>
                ) : (
                  filteredMessages.map((msg, idx) => {
                    const rowKey = String(msg.id ?? idx);
                    const tCol = pickField(msg, TEXT_CANDIDATES) ?? 'contenu';
                    const sCol = pickField(msg, SENDER_CANDIDATES) ?? 'expediteur';
                    const dCol = pickField(msg, DATE_CANDIDATES) ?? 'created_at';
                    const salonVal = String(msg.salon ?? 'general');
                    const salonObj = ALL_SALONS.find((s) => s.id === salonVal);
                    const author = String(msg[sCol] ?? 'Membre');
                    const body = String(msg[tCol] ?? '');
                    const dateStr = formatDateTime(msg[dCol]);

                    return (
                      <div
                        key={rowKey}
                        className="bg-white rounded-2xl p-3.5 border border-gray-200 flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-[11px]">
                            <span className="font-bold text-[#0284c7]">{author}</span>
                            <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-800 border border-sky-200 font-medium">
                              {salonObj ? `${salonObj.icon} ${salonObj.name}` : salonVal}
                            </span>
                            {dateStr && <span className="text-gray-400">{dateStr}</span>}
                          </div>
                          <p className="text-xs text-gray-800 whitespace-pre-wrap break-words">
                            {body}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => void handleDeleteMessage(msg)}
                          className="p-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 cursor-pointer shrink-0"
                          title="Supprimer le message"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* ONGLET 2 : MEMBRES */}
          {activeTab === 'members' && (
            <div className="space-y-4">
              {/* Ajouter un membre */}
              <form
                onSubmit={(e) => void handleAddMember(e)}
                className="bg-white rounded-2xl p-4 border border-gray-200 space-y-3"
              >
                <div className="flex items-center gap-2">
                  <Plus className="w-4 h-4 text-[#0284c7]" />
                  <h2 className="font-bold text-sm text-gray-900">Ajouter un membre</h2>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Prénom et Nom *"
                    className="bg-gray-50 border border-gray-300 rounded-xl px-3 py-2 text-xs focus:outline-none focus:border-[#0284c7]"
                  />
                  <input
                    type="text"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="Téléphone (optionnel)"
                    className="bg-gray-50 border border-gray-300 rounded-xl px-3 py-2 text-xs focus:outline-none focus:border-[#0284c7]"
                  />
                  <input
                    type="text"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Mot de passe initial *"
                    className="bg-gray-50 border border-gray-300 rounded-xl px-3 py-2 text-xs focus:outline-none focus:border-[#0284c7]"
                  />
                </div>

                <div className="space-y-1.5">
                  <p className="text-[11px] text-gray-600">
                    Salons de base inclus automatiquement :{' '}
                    <strong>Général</strong> et <strong>Photos familiales</strong>. Salons
                    supplémentaires :
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {ALL_SALONS.filter((s) => !s.locked).map((salon) => {
                      const checked = newExtraSalons.includes(salon.id);
                      return (
                        <button
                          key={salon.id}
                          type="button"
                          onClick={() =>
                            setNewExtraSalons((prev) =>
                              prev.includes(salon.id)
                                ? prev.filter((id) => id !== salon.id)
                                : [...prev, salon.id]
                            )
                          }
                          className={`px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer ${
                            checked
                              ? 'bg-[#0284c7] text-white border-[#0284c7]'
                              : 'bg-gray-50 text-gray-700 border-gray-300'
                          }`}
                        >
                          {salon.icon} {salon.name}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={addingMember}
                  className="px-4 py-2 rounded-xl bg-[#0284c7] hover:bg-sky-700 text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>{addingMember ? 'Ajout en cours...' : 'Ajouter le membre'}</span>
                </button>
              </form>

              {/* Liste des membres : validation, mot de passe, suppression */}
              <div className="space-y-2.5">
                <div className="flex items-center gap-2 px-1">
                  <Users className="w-4 h-4 text-[#0284c7]" />
                  <h2 className="font-bold text-sm text-gray-900">
                    Liste des membres ({users.length})
                  </h2>
                </div>

                {users.map((userRow, idx) => {
                  const rowKey = String(userRow.id ?? idx);
                  const displayName =
                    readField(userRow, ['full_name', 'nom_complet', 'nom', 'name']) ||
                    'Membre';
                  const phoneVal = readField(userRow, ['phone', 'telephone', 'téléphone']);
                  const rawStatus = readField(userRow, ['status', 'statut']) || 'actif';
                  const isPending =
                    rawStatus.toLowerCase() === 'en_attente' ||
                    rawStatus.toLowerCase() === 'pending' ||
                    rawStatus.toLowerCase() === 'en attente';

                  return (
                    <div
                      key={rowKey}
                      className="bg-white rounded-2xl p-4 border border-gray-200 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-sm text-gray-900">
                              {displayName}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                isPending
                                  ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                  : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                              }`}
                            >
                              {isPending ? 'En attente' : rawStatus}
                            </span>
                          </div>
                          {phoneVal && (
                            <p className="text-[11px] text-gray-500 mt-0.5">{phoneVal}</p>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          {isPending && (
                            <button
                              type="button"
                              onClick={() => void handleApproveMember(userRow)}
                              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Valider</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => void handleDeleteMember(userRow)}
                            className="p-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 cursor-pointer"
                            title="Supprimer le membre"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Changer de mot de passe */}
                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-gray-100">
                        <KeyRound className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                        <input
                          type="text"
                          value={passwordEdits[rowKey] ?? ''}
                          onChange={(e) =>
                            setPasswordEdits((prev) => ({
                              ...prev,
                              [rowKey]: e.target.value,
                            }))
                          }
                          placeholder="Nouveau mot de passe..."
                          className="flex-1 min-w-[180px] bg-gray-50 border border-gray-300 rounded-xl px-3 py-1.5 text-xs focus:outline-none focus:border-[#0284c7]"
                        />
                        <button
                          type="button"
                          onClick={() => void handleChangePassword(userRow, rowKey)}
                          className="px-3 py-1.5 rounded-xl bg-gray-800 hover:bg-gray-900 text-white text-xs font-semibold cursor-pointer"
                        >
                          Changer le mot de passe
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ONGLET 3 : SALONS */}
          {activeTab === 'salons' && (
            <div className="space-y-4">
              <div className="bg-white rounded-2xl p-4 border border-gray-200 space-y-2">
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-[#0284c7]" />
                  <h2 className="font-bold text-sm text-gray-900">
                    Attribution des salons ({ALL_SALONS.length} salons)
                  </h2>
                </div>
                <p className="text-xs text-gray-600">
                  À la base, chaque membre a accès à <strong>💬 Général</strong> et{' '}
                  <strong>📸 Photos familiales</strong>. Cochez ou décochez les autres salons pour
                  chaque membre puis enregistrez.
                </p>
              </div>

              <div className="space-y-3">
                {users.map((userRow, idx) => {
                  const rowKey = String(userRow.id ?? idx);
                  const displayName =
                    readField(userRow, ['full_name', 'nom_complet', 'nom', 'name']) ||
                    'Membre';
                  const userSalons = normalizeSalonsWithDefault(
                    salonEdits[rowKey] ?? DEFAULT_SALONS
                  );

                  return (
                    <div
                      key={rowKey}
                      className="bg-white rounded-2xl p-4 border border-gray-200 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-sm text-gray-900">{displayName}</span>
                        <button
                          type="button"
                          onClick={() => void handleSaveUserSalons(userRow, rowKey)}
                          className="px-3.5 py-1.5 rounded-xl bg-[#0284c7] hover:bg-sky-700 text-white text-xs font-bold cursor-pointer"
                        >
                          Enregistrer les salons
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {ALL_SALONS.map((salon) => {
                          const active = userSalons.includes(salon.id);
                          return (
                            <button
                              key={salon.id}
                              type="button"
                              disabled={salon.locked}
                              onClick={() => toggleUserSalon(rowKey, salon.id)}
                              className={`px-3 py-1.5 rounded-full text-xs font-medium border transition ${
                                salon.locked
                                  ? 'bg-sky-50 text-sky-900 border-sky-200 cursor-default'
                                  : active
                                  ? 'bg-[#0284c7] text-white border-[#0284c7] cursor-pointer'
                                  : 'bg-gray-50 text-gray-700 border-gray-300 hover:bg-gray-100 cursor-pointer'
                              }`}
                            >
                              {salon.icon} {salon.name}
                              {salon.locked ? ' (Base)' : ''}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ONGLET 4 : ANNONCES GLOBALES */}
          {activeTab === 'announcements' && (
            <form
              onSubmit={(e) => void handlePublishAnnouncement(e)}
              className="bg-white rounded-2xl p-4 border border-gray-200 space-y-3"
            >
              <div className="flex items-center gap-2">
                <Megaphone className="w-4 h-4 text-[#0284c7]" />
                <h2 className="font-bold text-sm text-gray-900">Créer une annonce globale</h2>
              </div>

              <div className="flex flex-wrap gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setAnnouncementTarget('general')}
                  className={`px-3 py-1.5 rounded-xl font-semibold border cursor-pointer ${
                    announcementTarget === 'general'
                      ? 'bg-[#0284c7] text-white border-[#0284c7]'
                      : 'bg-gray-50 text-gray-700 border-gray-300'
                  }`}
                >
                  Salon Général uniquement
                </button>
                <button
                  type="button"
                  onClick={() => setAnnouncementTarget('all')}
                  className={`px-3 py-1.5 rounded-xl font-semibold border cursor-pointer ${
                    announcementTarget === 'all'
                      ? 'bg-[#0284c7] text-white border-[#0284c7]'
                      : 'bg-gray-50 text-gray-700 border-gray-300'
                  }`}
                >
                  Tous les salons ({ALL_SALONS.length})
                </button>
              </div>

              <textarea
                rows={4}
                value={announcementText}
                onChange={(e) => setAnnouncementText(e.target.value)}
                placeholder="Écrire votre message / annonce globale pour la famille..."
                className="w-full bg-gray-50 border border-gray-300 rounded-2xl p-3 text-xs focus:outline-none focus:border-[#0284c7]"
              />

              <button
                type="submit"
                disabled={sendingAnnouncement}
                className="px-4 py-2 rounded-xl bg-[#0284c7] hover:bg-sky-700 text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {sendingAnnouncement ? 'Publication...' : "Publier l'annonce globale"}
                </span>
              </button>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}