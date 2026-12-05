"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";

export type CallPhase = "idle" | "outgoing" | "incoming" | "connected";

export interface IncomingCallOffer {
  callId: string;
  fromUser: string;
  salonId: string;
  offer: RTCSessionDescriptionInit;
  isGroupInvite?: boolean;
  participants?: string[];
}

interface SignalPayload {
  type:
    | "call-invite"
    | "call-offer"
    | "call-answer"
    | "ice-candidate"
    | "call-reject"
    | "call-hangup";
  callId: string;
  fromUser: string;
  targetUser: string;
  salonId: string;
  offer?: RTCSessionDescriptionInit;
  answer?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  isGroupInvite?: boolean;
  participants?: string[];
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};

function normalizeId(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

export function useAudioCall(currentUser: string, salonId: string) {
  const [callPhase, setCallPhase] = useState<CallPhase>("idle");
  const [activeCallId, setActiveCallId] = useState<string | null>(null);
  const [remotePeers, setRemotePeers] = useState<string[]>([]);
  const [incomingCall, setIncomingCall] = useState<IncomingCallOffer | null>(null);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [callError, setCallError] = useState<string>("");
  const [callDurationSec, setCallDurationSec] = useState<number>(0);

  const localStreamRef = useRef<MediaStream | null>(null);
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const remoteAudioElsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const ringAudioCtxRef = useRef<AudioContext | null>(null);
  const signalChannelRef = useRef<RealtimeChannel | null>(null);
  const channelSubscribedRef = useRef<boolean>(false);
  const callPhaseRef = useRef<CallPhase>("idle");
  const activeCallIdRef = useRef<string | null>(null);
  const remotePeersRef = useRef<string[]>([]);
  const incomingCallRef = useRef<IncomingCallOffer | null>(null);
  const pendingIceCandidatesRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());

  useEffect(() => {
    callPhaseRef.current = callPhase;
  }, [callPhase]);

  useEffect(() => {
    activeCallIdRef.current = activeCallId;
  }, [activeCallId]);

  useEffect(() => {
    remotePeersRef.current = remotePeers;
  }, [remotePeers]);

  useEffect(() => {
    incomingCallRef.current = incomingCall;
  }, [incomingCall]);

  const stopRingtone = useCallback(() => {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      try {
        navigator.vibrate(0);
      } catch {
        // Ignorer
      }
    }
  }, []);

  const playRingtonePulse = useCallback(() => {
    if (typeof window === "undefined") return;
    try {
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        try {
          navigator.vibrate([220, 120, 220]);
        } catch {
          // Ignorer si non supporté
        }
      }

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      if (!ringAudioCtxRef.current || ringAudioCtxRef.current.state === "closed") {
        ringAudioCtxRef.current = new AudioCtx();
      }
      const ctx = ringAudioCtxRef.current;
      if (ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }

      const now = ctx.currentTime + 0.02;
      const makeBeep = (startOffset: number, freq: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(0.001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(0.28, now + startOffset + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + 0.34);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + 0.36);
      };

      makeBeep(0, 784);
      makeBeep(0.38, 988);
    } catch {
      // Ignorer si bloqué par le navigateur
    }
  }, []);

  // Enregistrement du Service Worker pour les alertes d'appel entrant
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    void navigator.serviceWorker.register("/sw.js").catch(() => {
      // Ignorer si non supporte
    });
  }, []);

  // Notification navigateur a l'arrivee d'un appel entrant
  useEffect(() => {
    if (callPhase !== "incoming" || !incomingCall || typeof window === "undefined") return;
    if (!("Notification" in window)) return;

    const triggerCallNotification = () => {
      const title = incomingCall.isGroupInvite
        ? `Appel de groupe — ${incomingCall.fromUser}`
        : `Appel entrant — ${incomingCall.fromUser}`;
      const body = `Salon : ${incomingCall.salonId || "Général"} — Ouvrir NkeuyaTchat pour répondre`;

      if (navigator.serviceWorker && navigator.serviceWorker.controller) {
        void navigator.serviceWorker.ready
          .then((reg) =>
            reg.showNotification(title, {
              body,
              tag: `nkeuya-call-${incomingCall.callId}`,
              requireInteraction: true,
            })
          )
          .catch(() => {
            try {
              new Notification(title, { body });
            } catch {
              // Ignorer
            }
          });
      } else {
        try {
          new Notification(title, { body });
        } catch {
          // Ignorer
        }
      }
    };

    if (Notification.permission === "granted") {
      triggerCallNotification();
    } else if (Notification.permission === "default") {
      void Notification.requestPermission()
        .then((perm) => {
          if (perm === "granted") {
            triggerCallNotification();
          }
        })
        .catch(() => {
          // Ignorer
        });
    }
  }, [callPhase, incomingCall]);

  // Sonnerie répétée tant qu'un appel entrant est affiché
  useEffect(() => {
    if (callPhase !== "incoming" || !incomingCall || typeof window === "undefined") {
      stopRingtone();
      return;
    }
    playRingtonePulse();
    const intervalId = window.setInterval(() => {
      playRingtonePulse();
    }, 2000);
    return () => {
      window.clearInterval(intervalId);
      stopRingtone();
    };
  }, [callPhase, incomingCall, playRingtonePulse, stopRingtone]);

  const flushPendingCandidates = useCallback(async (key: string, pc: RTCPeerConnection) => {
    if (!pc.remoteDescription) return;
    const queued = pendingIceCandidatesRef.current.get(key);
    if (!queued || queued.length === 0) return;
    pendingIceCandidatesRef.current.delete(key);
    for (const cand of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // Ignorer candidat ICE invalide
      }
    }
  }, []);

  const attachRemoteAudio = useCallback((peerName: string, stream: MediaStream) => {
    const key = normalizeId(peerName);
    let audioEl = remoteAudioElsRef.current.get(key);
    if (!audioEl && typeof document !== "undefined") {
      audioEl = document.createElement("audio");
      audioEl.autoplay = true;
      audioEl.setAttribute("playsinline", "");
      remoteAudioElsRef.current.set(key, audioEl);
    }
    if (audioEl) {
      audioEl.srcObject = stream;
      void audioEl.play().catch(() => {
        // Ignorer si l'autoplay est bloqué avant interaction
      });
    }
  }, []);

  const cleanupPeer = useCallback((peerName: string) => {
    const key = normalizeId(peerName);
    const pc = peerConnectionsRef.current.get(key);
    if (pc) {
      try {
        pc.close();
      } catch {
        // Ignorer erreur de fermeture
      }
      peerConnectionsRef.current.delete(key);
    }
    const audioEl = remoteAudioElsRef.current.get(key);
    if (audioEl) {
      audioEl.srcObject = null;
      try { audioEl.remove(); } catch { /* ignorer */ }
      remoteAudioElsRef.current.delete(key);
    }
    pendingIceCandidatesRef.current.delete(key);
    setRemotePeers((prev) => prev.filter((p) => normalizeId(p) !== key));
  }, []);

  const cleanupAllCallResources = useCallback(() => {
    stopRingtone();
    peerConnectionsRef.current.forEach((pc) => {
      try {
        pc.close();
      } catch {
        // Ignorer
      }
    });
    peerConnectionsRef.current.clear();

    remoteAudioElsRef.current.forEach((el) => {
      el.srcObject = null;
    });
    remoteAudioElsRef.current.forEach((el) => { try { el.remove(); } catch { /* ignorer */ } });
    remoteAudioElsRef.current.clear();
    pendingIceCandidatesRef.current.clear();

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
    }

    setRemotePeers([]);
    setIncomingCall(null);
    setActiveCallId(null);
    setIsMuted(false);
    setCallDurationSec(0);
    setCallPhase("idle");
  }, [stopRingtone]);

  const sendSignal = useCallback(async (payload: SignalPayload) => {
    const activeChannel = signalChannelRef.current;
    if (activeChannel && channelSubscribedRef.current) {
      await activeChannel.send({
        type: "broadcast",
        event: "webrtc-signal",
        payload,
      });
      return;
    }

    const fallbackChannelName =
      "nkeuya-call-salon-" + encodeURIComponent(normalizeId(payload.salonId || "general"));
    const tempCh = supabase.channel(fallbackChannelName);
    await new Promise<void>((resolve) => {
      tempCh.subscribe((status) => {
        if (status === "SUBSCRIBED" || status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          resolve();
        }
      });
    });
    await tempCh.send({
      type: "broadcast",
      event: "webrtc-signal",
      payload,
    });
    window.setTimeout(() => {
      void supabase.removeChannel(tempCh);
    }, 500);
  }, []);

  const ensureLocalAudioStream = useCallback(async (): Promise<MediaStream | null> => {
    if (localStreamRef.current) {
      return localStreamRef.current;
    }
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      setCallError("Microphone non disponible sur cet appareil.");
      return null;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      localStreamRef.current = stream;
      return stream;
    } catch {
      setCallError("Accès au microphone refusé ou indisponible.");
      return null;
    }
  }, []);

  const createPeerConnection = useCallback(
    async (peerName: string, callId: string): Promise<RTCPeerConnection | null> => {
      const stream = await ensureLocalAudioStream();
      if (!stream || !currentUser.trim()) return null;

      const key = normalizeId(peerName);
      const existing = peerConnectionsRef.current.get(key);
      if (existing) return existing;

      const pc = new RTCPeerConnection(RTC_CONFIG);
      stream.getTracks().forEach((track) => {
        pc.addTrack(track, stream);
      });

      pc.ontrack = (event) => {
        const remoteStream = event.streams?.[0];
        if (remoteStream) {
          attachRemoteAudio(peerName, remoteStream);
          setRemotePeers((prev) =>
            prev.some((p) => normalizeId(p) === key) ? prev : [...prev, peerName]
          );
          setCallPhase("connected");
        }
      };

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          void sendSignal({
            type: "ice-candidate",
            callId,
            fromUser: currentUser,
            targetUser: peerName,
            salonId,
            candidate: event.candidate.toJSON(),
          });
        }
      };

      // Ne pas couper l'appel sur des fluctuations réseau WebRTC côté pair
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "closed") {
          cleanupPeer(peerName);
        }
      };

      peerConnectionsRef.current.set(key, pc);
      return pc;
    },
    [attachRemoteAudio, cleanupPeer, currentUser, ensureLocalAudioStream, flushPendingCandidates, salonId, sendSignal]
  );

  // Chronomètre actif pendant un appel connecté
  useEffect(() => {
    if (callPhase !== "connected" || typeof window === "undefined") {
      setCallDurationSec(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setCallDurationSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    return () => {
      window.clearInterval(timer);
    };
  }, [callPhase]);

  // Canal persistant de signalisation pour le salon courant
  useEffect(() => {
    const cleanUser = currentUser.trim();
    const cleanSalon = (salonId || "general").trim();
    if (!cleanUser) return;

    channelSubscribedRef.current = false;
    const channelName = "nkeuya-call-salon-" + encodeURIComponent(normalizeId(cleanSalon));
    const channel = supabase
      .channel(channelName)
      .on("broadcast", { event: "webrtc-signal" }, async ({ payload }) => {
        const msg = payload as SignalPayload | undefined;
        if (!msg || !msg.fromUser || !msg.targetUser) {
          return;
        }
        if (normalizeId(msg.fromUser) === normalizeId(cleanUser)) {
          return;
        }
        if (normalizeId(msg.targetUser) !== normalizeId(cleanUser)) {
          return;
        }

        if (msg.type === "call-invite" && msg.offer) {
          if (callPhaseRef.current !== "idle" && activeCallIdRef.current !== msg.callId) {
            void sendSignal({
              type: "call-reject",
              callId: msg.callId,
              fromUser: cleanUser,
              targetUser: msg.fromUser,
              salonId: msg.salonId,
            });
            return;
          }
          setCallError("");
          setIncomingCall({
            callId: msg.callId,
            fromUser: msg.fromUser,
            salonId: msg.salonId,
            offer: msg.offer,
            isGroupInvite: msg.isGroupInvite,
            participants: msg.participants,
          });
          if (callPhaseRef.current === "idle") {
            setCallPhase("incoming");
          }
          return;
        }

        if (msg.type === "call-answer" && msg.answer) {
          const pc = peerConnectionsRef.current.get(normalizeId(msg.fromUser));
          if (pc && pc.signalingState !== "stable") {
            await pc.setRemoteDescription(new RTCSessionDescription(msg.answer));
            setRemotePeers((prev) =>
              prev.some((p) => normalizeId(p) === normalizeId(msg.fromUser))
                ? prev
                : [...prev, msg.fromUser]
            );
            setCallPhase("connected");
          }
          return;
        }

        if (msg.type === "ice-candidate" && msg.candidate) {
          const pc = peerConnectionsRef.current.get(normalizeId(msg.fromUser));
          if (pc) {
            try {
              await pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
            } catch {
              // Ignorer candidat ICE tardif
            }
          }
          return;
        }

        if (msg.type === "call-reject") {
          cleanupPeer(msg.fromUser);
          if (peerConnectionsRef.current.size === 0 && callPhaseRef.current === "outgoing") {
            setCallError(`${msg.fromUser} a décliné l'appel.`);
            cleanupAllCallResources();
          }
          return;
        }

        if (msg.type === "call-hangup") {
          cleanupPeer(msg.fromUser);
          if (peerConnectionsRef.current.size === 0) {
            cleanupAllCallResources();
          }
        }
      })
      .subscribe((status) => {
        channelSubscribedRef.current = status === "SUBSCRIBED";
      });

    signalChannelRef.current = channel;

    return () => {
      channelSubscribedRef.current = false;
      signalChannelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [cleanupAllCallResources, cleanupPeer, currentUser, flushPendingCandidates, salonId, sendSignal]);

  const startCallToUser = useCallback(
    async (targetUser: string) => {
      const cleanMe = currentUser.trim();
      const cleanTarget = targetUser.trim();
      if (!cleanMe || !cleanTarget || normalizeId(cleanMe) === normalizeId(cleanTarget)) return;

      setCallError("");
      const callId =
        activeCallIdRef.current || `call-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setActiveCallId(callId);
      if (callPhaseRef.current === "idle") {
        setCallPhase("outgoing");
      }

      const pc = await createPeerConnection(cleanTarget, callId);
      if (!pc) {
        if (callPhaseRef.current === "outgoing") {
          cleanupAllCallResources();
        }
        return;
      }

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      const isGroup = remotePeersRef.current.length > 0;
      const participants = [cleanMe, ...remotePeersRef.current, cleanTarget];

      await sendSignal({
        type: "call-invite",
        callId,
        fromUser: cleanMe,
        targetUser: cleanTarget,
        salonId,
        offer,
        isGroupInvite: isGroup,
        participants,
      });
    },
    [cleanupAllCallResources, createPeerConnection, currentUser, salonId, sendSignal]
  );

  const acceptIncomingCall = useCallback(async () => {
    stopRingtone();
    const incoming = incomingCallRef.current;
    const cleanMe = currentUser.trim();
    if (!incoming || !cleanMe) return;

    setCallError("");
    setIncomingCall(null);
    setActiveCallId(incoming.callId);

    const pc = await createPeerConnection(incoming.fromUser, incoming.callId);
    if (!pc) {
      cleanupAllCallResources();
      return;
    }

    await pc.setRemoteDescription(new RTCSessionDescription(incoming.offer));
    await flushPendingCandidates(normalizeId(incoming.fromUser), pc);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    setRemotePeers((prev) =>
      prev.some((p) => normalizeId(p) === normalizeId(incoming.fromUser))
        ? prev
        : [...prev, incoming.fromUser]
    );
    setCallPhase("connected");

    await sendSignal({
      type: "call-answer",
      callId: incoming.callId,
      fromUser: cleanMe,
      targetUser: incoming.fromUser,
      salonId: incoming.salonId,
      answer,
    });
  }, [cleanupAllCallResources, createPeerConnection, currentUser, sendSignal, stopRingtone]);

  const rejectIncomingCall = useCallback(() => {
    stopRingtone();
    const incoming = incomingCallRef.current;
    const cleanMe = currentUser.trim();
    if (!incoming) return;

    setIncomingCall(null);
    if (cleanMe) {
      void sendSignal({
        type: "call-reject",
        callId: incoming.callId,
        fromUser: cleanMe,
        targetUser: incoming.fromUser,
        salonId: incoming.salonId,
      });
    }
    if (callPhaseRef.current === "incoming") {
      cleanupAllCallResources();
    }
  }, [cleanupAllCallResources, currentUser, sendSignal, stopRingtone]);

  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextMuted = !isMuted;
    stream.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    setIsMuted(nextMuted);
  }, [isMuted]);

  const hangupCall = useCallback(() => {
    stopRingtone();
    const cleanMe = currentUser.trim();
    const callId = activeCallIdRef.current || "unknown-call";
    const peersToNotify = [...remotePeersRef.current];
    if (callPhaseRef.current === "outgoing") {
      peerConnectionsRef.current.forEach((_pc, key) => {
        if (!peersToNotify.some((p) => normalizeId(p) === key)) {
          peersToNotify.push(key);
        }
      });
    }
    if (cleanMe) {
      peersToNotify.forEach((peer) => {
        void sendSignal({
          type: "call-hangup",
          callId,
          fromUser: cleanMe,
          targetUser: peer,
          salonId,
        });
      });
    }
    cleanupAllCallResources();
  }, [cleanupAllCallResources, currentUser, salonId, sendSignal, stopRingtone]);

  return {
    callPhase,
    activeCallId,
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
  };
}


