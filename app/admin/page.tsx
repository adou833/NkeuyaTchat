'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../../lib/supabase';

const SALONS = [
  { id: 'general', name: 'Général', icon: '💬' },
  { id: 'photos-familiales', name: 'Photos familiales', icon: '📸' },
  { id: 'femmes', name: 'Femmes', icon: '👩🏾' },
  { id: 'hommes', name: 'Hommes', icon: '👨🏾' },
  { id: 'filles', name: 'Filles', icon: '👧🏾' },
  { id: 'garcons', name: 'Garçons', icon: '👦🏾' },
  { id: 'petits-fils-et-filles', name: 'Petits-fils et filles', icon: '👶🏾' },
];

const DEFAULT_SALONS = ['general', 'photos-familiales'];
const EXTRA_SALONS = SALONS.filter((s) => !DEFAULT_SALONS.includes(s.id));

type GenericRow = Record<string, unknown>;

interface UserRow {
  id: string;
  full_name?: string | null;
  nom_complet?: string | null;
  password?: string | null;
  mot_de_passe?: string | null;
  'mot de passe'?: string | null;
  status?: string | null;
  statut?: string | null;
  phone?: string | null;
  téléphone?: string | null;
  allowed_salons?: string[] | string | null;
  salons_autorisés?: string[] | string | null;
  salons?: string[] | string | null;
  created_at?: string | null;
  créé_à?: string | null;
}

const TEXT_CANDIDATES = ['contenu', 'message', 'texte', 'content', 'body', 'text'];
const SENDER_CANDIDATES = [
  'expediteur',
  'expéditeur',
  'sender_name',
  'sender',
  'author',
  'auteur',
  'full_name',
  'nom_complet',
];
const DATE_CANDIDATES = ['créer_à', 'cree_a', 'créé_à', 'created_at', 'date'];

function isAdminUser(name: string | null | undefined): boolean {
  if (!name) return false;
  return name.trim().toLowerCase() === 'eric mabom';
}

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

function parseRawSalonList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map(String).map((s) => s.trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown[];
        if (Array.isArray(parsed)) {
          return parsed.map(String).map((s) => s.trim()).filter(Boolean);
        }
      } catch {
        // repli sur séparation virgule
      }
    }
    return trimmed
      .replace(/^\{|\}$/g, '')
      .split(',')
      .map((s) => s.replace(/^"+|"+$/g, '').trim())
      .filter(Boolean);
  }
  return [];
}

function getExtraAllowedSalons(user: UserRow): string[] {
  const raw = user.allowed_salons ?? user['salons_autorisés'] ?? user.salons;
  const list = parseRawSalonList(raw);
  return Array.from(new Set(list.filter((id) => !DEFAULT_SALONS.includes(id))));
}

function getUserName(user: UserRow): string {
  return (user.full_name ?? user.nom_complet ?? 'Sans nom').trim() || 'Sans nom';
}

function getUserStatus(user: UserRow): string {
  return (user.status ?? user.statut ?? 'non défini').trim() || 'non défini';
}

function getUserPhoneDisplay(user: UserRow): string {
  const val = user.phone ?? user['téléphone'];
  return typeof val === 'string' && val.trim() ? val.trim() : '—';
}

export default function AdminDashboard() {
  const router = useRouter();
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [activeTab, setActiveTab] = useState<'messages' | 'members' | 'salons' | 'settings'>('messages');

  const [messages, setMessages] = useState<GenericRow[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [salonFilter, setSalonFilter] = useState<string>('all');
  const [moderationText, setModerationText] = useState<string>('');
  const [memberSearch, setMemberSearch] = useState<string>('');
  const [passwordInputs, setPasswordInputs] = useState<Record<string, string>>({});

  const [newFullName, setNewFullName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newStatus, setNewStatus] = useState('actif');
  const [newExtraSalons, setNewExtraSalons] = useState<string[]>([]);

  const [announcement, setAnnouncement] = useState('');
  const [loading, setLoading] = useState(false);
  const [statusNotice, setStatusNotice] = useState('');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const saved = window.localStorage.getItem('chat_user');
    if (!isAdminUser(saved)) {
      setAuthorized(false);
      router.replace('/salon/general');
      return;
    }
    setAuthorized(true);
  }, [router]);

  const fetchAllMessages = useCallback(async () => {
    const { data, error } = await supabase.from('messages').select('*');
    if (error) {
      setStatusNotice(`Erreur chargement messages : ${error.message}`);
      return;
    }
    if (Array.isArray(data)) {
      setMessages([...(data as GenericRow[])].reverse());
    }
  }, []);

  const fetchAllUsers = useCallback(async () => {
    const { data, error } = await supabase.from('users').select('*');
    if (error) {
      setStatusNotice(`Erreur chargement membres : ${error.message}`);
      return;
    }
    if (Array.isArray(data)) {
      const list = [...(data as UserRow[])].sort((a, b) => {
        const da = a.created_at ?? a['créé_à'];
        const db = b.created_at ?? b['créé_à'];
        const ta = da ? new Date(String(da)).getTime() : 0;
        const tb = db ? new Date(String(db)).getTime() : 0;
        return tb - ta;
      });
      setUsers(list);
    }
  }, []);

  useEffect(() => {
    if (authorized) {
      void fetchAllMessages();
      void fetchAllUsers();
    }
  }, [authorized, fetchAllMessages, fetchAllUsers]);

  const handleSendModerationMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = moderationText.trim();
    if (!clean || loading) return;

    const targetSalon = salonFilter === 'all' ? 'general' : salonFilter;
    setLoading(true);
    setStatusNotice('');

    const sample = messages.length > 0 ? messages[0] : null;
    const senderCol = pickField(sample, SENDER_CANDIDATES) || 'expediteur';
    const textCol = pickField(sample, TEXT_CANDIDATES) || 'contenu';

    const { data, error } = await supabase
      .from('messages')
      .insert([
        {
          salon: targetSalon,
          [senderCol]: 'Eric MABOM',
          [textCol]: clean,
        },
      ])
      .select('*');

    setLoading(false);

    if (error) {
      setStatusNotice(`Erreur envoi message : ${error.message}`);
      return;
    }

    setModerationText('');
    if (Array.isArray(data) && data.length > 0) {
      setMessages((prev) => [...(data as GenericRow[]), ...prev]);
    } else {
      await fetchAllMessages();
    }
    setStatusNotice(`Message envoyé dans le salon [${targetSalon}].`);
  };

  const handleDeleteMessage = async (id: string) => {
    if (typeof window !== 'undefined' && !window.confirm('Supprimer ce message ?')) {
      return;
    }
    const { error } = await supabase.from('messages').delete().eq('id', id);
    if (error) {
      setStatusNotice(`Erreur suppression message : ${error.message}`);
      return;
    }
    setMessages((prev) => prev.filter((m) => String(m.id) !== id));
    setStatusNotice('Message supprimé.');
  };

  const handlePurgeOldMessages = async () => {
    const thirtyDaysAgoMs = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const oldMessages = messages.filter((msg) => {
      const dCol = pickField(msg, DATE_CANDIDATES);
      if (!dCol || !msg[dCol]) return false;
      const t = new Date(String(msg[dCol])).getTime();
      return !Number.isNaN(t) && t < thirtyDaysAgoMs;
    });

    if (oldMessages.length === 0) {
      setStatusNotice('Aucun message de plus de 30 jours trouvé.');
      return;
    }

    if (
      typeof window !== 'undefined' &&
      !window.confirm(
        `Supprimer définitivement ${oldMessages.length} message(s) de plus de 30 jours ?`
      )
    ) {
      return;
    }

    setLoading(true);
    const idsToDelete = oldMessages
      .map((m) => m.id)
      .filter((id): id is string | number => id !== undefined && id !== null);

    let deletedCount = 0;
    if (idsToDelete.length > 0) {
      const { error } = await supabase.from('messages').delete().in('id', idsToDelete);
      if (error) {
        setLoading(false);
        setStatusNotice(`Erreur purge messages : ${error.message}`);
        return;
      }
      deletedCount = idsToDelete.length;
    }

    setLoading(false);
    setStatusNotice(`${deletedCount} ancien(s) message(s) (> 30 jours) supprimé(s).`);
    await fetchAllMessages();
  };

  const handleCreateMember = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newFullName.trim();
    if (!cleanName) {
      setStatusNotice('Saisissez le nom complet du membre.');
      return;
    }
    setLoading(true);
    setStatusNotice('');

    const extraList = Array.from(
      new Set(newExtraSalons.filter((id) => !DEFAULT_SALONS.includes(id)))
    );
    const allAllowedSalons = Array.from(new Set([...DEFAULT_SALONS, ...extraList]));
    const cleanPhone = newPhone.trim() || null;
    const cleanPass = newPassword.trim() || '1234';

    const payload: Record<string, unknown> = {
      full_name: cleanName,
      password: cleanPass,
      status: newStatus,
      allowed_salons: allAllowedSalons,
      salons: allAllowedSalons,
    };
    if (cleanPhone) {
      payload.phone = cleanPhone;
    }

    const { error } = await supabase.from('users').insert([payload]);

    setLoading(false);

    if (error) {
      setStatusNotice(`Erreur ajout membre : ${error.message}`);
      return;
    }

    setNewFullName('');
    setNewPhone('');
    setNewPassword('');
    setNewStatus('actif');
    setNewExtraSalons([]);
    setStatusNotice(`Membre "${cleanName}" ajouté.`);
    await fetchAllUsers();
  };

  const handleValidateMember = async (user: UserRow) => {
    const { error } = await supabase
      .from('users')
      .update({ status: 'actif' })
      .eq('id', user.id);

    if (error) {
      setStatusNotice(`Erreur validation membre : ${error.message}`);
      return;
    }
    setStatusNotice(`Membre "${getUserName(user)}" validé (statut : actif).`);
    await fetchAllUsers();
  };

  const handleToggleMemberStatus = async (user: UserRow) => {
    const current = getUserStatus(user).toLowerCase();
    const nextStatus = current === 'actif' ? 'suspendu' : 'actif';
    const { error } = await supabase
      .from('users')
      .update({ status: nextStatus })
      .eq('id', user.id);

    if (error) {
      setStatusNotice(`Erreur statut : ${error.message}`);
      return;
    }
    setStatusNotice(`Statut de ${getUserName(user)} : ${nextStatus}.`);
    await fetchAllUsers();
  };

  const handleChangeMemberPassword = async (user: UserRow) => {
    const nextPass = (passwordInputs[user.id] ?? '').trim();
    if (!nextPass) {
      setStatusNotice(`Saisissez un nouveau mot de passe pour ${getUserName(user)}.`);
      return;
    }

    const { error } = await supabase
      .from('users')
      .update({ password: nextPass })
      .eq('id', user.id);

    if (error) {
      setStatusNotice(`Erreur changement mot de passe : ${error.message}`);
      return;
    }

    setPasswordInputs((prev) => ({ ...prev, [user.id]: '' }));
    setStatusNotice(`Mot de passe mis à jour pour ${getUserName(user)}.`);
    await fetchAllUsers();
  };

  const handleToggleExtraSalonForMember = (userId: string, salonId: string) => {
    if (DEFAULT_SALONS.includes(salonId)) return;
    setUsers((prev) =>
      prev.map((u) => {
        if (u.id !== userId) return u;
        const currentExtra = getExtraAllowedSalons(u);
        const updatedExtra = currentExtra.includes(salonId)
          ? currentExtra.filter((s) => s !== salonId)
          : [...currentExtra, salonId];
        const nextAll = Array.from(new Set([...DEFAULT_SALONS, ...updatedExtra]));
        return {
          ...u,
          allowed_salons: nextAll,
          salons: nextAll,
        };
      })
    );
  };

  const handleSetAllExtraSalonsForMember = (userId: string, selectAll: boolean) => {
    const allExtraIds = EXTRA_SALONS.map((s) => s.id);
    const nextAll = selectAll
      ? Array.from(new Set([...DEFAULT_SALONS, ...allExtraIds]))
      : [...DEFAULT_SALONS];
    setUsers((prev) =>
      prev.map((u) => {
        if (u.id !== userId) return u;
        return {
          ...u,
          allowed_salons: nextAll,
          salons: nextAll,
        };
      })
    );
  };

  const handleSaveMemberSalons = async (user: UserRow) => {
    const extraList = getExtraAllowedSalons(user);
    const allAllowedSalons = Array.from(new Set([...DEFAULT_SALONS, ...extraList]));
    const { error } = await supabase
      .from('users')
      .update({
        allowed_salons: allAllowedSalons,
        salons: allAllowedSalons,
      })
      .eq('id', user.id);

    if (error) {
      setStatusNotice(`Erreur mise à jour salons : ${error.message}`);
      return;
    }
    setStatusNotice(`Salons validés pour ${getUserName(user)}.`);
    await fetchAllUsers();
  };

  const handleDeleteMember = async (user: UserRow) => {
    const uName = getUserName(user);
    if (isAdminUser(uName)) {
      setStatusNotice("Impossible de supprimer le compte d'Eric MABOM.");
      return;
    }
    if (
      typeof window !== 'undefined' &&
      !window.confirm(`Supprimer définitivement le membre "${uName}" ?`)
    ) {
      return;
    }
    const { error } = await supabase.from('users').delete().eq('id', user.id);
    if (error) {
      setStatusNotice(`Erreur suppression membre : ${error.message}`);
      return;
    }
    setStatusNotice(`Membre "${uName}" supprimé.`);
    await fetchAllUsers();
  };

  const handleSendBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = announcement.trim();
    if (!clean || loading) return;

    setLoading(true);
    setStatusNotice('');

    const sample = messages.length > 0 ? messages[0] : null;
    const senderCol = pickField(sample, SENDER_CANDIDATES) || 'expediteur';
    const textCol = pickField(sample, TEXT_CANDIDATES) || 'contenu';

    try {
      for (const salon of SALONS) {
        const { error } = await supabase.from('messages').insert([
          {
            salon: salon.id,
            [senderCol]: 'Eric MABOM',
            [textCol]: `📢 ANNONCE : ${clean}`,
          },
        ]);
        if (error) {
          setStatusNotice(`Erreur sur ${salon.name} : ${error.message}`);
          setLoading(false);
          return;
        }
      }
      setAnnouncement('');
      setStatusNotice('Annonce diffusée dans tous les salons de nkeuya-tchat.');
      await fetchAllMessages();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erreur inconnue';
      setStatusNotice(`Erreur diffusion : ${msg}`);
    } finally {
      setLoading(false);
    }
  };

  if (authorized !== true) {
    return null;
  }

  const filteredMessages =
    salonFilter === 'all'
      ? messages
      : messages.filter((m) => String(m.salon || '') === salonFilter);

  const normalizedSearch = memberSearch.trim().toLowerCase();
  const filteredUsers = normalizedSearch
    ? users.filter((u) => {
        const nameMatch = getUserName(u).toLowerCase().includes(normalizedSearch);
        const phoneMatch = getUserPhoneDisplay(u).toLowerCase().includes(normalizedSearch);
        const statusMatch = getUserStatus(u).toLowerCase().includes(normalizedSearch);
        return nameMatch || phoneMatch || statusMatch;
      })
    : users;

  const selectedSalonLabel =
    salonFilter === 'all'
      ? 'Général (par défaut)'
      : SALONS.find((s) => s.id === salonFilter)?.name ?? salonFilter;

  return (
    <div className="flex flex-col md:flex-row min-h-screen bg-[#f0f2f5]">
      <aside className="w-full md:w-64 bg-[#0284c7] text-white flex flex-col shadow-lg shrink-0">
        <div className="p-5 border-b border-white/20">
          <h1 className="text-lg font-bold">🛠️ Administration</h1>
          <p className="text-xs text-white/80">nkeuya-tchat — Eric MABOM</p>
        </div>
        <nav className="flex-1 p-4 space-y-2">
          <button
            type="button"
            onClick={() => setActiveTab('messages')}
            className={`w-full text-left px-4 py-2.5 rounded-lg text-sm font-semibold transition cursor-pointer ${
              activeTab === 'messages' ? 'bg-white/20 shadow' : 'hover:bg-white/10'
            }`}
          >
            💬 Modération ({messages.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('members')}
            className={`w-full text-left px-4 py-2.5 rounded-lg text-sm font-semibold transition cursor-pointer ${
              activeTab === 'members' ? 'bg-white/20 shadow' : 'hover:bg-white/10'
            }`}
          >
            👥 Membres ({users.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('salons')}
            className={`w-full text-left px-4 py-2.5 rounded-lg text-sm font-semibold transition cursor-pointer ${
              activeTab === 'salons' ? 'bg-white/20 shadow' : 'hover:bg-white/10'
            }`}
          >
            🏛️ Salons ({SALONS.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`w-full text-left px-4 py-2.5 rounded-lg text-sm font-semibold transition cursor-pointer ${
              activeTab === 'settings' ? 'bg-white/20 shadow' : 'hover:bg-white/10'
            }`}
          >
            📢 Annonces globales
          </button>
        </nav>
        <div className="p-4 border-t border-white/20">
          <button
            type="button"
            onClick={() => router.push('/salon/general')}
            className="w-full bg-white/20 hover:bg-white/30 text-white py-2 rounded-lg text-xs font-bold transition cursor-pointer"
          >
            ← Retour aux salons
          </button>
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto p-4 md:p-6 space-y-5">
        {statusNotice && (
          <div className="bg-white border border-sky-300 text-gray-800 text-xs font-medium px-4 py-3 rounded-xl shadow-sm">
            {statusNotice}
          </div>
        )}

        {activeTab === 'messages' && (
          <div className="bg-white rounded-xl shadow p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <h2 className="text-base font-bold text-gray-800">
                🛡️ Modération des messages
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void fetchAllMessages()}
                  className="border border-gray-300 hover:bg-gray-50 rounded-lg px-3 py-1.5 text-xs font-semibold text-gray-700 cursor-pointer"
                >
                  🔄 Rafraîchir
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void handlePurgeOldMessages()}
                  className="border border-amber-300 bg-amber-50 hover:bg-amber-100 rounded-lg px-3 py-1.5 text-xs font-semibold text-amber-800 cursor-pointer"
                >
                  🧹 Purger &gt; 30j
                </button>
                <select
                  value={salonFilter}
                  onChange={(e) => setSalonFilter(e.target.value)}
                  className="border border-gray-300 rounded-lg px-3 py-1.5 text-xs bg-white"
                >
                  <option value="all">Tous les salons</option>
                  {SALONS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.icon} {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <form
              onSubmit={handleSendModerationMessage}
              className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 bg-gray-50 border border-gray-200 rounded-xl p-3"
            >
              <input
                type="text"
                value={moderationText}
                onChange={(e) => setModerationText(e.target.value)}
                placeholder={`Écrire un message dans ${selectedSalonLabel}...`}
                className="flex-1 bg-white border border-gray-300 rounded-lg px-3.5 py-2 text-xs focus:outline-none focus:border-[#0284c7]"
              />
              <button
                type="submit"
                disabled={loading || !moderationText.trim()}
                className="bg-[#0284c7] hover:bg-[#0369a1] disabled:opacity-50 text-white px-4 py-2 rounded-lg text-xs font-bold cursor-pointer shrink-0"
              >
                Envoyer
              </button>
            </form>

            <div className="divide-y divide-gray-200 max-h-[65vh] overflow-y-auto">
              {filteredMessages.length === 0 ? (
                <p className="text-center text-gray-400 py-8 text-sm">
                  Aucun message trouvé.
                </p>
              ) : (
                filteredMessages.map((msg, idx) => {
                  const sCol = pickField(msg, SENDER_CANDIDATES);
                  const tCol = pickField(msg, TEXT_CANDIDATES);
                  const dCol = pickField(msg, DATE_CANDIDATES);
                  const author = sCol ? String(msg[sCol] || 'Membre') : 'Membre';
                  const body = tCol ? String(msg[tCol] || '') : '';
                  const dateVal = dCol && msg[dCol] ? String(msg[dCol]) : '';

                  return (
                    <div
                      key={typeof msg.id === 'string' ? msg.id : String(idx)}
                      className="py-3 flex items-start justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-[#0284c7]">
                            [{String(msg.salon || 'general')}]
                          </span>
                          <span className="text-xs font-semibold text-gray-700">
                            {author}
                          </span>
                          {dateVal && (
                            <span className="text-[10px] text-gray-400">
                              {new Date(dateVal).toLocaleString()}
                            </span>
                          )}
                        </div>
                        <p className="text-sm text-gray-900 mt-1 whitespace-pre-wrap break-words">
                          {body}
                        </p>
                      </div>
                      {typeof msg.id === 'string' && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteMessage(msg.id as string)}
                          className="bg-red-100 text-red-600 hover:bg-red-200 px-3 py-1.5 rounded text-xs font-bold transition shrink-0 cursor-pointer"
                        >
                          🗑️ Supprimer
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {activeTab === 'members' && (
          <div className="space-y-5">
            <form
              onSubmit={handleCreateMember}
              className="bg-white rounded-xl shadow p-5 space-y-3"
            >
              <h2 className="text-base font-bold text-gray-800 border-b pb-2">
                ➕ Ajouter un membre
              </h2>
              <p className="text-[11px] text-gray-500">
                Par défaut : 💬 Général et 📸 Photos familiales. Ajoutez ici les salons supplémentaires :
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  placeholder="Nom complet"
                  value={newFullName}
                  onChange={(e) => setNewFullName(e.target.value)}
                  className="border border-gray-300 rounded-lg px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  placeholder="Téléphone"
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  className="border border-gray-300 rounded-lg px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  placeholder="Mot de passe"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="border border-gray-300 rounded-lg px-3 py-2 text-xs"
                />
                <select
                  value={newStatus}
                  onChange={(e) => setNewStatus(e.target.value)}
                  className="border border-gray-300 rounded-lg px-3 py-2 text-xs bg-white"
                >
                  <option value="actif">Actif</option>
                  <option value="en_attente">En attente</option>
                  <option value="suspendu">Suspendu</option>
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {EXTRA_SALONS.map((s) => {
                  const active = newExtraSalons.includes(s.id);
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() =>
                        setNewExtraSalons((prev) =>
                          active ? prev.filter((x) => x !== s.id) : [...prev, s.id]
                        )
                      }
                      className={`px-2.5 py-1 rounded-full text-[11px] border cursor-pointer ${
                        active
                          ? 'bg-sky-100 border-[#0284c7] text-[#0284c7] font-semibold'
                          : 'bg-gray-50 border-gray-200 text-gray-600'
                      }`}
                    >
                      {s.icon} {s.name}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setNewExtraSalons(EXTRA_SALONS.map((s) => s.id))}
                  className="px-2 py-0.5 rounded text-[10px] bg-gray-100 hover:bg-gray-200 text-gray-700 font-medium cursor-pointer"
                >
                  Tout cocher
                </button>
                <button
                  type="button"
                  onClick={() => setNewExtraSalons([])}
                  className="px-2 py-0.5 rounded text-[10px] bg-gray-100 hover:bg-gray-200 text-gray-700 font-medium cursor-pointer"
                >
                  Tout décocher
                </button>
              </div>
              <button
                type="submit"
                disabled={loading}
                className="bg-[#0284c7] hover:bg-[#0369a1] text-white px-4 py-2 rounded-lg text-xs font-bold cursor-pointer"
              >
                {loading ? 'Enregistrement...' : 'Ajouter le membre'}
              </button>
            </form>

            <div className="bg-white rounded-xl shadow p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                <h2 className="text-base font-bold text-gray-800">
                  👥 Membres enregistrés ({filteredUsers.length}/{users.length})
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    placeholder="Rechercher nom, tél, statut..."
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    className="border border-gray-300 rounded-lg px-3 py-1.5 text-xs bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => void fetchAllUsers()}
                    className="border border-gray-300 hover:bg-gray-50 rounded-lg px-3 py-1.5 text-xs font-semibold text-gray-700 cursor-pointer"
                  >
                    🔄 Rafraîchir
                  </button>
                </div>
              </div>
              <div className="space-y-3">
                {filteredUsers.map((u) => {
                  const extraAllowed = getExtraAllowedSalons(u);
                  const currentStatut = getUserStatus(u);
                  const isActive = currentStatut.toLowerCase() === 'actif';
                  const uName = getUserName(u);
                  return (
                    <div
                      key={u.id}
                      className="border border-gray-200 rounded-xl p-3.5 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-bold text-sm text-gray-900">{uName}</p>
                          <p className="text-xs text-gray-500">
                            Tél : {getUserPhoneDisplay(u)} · Statut :{' '}
                            <span
                              className={
                                isActive
                                  ? 'text-emerald-600 font-semibold'
                                  : 'text-amber-600 font-semibold'
                              }
                            >
                              {currentStatut}
                            </span>
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {!isActive && (
                            <button
                              type="button"
                              onClick={() => void handleValidateMember(u)}
                              className="px-2.5 py-1 rounded bg-emerald-100 hover:bg-emerald-200 text-emerald-800 text-xs font-semibold cursor-pointer"
                            >
                              ✓ Valider
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleToggleMemberStatus(u)}
                            className="px-2.5 py-1 rounded bg-gray-100 hover:bg-gray-200 text-xs font-semibold cursor-pointer"
                          >
                            {isActive ? 'Suspendre' : 'Activer'}
                          </button>
                          {!isAdminUser(uName) && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteMember(u)}
                              className="px-2.5 py-1 rounded bg-red-100 hover:bg-red-200 text-red-700 text-xs font-semibold cursor-pointer"
                            >
                              Supprimer
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-gray-100">
                        <input
                          type="text"
                          placeholder="Nouveau mot de passe"
                          value={passwordInputs[u.id] ?? ''}
                          onChange={(e) =>
                            setPasswordInputs((prev) => ({
                              ...prev,
                              [u.id]: e.target.value,
                            }))
                          }
                          className="border border-gray-300 rounded px-2.5 py-1 text-xs bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => void handleChangeMemberPassword(u)}
                          className="px-2.5 py-1 rounded bg-sky-100 hover:bg-sky-200 text-[#0284c7] text-xs font-semibold cursor-pointer"
                        >
                          🔑 Changer mot de passe
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-gray-100">
                        <span className="text-[10px] text-gray-500 font-medium mr-1">
                          Par défaut : 💬 Général, 📸 Photos familiales +
                        </span>
                        {EXTRA_SALONS.map((s) => {
                          const has = extraAllowed.includes(s.id);
                          return (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => handleToggleExtraSalonForMember(u.id, s.id)}
                              className={`px-2 py-0.5 rounded-full text-[10px] border cursor-pointer ${
                                has
                                  ? 'bg-sky-50 border-[#0284c7] text-[#0284c7] font-medium'
                                  : 'bg-gray-50 border-gray-200 text-gray-400'
                              }`}
                            >
                              {s.icon} {s.name}
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          onClick={() => handleSetAllExtraSalonsForMember(u.id, true)}
                          className="px-2 py-0.5 rounded text-[10px] bg-gray-100 hover:bg-gray-200 text-gray-700 font-medium cursor-pointer"
                        >
                          Tout cocher
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSetAllExtraSalonsForMember(u.id, false)}
                          className="px-2 py-0.5 rounded text-[10px] bg-gray-100 hover:bg-gray-200 text-gray-700 font-medium cursor-pointer"
                        >
                          Tout décocher
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveMemberSalons(u)}
                          className="px-2.5 py-0.5 rounded bg-[#0284c7] hover:bg-[#0369a1] text-white text-[10px] font-bold cursor-pointer"
                        >
                          Enregistrer salons
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'salons' && (
          <div className="bg-white rounded-xl shadow p-5 space-y-3">
            <h2 className="text-base font-bold text-gray-800 border-b pb-2">
              🏛️ Salons de nkeuya-tchat
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {SALONS.map((salon) => {
                const count = messages.filter(
                  (m) => String(m.salon || '') === salon.id
                ).length;
                return (
                  <div
                    key={salon.id}
                    className="border border-gray-200 rounded-xl p-3.5 flex items-center justify-between"
                  >
                    <div>
                      <p className="font-bold text-sm text-gray-800">
                        {salon.icon} {salon.name}
                      </p>
                      <p className="text-xs text-gray-500">ID : {salon.id}</p>
                    </div>
                    <span className="text-xs font-bold bg-sky-50 text-[#0284c7] px-2.5 py-1 rounded-full">
                      {count} msg
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {activeTab === 'settings' && (
          <form
            onSubmit={handleSendBroadcast}
            className="bg-white rounded-xl shadow p-5 space-y-3"
          >
            <h2 className="text-base font-bold text-gray-800 border-b pb-2">
              📢 Diffuser une annonce globale
            </h2>
            <textarea
              rows={4}
              value={announcement}
              onChange={(e) => setAnnouncement(e.target.value)}
              placeholder="Écrire une annonce à publier dans tous les salons..."
              className="w-full border border-gray-300 rounded-lg p-3 text-sm focus:outline-none focus:border-[#0284c7]"
            />
            <button
              type="submit"
              disabled={loading || !announcement.trim()}
              className="bg-[#0284c7] hover:bg-[#0369a1] disabled:opacity-50 text-white px-4 py-2 rounded-lg text-xs font-bold cursor-pointer"
            >
              {loading ? 'Diffusion...' : 'Diffuser dans tous les salons'}
            </button>
          </form>
        )}
      </main>
    </div>
  );
}