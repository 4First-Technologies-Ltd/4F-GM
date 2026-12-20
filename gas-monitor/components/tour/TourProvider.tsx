/**
 * Guided tours: a spotlight that dims the screen, highlights one part of it and explains it, step
 * by step. Built in-house on plain Views (no tour or SVG library), after GoBuyMe's tour.
 *
 * - Screens mark what can be highlighted with <TourTarget id="..."> (tabs use tourTab(id)).
 * - A screen calls useAutoTour(tourId) to start its tour the first time an account lands there.
 * - The server decides everything about a tour: whether it is on, its wording, and how far this
 *   account got (GET /api/tours, PATCH /api/tours/:id). Admins run it from the admin panel's App
 *   tours page. A tour must never get in the way of the app, so every failure is ignored and the
 *   tour simply does not appear.
 * - "Watch the app tour again" (ReplayTourLink) calls replay(tourId): it opens the tour's screen and
 *   starts it from the beginning.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, BackHandler, LayoutChangeEvent, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { router } from 'expo-router';
import { getSavedUser } from '@/lib/storage';
import { TourStateDto, TourStepDto, toursApi } from '@/lib/api';
import { HomeTourId, TOUR_HOME, TourId } from './tours';

interface Rect { x: number; y: number; width: number; height: number }

interface TourContextValue {
  register: (id: string, ref: React.RefObject<View | null>) => () => void;
  /** Starts the tour if this account has not finished it, or if a replay was asked for. */
  maybeAutoStart: (tourId: TourId) => void;
  /** Opens the tour's screen and runs the tour from the start. */
  replay: (tourId: HomeTourId) => void;
  /** Runs a screen's tour from the start now (the ? button). Does nothing if it is switched off. */
  runNow: (tourId: TourId) => void;
  /** Whether the server has this tour switched on (false while unknown), for the replay link. */
  isAvailable: (tourId: TourId) => Promise<boolean>;
  activeTourId: TourId | null;
}

const TourContext = createContext<TourContextValue | null>(null);

export function useTour(): TourContextValue {
  const ctx = useContext(TourContext);
  if (!ctx) throw new Error('useTour must be used inside <TourProvider>');
  return ctx;
}

const GREEN = '#2D7450';
const PAD = 6;
const DIM = 'rgba(10,25,15,0.74)';
async function userId(): Promise<string | null> {
  try { return (await getSavedUser<{ id: string }>())?.id ?? null; } catch { return null; }
}

const save = (tourId: string, status: 'IN_PROGRESS' | 'COMPLETED' | 'SKIPPED', step?: number) => {
  toursApi.save(tourId, status, step).catch(() => {});
};

export function TourProvider({ children }: { children: React.ReactNode }) {
  const targets = useRef(new Map<string, React.RefObject<View | null>[]>());
  const shownThisSession = useRef(new Set<string>());
  // What the server said, per signed-in account. Dropped on a failure so the next screen visit retries.
  const states = useRef(new Map<string, Promise<TourStateDto[] | null>>());
  const stepsRef = useRef<TourStepDto[]>([]);
  const [steps, setSteps] = useState<TourStepDto[]>([]);
  const pendingReplay = useRef<TourId | null>(null);

  const [size, setSize] = useState({ W: 0, H: 0 });
  const [tourId, setTourId] = useState<TourId | null>(null);
  const [index, setIndex] = useState(0);
  const [hole, setHole] = useState<Rect | null>(null);
  const busy = useRef(false);
  const fade = useRef(new Animated.Value(0)).current;
  const cardFade = useRef(new Animated.Value(0)).current;

  const register = useCallback((id: string, ref: React.RefObject<View | null>) => {
    const list = targets.current.get(id) ?? [];
    list.push(ref);
    targets.current.set(id, list);
    return () => {
      const l = targets.current.get(id);
      if (!l) return;
      const i = l.lastIndexOf(ref);
      if (i >= 0) l.splice(i, 1);
    };
  }, []);

  const loadStates = useCallback(async (): Promise<TourStateDto[] | null> => {
    const uid = await userId();
    if (!uid) return null;
    let p = states.current.get(uid);
    if (!p) {
      p = toursApi.list().catch(() => { states.current.delete(uid); return null; });
      states.current.set(uid, p);
    }
    return p;
  }, []);

  const measureTarget = useCallback(async (step: TourStepDto): Promise<Rect | null> => {
    if (!step.target) return null;
    const refs = [...(targets.current.get(step.target) ?? [])].reverse();
    for (const ref of refs) {
      const node = ref.current;
      if (!node) continue;
      const r = await new Promise<Rect | null>((resolve) => {
        node.measureInWindow((x, y, width, height) => resolve(width > 0 && height > 0 ? { x, y, width, height } : null));
      });
      if (!r) continue;
      // Off the screen cannot be pointed at: fall back to a centred card.
      if (size.H && (r.y < 0 || r.y + r.height > size.H + 1)) return null;
      return { x: Math.max(0, r.x - PAD), y: Math.max(0, r.y - PAD), width: r.width + PAD * 2, height: r.height + PAD * 2 };
    }
    return null;
  }, [size.H]);

  const finish = useCallback((status: 'COMPLETED' | 'SKIPPED') => {
    if (tourId) {
      save(tourId, status, index);
      void userId().then((uid) => {
        // Keep the cached answer in step, so the tour does not start again this session.
        const p = uid ? states.current.get(uid) : undefined;
        if (uid && p) states.current.set(uid, p.then((l) => l?.map((t) => (t.tourId === tourId ? { ...t, status, autoStart: false } : t)) ?? null));
      });
    }
    Animated.timing(fade, { toValue: 0, duration: 180, useNativeDriver: true }).start(() => {
      setTourId(null);
      setHole(null);
    });
  }, [tourId, index, fade]);

  const goTo = useCallback(async (id: TourId, i: number, dir: 1 | -1) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const list = stepsRef.current;
      let j = i;
      while (j >= 0 && j < list.length) {
        const rect = await measureTarget(list[j]);
        if (list[j].target && !rect && list[j].optional) { j += dir; continue; }
        cardFade.setValue(0);
        setIndex(j);
        setHole(rect);
        Animated.timing(cardFade, { toValue: 1, duration: 220, useNativeDriver: true }).start();
        save(id, 'IN_PROGRESS', j);
        return;
      }
      if (j >= list.length) { save(id, 'COMPLETED', list.length - 1); setTourId(null); setHole(null); }
    } finally {
      busy.current = false;
    }
  }, [measureTarget, cardFade]);

  const start = useCallback((id: TourId, tourSteps: TourStepDto[], from = 0) => {
    if (tourId || tourSteps.length === 0) return;
    stepsRef.current = tourSteps;
    setSteps(tourSteps);
    setHole(null);
    setTourId(id);
    fade.setValue(0);
    Animated.timing(fade, { toValue: 1, duration: 220, useNativeDriver: true }).start();
    void goTo(id, Math.min(from, tourSteps.length - 1), 1);
  }, [tourId, fade, goTo]);

  const maybeAutoStart = useCallback((id: TourId) => {
    if (tourId) return;
    void (async () => {
      const uid = await userId();
      const list = await loadStates();
      const t = list?.find((x) => x.tourId === id);
      if (!uid || !t || !t.enabled) { if (pendingReplay.current === id) pendingReplay.current = null; return; }
      if (pendingReplay.current === id) {
        pendingReplay.current = null;
        start(id, t.steps, 0);
        return;
      }
      const once = `${uid}:${id}`;
      if (!t.autoStart || shownThisSession.current.has(once)) return;
      shownThisSession.current.add(once);
      start(id, t.steps, t.status === 'IN_PROGRESS' ? t.step : 0);
    })();
  }, [tourId, start, loadStates]);

  const replay = useCallback((id: HomeTourId) => {
    pendingReplay.current = id;
    router.navigate(TOUR_HOME[id] as never);
  }, []);

  const runNow = useCallback((id: TourId) => {
    if (tourId) return;
    void (async () => {
      const t = (await loadStates())?.find((x) => x.tourId === id);
      if (t?.enabled) start(id, t.steps, 0);
    })();
  }, [tourId, loadStates, start]);

  const isAvailable = useCallback(async (id: TourId) => {
    const list = await loadStates();
    return !!list?.find((x) => x.tourId === id)?.enabled;
  }, [loadStates]);

  useEffect(() => {
    if (!tourId) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { finish('SKIPPED'); return true; });
    return () => sub.remove();
  }, [tourId, finish]);

  const value = useMemo(() => ({ register, maybeAutoStart, replay, runNow, isAvailable, activeTourId: tourId }), [register, maybeAutoStart, replay, runNow, isAvailable, tourId]);
  const onLayout = (e: LayoutChangeEvent) => setSize({ W: e.nativeEvent.layout.width, H: e.nativeEvent.layout.height });

  const step = tourId ? steps[index] : undefined;
  const isLast = index === steps.length - 1;

  let cardPos: object = { top: size.H * 0.3 };
  if (hole) {
    const below = size.H - (hole.y + hole.height);
    cardPos = below >= hole.y ? { top: hole.y + hole.height + 14 } : { bottom: size.H - hole.y + 14 };
  }

  return (
    <TourContext.Provider value={value}>
      <View style={{ flex: 1 }} onLayout={onLayout}>
        {children}
        {tourId && step && size.W > 0 && (
          <Animated.View
            style={[StyleSheet.absoluteFill, { opacity: fade, zIndex: 1000, elevation: 1000 }]}
            // Swallow every touch: the screen underneath is for looking at during the tour.
            onStartShouldSetResponder={() => true}
          >
            {hole ? (
              <>
                <View style={[s.dim, { left: 0, top: 0, right: 0, height: hole.y }]} />
                <View style={[s.dim, { left: 0, top: hole.y + hole.height, right: 0, bottom: 0 }]} />
                <View style={[s.dim, { left: 0, top: hole.y, width: hole.x, height: hole.height }]} />
                <View style={[s.dim, { left: hole.x + hole.width, top: hole.y, right: 0, height: hole.height }]} />
                <View
                  pointerEvents="none"
                  style={{ position: 'absolute', left: hole.x, top: hole.y, width: hole.width, height: hole.height, borderRadius: 12, borderWidth: 2, borderColor: '#7BD3A0' }}
                />
              </>
            ) : (
              <View style={[StyleSheet.absoluteFill, { backgroundColor: DIM }]} />
            )}

            <Animated.View accessibilityViewIsModal style={[s.card, { opacity: cardFade }, cardPos]}>
              <View style={s.cardTop}>
                <Text style={s.counter}>{index + 1} of {steps.length}</Text>
                {!isLast && (
                  <TouchableOpacity onPress={() => finish('SKIPPED')} hitSlop={12} accessibilityLabel="Skip tour">
                    <Text style={s.skip}>Skip</Text>
                  </TouchableOpacity>
                )}
              </View>
              <Text style={s.title}>{step.title}</Text>
              <Text style={s.body}>{step.body}</Text>
              <View style={s.progress}>
                {steps.map((_, i) => (
                  <View key={i} style={[s.dot, { backgroundColor: i <= index ? GREEN : '#E0EEE0', flex: i === index ? 2 : 1 }]} />
                ))}
              </View>
              <View style={s.actions}>
                {index > 0 && !isLast ? (
                  <TouchableOpacity onPress={() => goTo(tourId, index - 1, -1)} style={[s.btn, s.btnGhost]}>
                    <Text style={[s.btnText, { color: '#1A2E1A' }]}>Back</Text>
                  </TouchableOpacity>
                ) : <View />}
                <TouchableOpacity onPress={() => (isLast ? finish('COMPLETED') : goTo(tourId, index + 1, 1))} style={[s.btn, { backgroundColor: GREEN }]}>
                  <Text style={[s.btnText, { color: '#fff' }]}>{isLast ? 'Done' : index === 0 ? 'Show me' : 'Next'}</Text>
                </TouchableOpacity>
              </View>
            </Animated.View>
          </Animated.View>
        )}
      </View>
    </TourContext.Provider>
  );
}

const s = StyleSheet.create({
  dim: { position: 'absolute', backgroundColor: DIM },
  card: {
    position: 'absolute', left: 16, right: 16, borderRadius: 16, backgroundColor: '#fff', padding: 18,
    shadowColor: '#000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.3, shadowRadius: 16, elevation: 12,
  },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  counter: { fontSize: 11, fontWeight: '700', letterSpacing: 0.5, textTransform: 'uppercase', color: GREEN },
  skip: { fontSize: 13, fontWeight: '600', color: '#7A9A7A' },
  title: { fontSize: 18, fontWeight: '800', color: '#1A2E1A', marginBottom: 4 },
  body: { fontSize: 14, lineHeight: 20, color: '#4A624A' },
  progress: { flexDirection: 'row', gap: 4, marginTop: 14, marginBottom: 14 },
  dot: { height: 4, borderRadius: 999 },
  actions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  btn: { paddingHorizontal: 20, paddingVertical: 11, borderRadius: 10 },
  btnGhost: { borderWidth: 1, borderColor: '#E0EEE0' },
  btnText: { fontSize: 14, fontWeight: '700' },
});
