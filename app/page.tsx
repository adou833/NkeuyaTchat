'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../lib/supabase';

const DEFAULT_SALONS = ['general', 'photos-familiales'];
const ALL_SALONS = [
  'general',
  'photos-familiales',
  'femmes',
  'hommes',
  'filles',
  'garcons',
  'petits-fils-et-filles',
];

type UserRecord = Record<string, unknown>;

function readField(row: UserRecord, keys: string[]): string {
  for (const k of keys) {
    if (k in row && row[k] !== null && row[k] !== undefined) {
      return String(row[k]).trim();
    }
  }
  const lowerMap = new Map<string, unknown>();
  for (const [key, val] of Object.entries(row)) {
    lowerMap.set(key.toLowerCase().trim(), val);
  }
  for (const k of keys) {
    const found = lowerMap.get(k.toLowerCase().trim());
    if (found !== null && found !== undefined) {
      return String(found).trim();
    }
  }
  return '';
}

function parseSalonArray(raw: unknown): string[] {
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
        // repli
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

export default function HomePage() {
  const router = useRouter();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = fullName.trim();
    const cleanPass = password.trim();

    if (!cleanName || !cleanPass) {
      setErrorMsg('Veuillez saisir votre prénom / nom et votre mot de passe.');
      return;
    }

    setLoading(true);
    setErrorMsg('');
    setNotice('');

    try {
      const { data, error } = await supabase.from('users').select('*');

      if (error) {
        setErrorMsg(`Erreur de connexion : ${error.message}`);
        return;
      }

      const rows = Array.isArray(data) ? (data as UserRecord[]) : [];
      const targetLower = cleanName.toLowerCase().replace(/\s+/g, ' ');

      const matched = rows.find((row) => {
        const rowName = readField(row, ['nom_complet', 'full_name', 'nom', 'name'])
          .toLowerCase()
          .replace(/\s+/g, ' ');
        return rowName === targetLower;
      });

      if (!matched) {
        setErrorMsg("Aucun compte trouvé à ce nom. Veuillez d'abord créer votre compte.");
        return;
      }

      const rowStatus = readField(matched, ['statut', 'status']).toLowerCase();
      if (rowStatus === 'suspendu' || rowStatus === 'suspended' || rowStatus === 'bloqué') {
        setErrorMsg("Votre compte est suspendu. Contactez l'administrateur.");
        return;
      }

      if (rowStatus === 'en_attente' || rowStatus === 'pending' || rowStatus === 'en attente') {
        setErrorMsg("Votre demande d'accès est en attente de validation par l'administrateur.");
        return;
      }

      const storedPassword = readField(matched, [
        'mot de passe',
        'mot_de_passe',
        'password',
        'mdp',
      ]);
      if (storedPassword && storedPassword !== cleanPass) {
        setErrorMsg('Mot de passe incorrect.');
        return;
      }

      const displayName =
        readField(matched, ['nom_complet', 'full_name', 'nom', 'name']) || cleanName;
      const isEricAdmin = displayName.toLowerCase().replace(/\s+/g, ' ') === 'eric mabom';

      const extraSalons = parseSalonArray(
        matched['salons_autorisés'] ?? matched.allowed_salons ?? matched.salons
      ).filter((id) => !DEFAULT_SALONS.includes(id));

      const allowedSalons = isEricAdmin
        ? ALL_SALONS
        : Array.from(new Set([...DEFAULT_SALONS, ...extraSalons]));

      if (typeof window !== 'undefined') {
        window.localStorage.setItem('chat_user', displayName);
        window.localStorage.setItem('nkeuya_user', displayName);
        window.localStorage.setItem('allowed_salons', JSON.stringify(allowedSalons));
      }

      router.push('/salon/general');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erreur inconnue';
      setErrorMsg(`Erreur : ${msg}`);
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = fullName.trim();
    const cleanPhone = phone.trim();
    const cleanPass = password.trim();

    if (!cleanName || !cleanPass) {
      setErrorMsg('Veuillez saisir votre prénom / nom et un mot de passe.');
      return;
    }

    setLoading(true);
    setErrorMsg('');
    setNotice('');

    try {
      const { data: existingRows, error: readErr } = await supabase.from('users').select('*');
      if (readErr) {
        setErrorMsg(`Erreur vérification compte : ${readErr.message}`);
        return;
      }

      const list = Array.isArray(existingRows) ? (existingRows as UserRecord[]) : [];
      const targetLower = cleanName.toLowerCase().replace(/\s+/g, ' ');
      const alreadyExists = list.some((row) => {
        const rowName = readField(row, ['nom_complet', 'full_name', 'nom', 'name'])
          .toLowerCase()
          .replace(/\s+/g, ' ');
        return rowName === targetLower;
      });

      if (alreadyExists) {
        setErrorMsg('Un compte existe déjà avec ce nom.');
        return;
      }

      const sampleRow = list[0];
      const detectedPassCol = sampleRow
        ? readField(sampleRow, ['mot de passe', 'mot_de_passe', 'password', 'mdp']) !== '' ||
          Object.keys(sampleRow).some((k) =>
            ['mot de passe', 'mot_de_passe', 'password', 'mdp'].includes(k.toLowerCase().trim())
          )
          ? Object.keys(sampleRow).find((k) =>
              ['mot de passe', 'mot_de_passe', 'password', 'mdp'].includes(k.toLowerCase().trim())
            )
          : undefined
        : undefined;

      const passCandidates = Array.from(
        new Set([
          ...(detectedPassCol ? [detectedPassCol] : []),
          'mot de passe',
          'mot_de_passe',
          'password',
        ])
      );

      let insertErr: { message: string } | null = null;
      let inserted = false;

      for (const passCol of passCandidates) {
        const payload: Record<string, unknown> = {
          nom_complet: cleanName,
          téléphone: cleanPhone || null,
          [passCol]: cleanPass,
          statut: 'en_attente',
          salons_autorisés: [],
        };

        const res1 = await supabase.from('users').insert([payload]);
        if (!res1.error) {
          inserted = true;
          insertErr = null;
          break;
        }
        insertErr = res1.error;

        const minimalPayload: Record<string, unknown> = {
          nom_complet: cleanName,
          [passCol]: cleanPass,
          statut: 'en_attente',
        };
        const res2 = await supabase.from('users').insert([minimalPayload]);
        if (!res2.error) {
          inserted = true;
          insertErr = null;
          break;
        }
        insertErr = res2.error;
      }

      if (!inserted) {
        const withoutPassPayload: Record<string, unknown> = {
          nom_complet: cleanName,
          statut: 'en_attente',
        };
        const res3 = await supabase.from('users').insert([withoutPassPayload]);
        if (!res3.error) {
          inserted = true;
          insertErr = null;
        } else {
          insertErr = res3.error;
        }
      }

      if (!inserted || insertErr) {
        setErrorMsg(`Erreur demande d'accès : ${insertErr?.message ?? 'Insertion impossible'}`);
        return;
      }

      setFullName('');
      setPhone('');
      setPassword('');
      setMode('login');
      setNotice(
        "Demande d'accès envoyée. Vous pourrez vous connecter dès validation par l'administrateur."
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erreur inconnue';
      setErrorMsg(`Erreur : ${msg}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="h-[100dvh] w-screen flex justify-center items-center bg-[#dadbd4] overflow-hidden select-none">
      <div className="w-full h-full sm:max-w-md sm:h-[92vh] sm:rounded-3xl sm:shadow-2xl flex flex-col bg-white overflow-hidden border border-gray-300">
        <div className="bg-[#0284c7] text-white px-4 py-3.5 text-center shrink-0">
          <h1 className="text-lg font-bold tracking-tight">nkeuya-tchat</h1>
        </div>

        <div className="flex-1 overflow-y-auto p-6 flex flex-col justify-center space-y-4 select-text">
          <div className="grid grid-cols-2 gap-1.5 bg-gray-100 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setErrorMsg('');
                setNotice('');
              }}
              className={`py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                mode === 'login'
                  ? 'bg-[#0284c7] text-white shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              Connexion
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setErrorMsg('');
                setNotice('');
              }}
              className={`py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                mode === 'register'
                  ? 'bg-[#0284c7] text-white shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              Demande d&apos;accès
            </button>
          </div>

          {notice && (
            <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs p-3 rounded-xl font-medium">
              {notice}
            </div>
          )}

          {errorMsg && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-xs p-3 rounded-xl font-medium">
              {errorMsg}
            </div>
          )}

          <form
            onSubmit={mode === 'login' ? handleLogin : handleRegister}
            className="space-y-3.5"
          >
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Prénom / Nom
              </label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Ex. Jean Michel MABOM"
                className="w-full border border-gray-300 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#0284c7]"
              />
            </div>

            {mode === 'register' && (
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Téléphone
                </label>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="Numéro de téléphone"
                  className="w-full border border-gray-300 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#0284c7]"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Mot de passe
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Votre mot de passe"
                className="w-full border border-gray-300 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#0284c7]"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#0284c7] hover:bg-[#0369a1] text-white py-2.5 rounded-xl text-sm font-bold transition disabled:opacity-50 cursor-pointer"
            >
              {loading
                ? 'Traitement...'
                : mode === 'login'
                ? 'Se connecter'
                : "Envoyer la demande d'accès"}
            </button>
          </form>
        </div>
      </div>
    </main>
  );
}