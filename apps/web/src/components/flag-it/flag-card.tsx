'use client';

// The one Flag it element. Docked, it is a tab on the right edge. Open, the same element grows into
// a card beside it: the kind, what happened, every marked element with its own note, the
// screenshots, the tester's own flags, and Send. While pointing it shrinks to a bar that says what
// to do and asks for each mark's note. It is never modal: the page stays usable behind it, so the
// tester can point at what they describe. data-flag-tool keeps it out of screenshots and out of the
// picker; ui/over-modals.tsx keeps it usable over open sheets.

import { Camera, Check, EyeOff, Flag, GripVertical, ImagePlus, MousePointerClick, Send, X } from 'lucide-react';
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
  useEffect,
  useLayoutEffect,
  useRef,
  useState
} from 'react';
import { css, cx, sva } from 'styled-system/css';

import { Badge, Button, IconButton } from '@/components/ui';
import { Input } from '@/components/ui/input';
import { HANDLES_ESCAPE, OVER_MODALS_ID } from '@/components/ui/over-modals';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Textarea } from '@/components/ui/textarea';
import type { MyFlags } from '@/lib/feedback/client';
import {
  FEEDBACK_MARK_NOTE_MAX,
  FEEDBACK_MAX_SCREENSHOTS,
  FEEDBACK_MESSAGE_MAX,
  type FeedbackKind
} from '@/lib/feedback/contract';
import { STATUS_TONE, when } from '@/lib/feedback/format';
import { KIND_LABEL, STATUS_LABEL } from '@/lib/feedback/rules';

import { canSend, type FlagMark } from './marks';
import { TOOL_ATTRIBUTE } from './picker';

export type FlagMode = 'docked' | 'open' | 'pointing' | 'away';
export type FlagView = 'new' | 'mine' | 'sent';

export type FlagDraft = {
  kind: FeedbackKind;
  message: string;
  /** The page the flag was started on (its pathname), so it is sent for that page. */
  page: string;
  shots: string[];
};

const KINDS = (Object.keys(KIND_LABEL) as FeedbackKind[]).map((k) => ({ value: k, label: KIND_LABEL[k] }));

const PROMPT: Record<FeedbackKind, string> = {
  bug: 'What happened? What did you expect?',
  idea: 'What would make this better?',
  confusing: 'What was unclear?',
  praise: 'What worked well?'
};

/** How far the element may go: clear of the phone tab bar at the bottom, and of the top bar. */
const MIN_BOTTOM = 96;
const TOP_GAP = 120;
const EDGE = 12;
const DRAG_SLOP = 6;
const KEY_STEP = 32;

export const clampBottom = (bottom: number) =>
  Math.round(Math.min(Math.max(bottom, MIN_BOTTOM), window.innerHeight - TOP_GAP));

/** The screen's notch and home bar, in CSS pixels: the card's controls must stay clear of both. */
function safeInsets() {
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:fixed;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';
  document.body.appendChild(probe);
  const cs = getComputedStyle(probe);
  const insets = { top: parseFloat(cs.paddingTop) || 0, bottom: parseFloat(cs.paddingBottom) || 0 };
  probe.remove();
  return insets;
}

const finePointer = () =>
  typeof window !== 'undefined' && Boolean(window.matchMedia?.('(hover: hover) and (pointer: fine)').matches);

// Each part fades in place. Visibility flips on at once as a part appears, so it can take focus in
// the same frame, and off only once it has faded. Reduced motion keeps the fade and drops movement.
const SHOWN = 'opacity 180ms token(easings.out), transform 180ms token(easings.out), visibility 0s';
const HIDING = 'opacity 180ms token(easings.out), transform 180ms token(easings.out), visibility 0s linear 180ms';
const SHOWN_STILL = 'opacity 150ms linear, visibility 0s';
const HIDING_STILL = 'opacity 150ms linear, visibility 0s linear 150ms';

const flag = sva({
  slots: ['root', 'tab', 'tabIcon', 'tabLabel', 'dot', 'panel', 'head', 'title', 'body', 'foot', 'bar'],
  base: {
    root: {
      position: 'fixed',
      right: '0',
      bottom: 'var(--flag-bottom, 40vh)',
      zIndex: 'flag',
      // The element itself takes no space: only its parts catch the pointer.
      width: '0',
      height: '0',
      cursor: 'auto'
    },
    tab: {
      position: 'absolute',
      right: '0',
      bottom: '0',
      // The root is zero-wide, so the tab sizes to its own content.
      width: 'max-content',
      whiteSpace: 'nowrap',
      display: 'inline-flex',
      alignItems: 'center',
      gap: '2',
      minH: 'touch',
      pl: '3',
      pr: '2',
      bg: 'raised',
      color: 'ink',
      borderLeftRadius: 'control',
      boxShadow: 'float',
      textStyle: 'label',
      cursor: 'grab',
      touchAction: 'none',
      userSelect: 'none',
      transition: SHOWN,
      _active: { transform: 'scale(0.96)' },
      _focusVisible: { outline: '2px solid token(colors.signal)', outlineOffset: '2px' },
      '[data-dragging] &': { cursor: 'grabbing' },
      '[data-mode]:not([data-mode=docked]) &': {
        opacity: '0',
        visibility: 'hidden',
        transform: 'translateX(100%)',
        transition: HIDING
      },
      '@media (prefers-reduced-motion: reduce)': {
        transition: SHOWN_STILL,
        '[data-mode]:not([data-mode=docked]) &': { transform: 'none', transition: HIDING_STILL }
      }
    },
    tabIcon: {
      position: 'relative',
      display: 'grid',
      width: '5',
      height: '5',
      color: 'signal',
      '& > svg': {
        gridArea: '1 / 1',
        width: '5',
        height: '5',
        transitionProperty: 'opacity, transform',
        transitionDuration: 'pop',
        transitionTimingFunction: 'out'
      },
      '& > svg:not([data-on])': { opacity: '0', transform: 'scale(0.6)' }
    },
    tabLabel: { display: 'none', md: { display: 'inline' } },
    dot: {
      position: 'absolute',
      top: '1.5',
      left: '1.5',
      width: '2',
      height: '2',
      borderRadius: 'full',
      bg: 'signal',
      boxShadow: '0 0 0 2px token(colors.raised)'
    },
    panel: {
      position: 'absolute',
      right: '2',
      bottom: 'var(--flag-panel-shift, 0px)',
      display: 'flex',
      flexDirection: 'column',
      width: 'min(380px, calc(100vw - 24px))',
      maxH: 'min(72dvh, 640px, calc(100dvh - 24px - env(safe-area-inset-top) - env(safe-area-inset-bottom)))',
      bg: 'surface',
      color: 'ink',
      borderRadius: 'card',
      boxShadow: 'float',
      transformOrigin: 'bottom right',
      transition: SHOWN,
      '[data-mode]:not([data-mode=open]) &': {
        opacity: '0',
        visibility: 'hidden',
        transform: 'scale(0.96)',
        transition: HIDING
      },
      '@media (prefers-reduced-motion: reduce)': {
        transition: SHOWN_STILL,
        '[data-mode]:not([data-mode=open]) &': { transform: 'none', transition: HIDING_STILL }
      }
    },
    head: {
      display: 'flex',
      alignItems: 'center',
      gap: '1',
      pl: '3',
      pr: '1',
      py: '1',
      borderBottomWidth: '1px',
      borderColor: 'rule',
      cursor: 'grab',
      touchAction: 'none',
      '& > svg': { color: 'ink.faint', width: '4', height: '4', flexShrink: '0' }
    },
    title: { flex: '1', minW: '0', textStyle: 'subheading', margin: '0', outline: 'none' },
    body: { flex: '1', minH: '0', overflowY: 'auto', overscrollBehavior: 'contain', p: '4' },
    foot: { p: '3', borderTopWidth: '1px', borderColor: 'rule' },
    bar: {
      position: 'absolute',
      right: '2',
      bottom: '0',
      width: 'min(380px, calc(100vw - 24px))',
      p: '2',
      bg: 'raised',
      color: 'ink',
      borderRadius: 'card',
      boxShadow: 'float',
      transition: SHOWN,
      '[data-mode]:not([data-mode=pointing]) &': {
        opacity: '0',
        visibility: 'hidden',
        transform: 'translateY(8px)',
        transition: HIDING
      },
      '@media (prefers-reduced-motion: reduce)': {
        transition: SHOWN_STILL,
        '[data-mode]:not([data-mode=pointing]) &': { transform: 'none', transition: HIDING_STILL }
      }
    }
  }
});

export const pinBadge = css({
  display: 'inline-grid',
  placeItems: 'center',
  flexShrink: '0',
  width: '6',
  height: '6',
  borderRadius: 'full',
  bg: 'signal',
  color: 'primary.fg',
  textStyle: 'micro',
  fontVariantNumeric: 'tabular-nums'
});

const row = css({ display: 'flex', alignItems: 'center', gap: '2' });
const stack = css({ display: 'flex', flexDirection: 'column', gap: '4' });
const caption = css({ textStyle: 'caption', color: 'ink.muted', margin: '0' });
const mono = css({ textStyle: 'mono', fontSize: '0.75rem', color: 'ink.muted', wordBreak: 'break-all', margin: '0' });
const actions = css({ display: 'grid', gap: '2', gridTemplateColumns: 'repeat(auto-fit, minmax(96px, 1fr))' });
const actionButton = css({ flexDirection: 'column', gap: '1', py: '2', h: 'auto', textStyle: 'micro' });
const linkButton = css({
  textStyle: 'caption',
  color: 'ink.muted',
  textDecoration: 'underline',
  textUnderlineOffset: '3px',
  width: 'fit-content',
  cursor: 'pointer'
});

/** Drag up or down to move; a press that moves less than a few pixels is a tap. */
function useEdgeDrag(bottom: number, onMove: (bottom: number) => void) {
  const drag = useRef<{ id: number; y: number; from: number; moved: boolean } | null>(null);
  const swallow = useRef(false);
  const [live, setLive] = useState<number | null>(null);
  return {
    live,
    /** True once, right after a drag: the click that ends a drag is not a tap. */
    tookClick: () => {
      const s = swallow.current;
      swallow.current = false;
      return s;
    },
    handlers: {
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        // One pointer at a time, and never from a control inside the handle: a press on Close is
        // a tap, and capturing its pointer would keep the click from reaching it.
        if (drag.current || e.button !== 0) return;
        const control = (e.target as Element).closest('button, input, textarea, a');
        if (control && control !== e.currentTarget) return;
        drag.current = { id: e.pointerId, y: e.clientY, from: bottom, moved: false };
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        const d = drag.current;
        if (!d || e.pointerId !== d.id) return;
        const dy = e.clientY - d.y;
        if (!d.moved && Math.abs(dy) < DRAG_SLOP) return;
        d.moved = true;
        setLive(clampBottom(d.from - dy));
      },
      onPointerUp: (e: PointerEvent<HTMLElement>) => {
        const d = drag.current;
        if (!d || e.pointerId !== d.id) return;
        drag.current = null;
        if (d.moved) {
          swallow.current = true;
          onMove(clampBottom(d.from - (e.clientY - d.y)));
        }
        setLive(null);
      },
      onPointerCancel: () => {
        drag.current = null;
        setLive(null);
      }
    }
  };
}

export type FlagCardProps = {
  mode: FlagMode;
  view: FlagView;
  bottom: number;
  onMove: (bottom: number) => void;
  draft: FlagDraft;
  marks: FlagMark[];
  /** The mark just picked, waiting for its note in the pointing bar. */
  asking: FlagMark | null;
  page: string;
  /** The flag was started on another page (`page`); marks and screenshots wait until it moves here. */
  elsewhere: boolean;
  onMoveHere: () => void;
  news: number;
  tick: boolean;
  sending: boolean;
  capturing: boolean;
  /** False where a screenshot failed before: only attaching one is offered. */
  canCapture: boolean;
  /** The first time this browser opens the card: a short note on what it is for. */
  intro: boolean;
  mine: MyFlags;
  onDraft: (d: Partial<FlagDraft>) => void;
  onMarkNote: (id: string, comment: string) => void;
  onRemoveMark: (id: string) => void;
  onAnswer: (comment: string) => void;
  onOpen: () => void;
  onCollapse: () => void;
  onView: (v: FlagView) => void;
  onPoint: () => void;
  onDonePointing: () => void;
  onCapture: () => void;
  onAttach: (file: File) => void;
  onRemoveShot: (i: number) => void;
  onSend: () => void;
  onAnother: () => void;
  onHide: () => void;
};

export function FlagCard(props: FlagCardProps) {
  const { mode, bottom, onMove } = props;
  const classes = flag();
  const drag = useEdgeDrag(bottom, onMove);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const tabRef = useRef<HTMLButtonElement>(null);
  const headRef = useRef<HTMLHeadingElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [panelHeight, setPanelHeight] = useState(0);
  const [insets, setInsets] = useState({ top: 0, bottom: 0 });

  // The card grows up from the tab, but never past the top or bottom of the screen.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const measure = () => {
      setPanelHeight(panel.offsetHeight);
      setInsets(safeInsets());
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);
  const at = drag.live ?? bottom;
  // The element stays where the tab is; only the card shifts to fit on screen, clear of the status
  // bar and the home bar. The shift holds in every mode, so the card fades in place.
  const panelShift =
    Math.max(EDGE + insets.bottom, Math.min(at, window.innerHeight - panelHeight - EDGE - insets.top)) - at;
  useLayoutEffect(() => {
    rootRef.current?.style.setProperty('--flag-bottom', `${at}px`);
    rootRef.current?.style.setProperty('--flag-panel-shift', `${panelShift}px`);
  }, [at, panelShift]);

  // Focus follows the element: into the card when it opens, back to the tab when it docks.
  const prevMode = useRef(mode);
  useEffect(() => {
    const was = prevMode.current;
    prevMode.current = mode;
    if (mode === 'open' && was !== 'open') headRef.current?.focus({ preventScroll: true });
    if (mode === 'docked' && was === 'open') tabRef.current?.focus({ preventScroll: true });
    // Into the bar while pointing: focus left in the card, which is inert now, would be lost.
    if (mode === 'pointing' && was !== 'pointing') {
      barRef.current?.querySelector<HTMLElement>('input, button')?.focus({ preventScroll: true });
    }
  }, [mode]);

  function onTabKey(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    onMove(clampBottom(bottom + (e.key === 'ArrowUp' ? KEY_STEP : -KEY_STEP)));
  }

  return (
    <div
      ref={rootRef}
      id={OVER_MODALS_ID}
      role="region"
      aria-label="Flag it"
      {...{ [TOOL_ATTRIBUTE]: '' }}
      data-mode={mode}
      data-dragging={drag.live !== null ? '' : undefined}
      className={classes.root}
    >
      <button
        ref={tabRef}
        type="button"
        inert={mode !== 'docked'}
        className={classes.tab}
        {...drag.handlers}
        onKeyDown={onTabKey}
        onClick={() => {
          if (!drag.tookClick()) props.onOpen();
        }}
        title="Drag up or down to move it"
        aria-label={
          props.news > 0
            ? `Flag it. ${props.news} of your flags ${props.news === 1 ? 'has' : 'have'} changed`
            : 'Flag it: report something on this page'
        }
      >
        <span className={classes.tabIcon} aria-hidden="true">
          <Check data-on={props.tick ? '' : undefined} strokeWidth={2.25} />
          <Flag data-on={props.tick ? undefined : ''} strokeWidth={2.25} />
        </span>
        <span className={classes.tabLabel}>Flag it</span>
        {props.news > 0 ? <span className={classes.dot} aria-hidden="true" /> : null}
      </button>

      <PointingBar {...props} ref={barRef} className={classes.bar} />

      <div
        ref={panelRef}
        role="dialog"
        aria-modal="false"
        aria-labelledby="flag-it-title"
        {...{ [HANDLES_ESCAPE]: '' }}
        inert={mode !== 'open'}
        className={classes.panel}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            props.onCollapse();
          }
        }}
      >
        <header className={classes.head} {...drag.handlers}>
          <GripVertical aria-hidden="true" />
          <h2 ref={headRef} id="flag-it-title" tabIndex={-1} className={classes.title}>
            Flag it
          </h2>
          <Button size="sm" variant="ghost" onClick={() => props.onView(props.view === 'mine' ? 'new' : 'mine')}>
            {props.view === 'mine' ? 'New flag' : props.mine.total ? `Your flags (${props.mine.total})` : 'Your flags'}
          </Button>
          <IconButton label="Hide the Flag it tab" size="sm" onClick={props.onHide}>
            <EyeOff aria-hidden="true" />
          </IconButton>
          <IconButton label="Close and keep the draft" size="sm" onClick={props.onCollapse}>
            <X aria-hidden="true" />
          </IconButton>
        </header>

        <div className={classes.body}>
          {props.view === 'mine' ? (
            <YourFlags mine={props.mine} />
          ) : props.view === 'sent' ? (
            <Sent onAnother={props.onAnother} onClose={props.onCollapse} />
          ) : (
            <NewFlag {...props} />
          )}
        </div>

        {props.view === 'new' ? (
          <footer className={classes.foot}>
            <Button
              block
              disabled={!canSend(props.draft.message, props.marks)}
              loading={props.sending}
              onClick={props.onSend}
            >
              <Send aria-hidden="true" />
              Send flag
            </Button>
          </footer>
        ) : null}
      </div>
    </div>
  );
}

/** The note for the mark just picked: a fresh form for each mark, focused as it appears. */
function MarkNoteForm({
  mark,
  onAnswer,
  onRemove
}: {
  mark: FlagMark;
  onAnswer: (note: string) => void;
  onRemove: () => void;
}) {
  const [note, setNote] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = inputRef.current;
    input?.focus({ preventScroll: true });
    // A browser can move focus once more as the tap that made this mark ends: take it back.
    const frame = requestAnimationFrame(() => {
      if (input && document.activeElement !== input) input.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <form
      className={row}
      onSubmit={(e) => {
        e.preventDefault();
        onAnswer(note);
      }}
    >
      <span className={pinBadge} aria-hidden="true">
        {mark.n}
      </span>
      <Input
        ref={inputRef}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={FEEDBACK_MARK_NOTE_MAX}
        placeholder="What is wrong here?"
        aria-label={`What is wrong with mark ${mark.n}`}
        className={css({ flex: '1', minW: '0' })}
      />
      <Button type="submit" size="sm">
        Add
      </Button>
      {/* The wrong element was tapped: take this mark back and keep pointing. */}
      <Button type="button" size="sm" variant="ghost" onClick={onRemove}>
        Not this
      </Button>
    </form>
  );
}

/** While pointing: what to do, and each new mark's note. */
function PointingBar({ ref, className, ...props }: FlagCardProps & { className?: string; ref: Ref<HTMLDivElement> }) {
  const { asking, marks, mode } = props;
  return (
    <div ref={ref} {...{ [HANDLES_ESCAPE]: '' }} inert={mode !== 'pointing'} className={className}>
      {asking ? (
        <MarkNoteForm
          key={asking.id}
          mark={asking}
          onAnswer={props.onAnswer}
          onRemove={() => props.onRemoveMark(asking.id)}
        />
      ) : (
        <div className={row}>
          <MousePointerClick
            aria-hidden="true"
            className={css({ width: '4', height: '4', color: 'signal', ml: '2' })}
          />
          <p className={css({ flex: '1', minW: '0', textStyle: 'label', margin: '0' })}>
            {marks.length > 0 ? 'Tap another part of the page, or' : 'Tap the part of the page you mean'}
          </p>
          <Button size="sm" onClick={props.onDonePointing}>
            {marks.length > 0 ? `Done (${marks.length})` : 'Back'}
          </Button>
        </div>
      )}
    </div>
  );
}

function NewFlag(props: FlagCardProps) {
  const { draft, marks } = props;
  const [showContext, setShowContext] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const full = draft.shots.length >= FEEDBACK_MAX_SCREENSHOTS;

  // With a mouse, the message takes focus as the card opens; on a phone the keyboard would cover it.
  useEffect(() => {
    if (props.mode === 'open' && finePointer() && !draft.message) textRef.current?.focus();
    // Only as the card opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.mode]);

  return (
    <div className={stack}>
      {props.intro ? (
        <p className={caption}>
          Report what you find on this page: a bug, an idea, something confusing, or something that works well. Point at
          the part you mean, add a screenshot, and send. Your flags shows what happens to each one.
        </p>
      ) : null}
      {props.elsewhere ? (
        <div className={css({ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '2' })}>
          <p className={caption}>
            This flag is for <span className={css({ fontFamily: 'mono', color: 'ink' })}>{props.page}</span>, where you
            started it.{' '}
            {marks.length || draft.shots.length
              ? 'Go back there to point at more, or move it to this page. Its marks and screenshots are removed.'
              : 'Go back there, or move it to this page.'}
          </p>
          <Button variant="secondary" size="sm" onClick={props.onMoveHere}>
            Move it to this page
          </Button>
        </div>
      ) : null}
      <SegmentedControl
        label="Kind of flag"
        size="sm"
        fill
        options={KINDS}
        value={draft.kind}
        onValueChange={(v) => props.onDraft({ kind: v as FeedbackKind })}
      />
      <Textarea
        ref={textRef}
        aria-label="What happened"
        placeholder={PROMPT[draft.kind]}
        maxLength={FEEDBACK_MESSAGE_MAX}
        rows={3}
        value={draft.message}
        onChange={(e) => props.onDraft({ message: e.target.value })}
      />

      {marks.length > 0 ? (
        <ol aria-label="Marked on the page" className={css({ display: 'flex', flexDirection: 'column', gap: '3' })}>
          {marks.map((m) => (
            <li key={m.id} className={css({ display: 'flex', alignItems: 'flex-start', gap: '2' })}>
              <span className={cx(pinBadge, css({ mt: '2' }))} aria-hidden="true">
                {m.n}
              </span>
              <div className={css({ flex: '1', minW: '0', display: 'flex', flexDirection: 'column', gap: '1' })}>
                <p className={cx(mono, css({ lineClamp: '2' }))}>{m.element}</p>
                <Input
                  value={m.comment}
                  onChange={(e) => props.onMarkNote(m.id, e.target.value)}
                  maxLength={FEEDBACK_MARK_NOTE_MAX}
                  placeholder="What is wrong here?"
                  aria-label={`Note for mark ${m.n}`}
                />
              </div>
              <IconButton label={`Remove mark ${m.n}`} size="sm" onClick={() => props.onRemoveMark(m.id)}>
                <X aria-hidden="true" />
              </IconButton>
            </li>
          ))}
        </ol>
      ) : null}

      <div className={actions}>
        <Button
          variant="secondary"
          size="sm"
          className={actionButton}
          onClick={props.onPoint}
          disabled={props.elsewhere}
        >
          <MousePointerClick aria-hidden="true" />
          {marks.length > 0 ? 'Mark more' : 'Point at it'}
        </Button>
        {props.canCapture ? (
          <Button
            variant="secondary"
            size="sm"
            className={actionButton}
            onClick={props.onCapture}
            disabled={full || props.capturing || props.elsewhere}
          >
            <Camera aria-hidden="true" />
            Screenshot
          </Button>
        ) : null}
        <Button
          variant="secondary"
          size="sm"
          className={actionButton}
          onClick={() => fileRef.current?.click()}
          disabled={full}
        >
          <ImagePlus aria-hidden="true" />
          {props.canCapture ? 'Image' : 'Attach an image'}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) props.onAttach(file);
          }}
        />
      </div>

      {props.canCapture ? null : (
        <p className={caption}>
          Screenshots do not work in this browser. Take one with your device, then attach it as an image.
        </p>
      )}

      {draft.shots.length > 0 ? (
        <ul aria-label="Screenshots" className={css({ display: 'flex', gap: '3' })}>
          {draft.shots.map((src, i) => (
            <li key={src.slice(-40)} className={css({ position: 'relative' })}>
              {/* eslint-disable-next-line @next/next/no-img-element -- a data URL, not a page asset */}
              <img
                src={src}
                alt={`Screenshot ${i + 1}`}
                className={css({
                  height: '20',
                  width: 'auto',
                  maxW: '28',
                  objectFit: 'cover',
                  borderRadius: 'control',
                  boxShadow: '0 0 0 1px token(colors.imageEdge)'
                })}
              />
              <IconButton
                label={`Remove screenshot ${i + 1}`}
                size="sm"
                variant="secondary"
                className={css({
                  position: 'absolute',
                  top: '-2',
                  right: '-2',
                  minW: '7',
                  minH: '7',
                  borderRadius: 'full'
                })}
                onClick={() => props.onRemoveShot(i)}
              >
                <X aria-hidden="true" />
              </IconButton>
            </li>
          ))}
        </ul>
      ) : null}

      <div>
        <button
          type="button"
          aria-expanded={showContext}
          onClick={() => setShowContext((v) => !v)}
          className={linkButton}
        >
          {showContext ? 'Hide what is sent with it' : 'What is sent with it'}
        </button>
        {showContext ? (
          <p className={cx(caption, css({ mt: '2' }))}>
            The page ({props.page}), your account address, your screen size, colour scheme and browser, and the last few
            errors on this page, with email addresses removed. Not the part of the page address after a question mark.
            The site adds its own version.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function Sent({ onAnother, onClose }: { onAnother: () => void; onClose: () => void }) {
  return (
    <div className={css({ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2', py: '4' })}>
      <p className={css({ textStyle: 'heading', margin: '0' })}>Flag sent</p>
      <p className={cx(caption, css({ textAlign: 'center' }))}>
        Follow it under Your flags. Its status changes when it is seen and when it is resolved.
      </p>
      <div className={css({ display: 'flex', gap: '2', pt: '2' })}>
        <Button variant="secondary" onClick={onAnother}>
          Flag another
        </Button>
        <Button onClick={onClose}>Close</Button>
      </div>
    </div>
  );
}

/** The tester's flags, newest first, each with its status and the admin's note. */
function YourFlags({ mine }: { mine: MyFlags }) {
  const list = mine.items;
  if (!list) return <p className={caption}>Loading your flags.</p>;
  if (list.length === 0) return <p className={caption}>You have not sent a flag yet.</p>;
  return (
    <div className={stack}>
      <ul
        className={css({
          display: 'flex',
          flexDirection: 'column',
          '& > li + li': { borderTopWidth: '1px', borderColor: 'rule' }
        })}
      >
        {list.map((f) => (
          <li key={f.id} className={css({ display: 'flex', flexDirection: 'column', gap: '1', py: '3' })}>
            <div className={row}>
              <Badge tone={STATUS_TONE[f.status]}>{STATUS_LABEL[f.status]}</Badge>
              <span className={caption}>
                {KIND_LABEL[f.kind]}, {when(f.createdAt)}
              </span>
            </div>
            <p className={css({ textStyle: 'body', margin: '0', lineClamp: '2' })}>{f.message}</p>
            <p className={mono}>{f.path}</p>
            {f.resolutionNote ? <p className={caption}>{f.resolutionNote}</p> : null}
          </li>
        ))}
      </ul>
      {mine.hasMore ? (
        <Button variant="secondary" block loading={mine.loadingMore} onClick={mine.loadMore}>
          Show more ({list.length} of {mine.total})
        </Button>
      ) : null}
    </div>
  );
}

/** A small control row helper, for the tools' own overlays. */
export function ToolOverlay({ className, children }: { className: string; children?: ReactNode }) {
  return (
    <div {...{ [TOOL_ATTRIBUTE]: '' }} className={className} aria-hidden={children ? undefined : true}>
      {children}
    </div>
  );
}
