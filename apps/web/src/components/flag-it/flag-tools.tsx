'use client';

// Everything a tester gets, as one element: the Flag it card (flag-card.tsx), the pins it puts on
// the page, and the picker (picker.ts) while pointing. Loaded only for testers (flag-it-mount.tsx).

import { usePathname } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { css } from 'styled-system/css';

import { useOverModals } from '@/components/ui/over-modals';
import { feedbackApi, FeedbackRequestError, useMyFlags } from '@/lib/feedback/client';
import { scrubPath } from '@/lib/feedback/rules';
import { toaster } from '@/lib/toaster';
import { syncFlagTab, useFlagTabStore } from '@/stores/flag-tab-store';

import { captureContext, installErrorBuffer } from './context-capture';
import {
  clampBottom,
  FlagCard,
  type FlagDraft,
  type FlagMode,
  type FlagView,
  pinBadge,
  ToolOverlay
} from './flag-card';
import { type FlagMark, flagPage, hasContent, messageOf, renumber, toFeedbackMark } from './marks';
import { startPicker } from './picker';
import { captureKnownBroken, captureScreenWithin, fileToScreenshot } from './screenshot';

const SEEN_KEY = 'tribes.flag-seen-at';
const INTRO_KEY = 'tribes.flag-intro-seen';
const DRAFT_KEY = 'tribes.flag-draft';
/** The card's exit transition, plus a frame, before the page is captured. */
const AWAY_MS = 240;
const TICK_MS = 1600;
const FLASH_MS = 200;

const EMPTY: FlagDraft = { kind: 'bug', message: '', page: '', shots: [] };

type Saved = { draft: Omit<FlagDraft, 'shots'>; marks: FlagMark[] };

function read(storage: () => Storage, key: string): string | null {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
}
function write(storage: () => Storage, key: string, value: string | null) {
  try {
    if (value === null) storage().removeItem(key);
    else storage().setItem(key, value);
  } catch {
    // Blocked storage: nothing is remembered, and everything still works.
  }
}
const session = () => window.sessionStorage;
const local = () => window.localStorage;

/** The draft from before a reload: a bug often reloads or breaks the page mid-report. */
function restored(): { draft: FlagDraft; marks: FlagMark[] } {
  try {
    const saved = JSON.parse(read(session, DRAFT_KEY) ?? 'null') as Saved | null;
    if (!saved?.draft?.page) return { draft: EMPTY, marks: [] };
    return {
      draft: { ...EMPTY, ...saved.draft },
      marks: Array.isArray(saved.marks) ? renumber(saved.marks) : []
    };
  } catch {
    return { draft: EMPTY, marks: [] };
  }
}

const pinClass = css({
  position: 'absolute',
  zIndex: 'flag',
  transform: 'translate(-50%, -50%)',
  pointerEvents: 'none',
  boxShadow: 'float',
  '&[data-fixed]': { position: 'fixed' }
});

const busyClass = css({
  position: 'fixed',
  right: '2',
  bottom: 'var(--flag-bottom, 40vh)',
  zIndex: 'flag',
  display: 'inline-flex',
  alignItems: 'center',
  gap: '2',
  px: '3',
  py: '2',
  bg: 'raised',
  color: 'ink',
  borderRadius: 'full',
  boxShadow: 'float',
  textStyle: 'label'
});

const flashClass = css({
  position: 'fixed',
  inset: '0',
  zIndex: 'toast',
  bg: 'raised',
  opacity: '0.7',
  pointerEvents: 'none'
});

/** A pin on the page, at the point the tester tapped. */
function Pin({ mark }: { mark: FlagMark }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    ref.current?.style.setProperty('left', `${mark.x}px`);
    ref.current?.style.setProperty('top', `${mark.y}px`);
  }, [mark.x, mark.y]);
  return (
    <span
      ref={ref}
      data-flag-tool=""
      data-fixed={mark.fixed ? '' : undefined}
      aria-hidden="true"
      className={`${pinBadge} ${pinClass}`}
    >
      {mark.n}
    </span>
  );
}

function Busy({ bottom }: { bottom: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => ref.current?.style.setProperty('--flag-bottom', `${bottom}px`), [bottom]);
  return (
    <div ref={ref} data-flag-tool="" role="status" className={busyClass}>
      Taking a screenshot
    </div>
  );
}

export default function FlagTools() {
  const pathname = usePathname() ?? '/';
  const hidden = useFlagTabStore((s) => s.hidden);
  const at = useFlagTabStore((s) => s.at);
  const place = useFlagTabStore((s) => s.place);
  const hide = useFlagTabStore((s) => s.hide);
  const ready = useSyncExternalStore(
    (onChange) => useFlagTabStore.persist.onFinishHydration(onChange),
    () => useFlagTabStore.persist.hasHydrated(),
    () => false
  );
  const [mode, setMode] = useState<FlagMode>('docked');
  const [view, setView] = useState<FlagView>('new');
  const [initial] = useState(restored);
  const [draft, setDraft] = useState<FlagDraft>(initial.draft);
  const [marks, setMarks] = useState<FlagMark[]>(initial.marks);
  /** The mark just picked, waiting for its note in the pointing bar. */
  const [askingId, setAskingId] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [sending, setSending] = useState(false);
  // A browser where a screenshot failed before is offered attaching one instead.
  const [canCapture, setCanCapture] = useState(() => !captureKnownBroken());
  const [flash, setFlash] = useState(false);
  const [tick, setTick] = useState(false);
  const [intro, setIntro] = useState(() => read(local, INTRO_KEY) !== '1');
  const [height, setHeight] = useState(() => window.innerHeight);
  const [seenAt, setSeenAt] = useState(() => {
    // First time on this device: nothing that happened before counts as news.
    const seen = read(local, SEEN_KEY);
    if (seen) return seen;
    const now = new Date().toISOString();
    write(local, SEEN_KEY, now);
    return now;
  });
  const mine = useMyFlags(seenAt, true);
  const stopPicker = useRef<(() => void) | null>(null);

  useEffect(installErrorBuffer, []);
  // Tell open sheets the tools are here (ui/over-modals.tsx), and stop saying so when they go.
  useEffect(() => {
    useOverModals.setState({ present: ready && !hidden });
    return () => useOverModals.setState({ present: false });
  }, [ready, hidden]);
  // Hidden or not, and where it sits, are this device's (stores/flag-tab-store.ts). Wait for the
  // saved state so a hidden tab never flashes up.
  useEffect(() => syncFlagTab(), []);
  useEffect(() => {
    const onResize = () => setHeight(window.innerHeight);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  // A picker left running would block the page: stop it when the tools go.
  useEffect(() => () => stopPicker.current?.(), []);

  // Remember the words and the marks, not the screenshots (too large for session storage).
  useEffect(() => {
    const empty = !draft.message.trim() && marks.length === 0;
    write(
      session,
      DRAFT_KEY,
      empty || !draft.page
        ? null
        : JSON.stringify({
            draft: { kind: draft.kind, message: draft.message, page: draft.page },
            marks
          } satisfies Saved)
    );
  }, [draft.kind, draft.message, draft.page, marks]);

  const empty = !hasContent(draft.message, marks.length, draft.shots.length);
  const page = flagPage(draft.page, empty, pathname);
  // Started on another page: its marks and screenshot belong there, so pointing and capturing wait.
  const elsewhere = page !== pathname;
  /** Fix the draft to this page as its first content arrives; a draft with content keeps its own. */
  const claim = (d: FlagDraft): FlagDraft => (empty ? { ...d, page: pathname } : d);

  const bottom = clampBottom(at * height);
  const asking = marks.find((m) => m.id === askingId) ?? null;
  // Status changes since the tester last opened the card.
  const news = mine.changedSince;

  const onDraft = (d: Partial<FlagDraft>) => setDraft((x) => ({ ...claim(x), ...d }));

  function open() {
    setMode('open');
    const now = new Date().toISOString();
    write(local, SEEN_KEY, now);
    setSeenAt(now);
  }

  function collapse() {
    stopPicker.current?.();
    stopPicker.current = null;
    setMode('docked');
    if (intro) {
      write(local, INTRO_KEY, '1');
      setIntro(false);
    }
    if (view === 'sent') {
      // The tab comes back with a tick, then turns into the flag again.
      setView('new');
      setTick(true);
      window.setTimeout(() => setTick(false), TICK_MS);
    } else if (view === 'mine') {
      setView('new');
    }
  }

  function finishPointing() {
    stopPicker.current?.();
    stopPicker.current = null;
    setAskingId(null);
    setMode('open');
  }

  function startPointing() {
    setMode('pointing');
    stopPicker.current?.();
    stopPicker.current = startPicker({
      onPick: (picked) => {
        const mark: FlagMark = { ...picked, id: crypto.randomUUID(), n: 0, comment: '' };
        setDraft(claim);
        setMarks((m) => renumber([...m, mark]));
        setAskingId(mark.id);
      },
      onCancel: finishPointing
    });
  }

  async function send() {
    setSending(true);
    try {
      await feedbackApi.submit({
        kind: draft.kind,
        message: messageOf(draft.message, marks),
        path: scrubPath(page),
        context: captureContext(),
        marks: marks.map(toFeedbackMark),
        screenshots: draft.shots
      });
      setDraft(EMPTY);
      setMarks([]);
      setView('sent');
      mine.refresh();
    } catch (error) {
      toaster.create({
        type: 'error',
        title: 'The flag was not sent',
        description: error instanceof FeedbackRequestError ? error.message : 'Check your connection, then try again.'
      });
    } finally {
      setSending(false);
    }
  }

  async function addShot(make: () => Promise<string>) {
    try {
      const shot = await make();
      setDraft((d) => ({ ...claim(d), shots: [...d.shots, shot].slice(0, 3) }));
      return true;
    } catch (error) {
      toaster.create({
        type: 'error',
        title: error instanceof Error ? error.message : 'That screenshot did not work.'
      });
      return false;
    }
  }

  async function capture() {
    setCapturing(true);
    setMode('away');
    try {
      await new Promise((r) => window.setTimeout(r, AWAY_MS));
      if (await addShot(captureScreenWithin)) {
        // The screen blinks once, so the tester knows the shot was taken.
        setFlash(true);
        await new Promise((r) => window.setTimeout(r, FLASH_MS));
        setFlash(false);
      } else {
        setCanCapture(!captureKnownBroken());
      }
    } finally {
      // Whatever happened, the card comes back.
      setCapturing(false);
      setMode('open');
    }
  }

  if (!ready || hidden) return null;

  // Pins show while the tester works on a flag, on the page it is for.
  const pinsOn = (mode === 'open' || mode === 'pointing') && !elsewhere;

  return createPortal(
    <>
      {pinsOn ? marks.map((m) => <Pin key={m.id} mark={m} />) : null}
      <FlagCard
        mode={mode}
        view={view}
        bottom={bottom}
        onMove={(b) => place(b / window.innerHeight)}
        draft={draft}
        marks={marks}
        asking={asking}
        page={scrubPath(page)}
        elsewhere={elsewhere}
        onMoveHere={() => {
          // The marks point at elements on the other page, so they go; the words stay.
          setDraft((d) => ({ ...d, page: pathname, shots: [] }));
          setMarks([]);
        }}
        news={news}
        tick={tick}
        sending={sending}
        capturing={capturing}
        canCapture={canCapture}
        intro={intro}
        mine={mine}
        onDraft={onDraft}
        onMarkNote={(id, comment) => setMarks((ms) => ms.map((m) => (m.id === id ? { ...m, comment } : m)))}
        onRemoveMark={(id) => {
          setMarks((ms) => renumber(ms.filter((m) => m.id !== id)));
          // A mark taken back while it waits for its note stops waiting.
          setAskingId((a) => (a === id ? null : a));
        }}
        onAnswer={(comment) => {
          if (askingId) setMarks((ms) => ms.map((m) => (m.id === askingId ? { ...m, comment } : m)));
          setAskingId(null);
        }}
        onOpen={open}
        onCollapse={collapse}
        onView={(v) => {
          setView(v);
          if (v === 'mine') mine.refresh();
        }}
        onPoint={startPointing}
        onDonePointing={finishPointing}
        onCapture={() => void capture()}
        onAttach={(file) => void addShot(() => fileToScreenshot(file))}
        onRemoveShot={(i) => setDraft((d) => ({ ...d, shots: d.shots.filter((_, j) => j !== i) }))}
        onSend={() => void send()}
        onAnother={() => {
          setView('new');
          setDraft(EMPTY);
        }}
        onHide={() => {
          collapse();
          hide();
          toaster.create({
            type: 'info',
            title: 'The Flag it tab is hidden',
            description: 'Show it again from the You menu.'
          });
        }}
      />
      {capturing ? <Busy bottom={bottom} /> : null}
      {flash ? <ToolOverlay className={flashClass} /> : null}
    </>,
    document.body
  );
}
