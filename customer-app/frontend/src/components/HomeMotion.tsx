import {
  createContext, useCallback, useContext, useEffect, useRef, useState,
  type ReactNode, type RefObject,
} from 'react';
import { Maximize2, Pause, Play, X } from 'lucide-react';
import { HomeOfficeMotion, steps } from './HomeOfficeMotion';
import '../home-motion.css';

const seconds = 5;
const duration = steps.length * seconds;
type Player = {
  step: number;
  progress: number;
  running: boolean;
  reduced: boolean;
  seek: (step: number, progress: number, play: boolean) => void;
  visual: RefObject<HTMLDivElement | null>;
  timeline: RefObject<HTMLElement | null>;
};
const MotionContext = createContext<Player | null>(null);

function usePlayer() {
  const player = useContext(MotionContext);
  if (!player) throw new Error('The homepage demo needs a HomeMotion provider.');
  return player;
}

const prefersReduced = () => typeof window !== 'undefined'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// This clock is shared only by the two display blocks. No sample action is
// connected to the real request, auth, payments or booking services.
export function HomeMotion({ children, suspended }: { children: ReactNode; suspended: boolean }) {
  const visual = useRef<HTMLDivElement>(null);
  const timeline = useRef<HTMLElement>(null);
  const [reduced, setReduced] = useState(prefersReduced);
  const [running, setRunning] = useState(!reduced);
  const [position, setPosition] = useState(reduced ? .6 : .14);

  const seek = useCallback((step: number, fraction: number, play: boolean) => {
    setPosition(Math.max(0, Math.min(step + fraction, steps.length - .001)));
    setRunning(play);
  }, []);

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const changed = () => {
      setReduced(media.matches);
      if (media.matches) setRunning(false);
    };
    media.addEventListener('change', changed);
    return () => media.removeEventListener('change', changed);
  }, []);

  useEffect(() => {
    if (suspended || !running) return;
    const visible = new Set<Element>();
    let frame = 0;
    let last = 0;
    function tick(now: number) {
      if (now - last >= 1000 / 24) {
        const delta = Math.min(120, now - last) / (1000 * seconds);
        setPosition(current => (current + delta) % steps.length);
        last = now;
      }
      frame = requestAnimationFrame(tick);
    }
    function resumeIfVisible() {
      cancelAnimationFrame(frame);
      if (!document.hidden && visible.size) {
        last = performance.now();
        frame = requestAnimationFrame(tick);
      }
    }
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      resumeIfVisible();
    });
    if (visual.current) observer.observe(visual.current);
    if (timeline.current) observer.observe(timeline.current);
    document.addEventListener('visibilitychange', resumeIfVisible);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', resumeIfVisible);
    };
  }, [running, suspended]);

  return (
    <MotionContext.Provider value={{
      step: Math.floor(position), progress: position % 1,
      running, reduced, seek, visual, timeline,
    }}>
      {children}
    </MotionContext.Provider>
  );
}

function DemoContent({ expand }: { expand?: () => void }) {
  const { step, progress, running, seek } = usePlayer();
  const label = running ? 'Pause animation' : 'Play animation';
  return (
    <>
      <div className="stage">
        <HomeOfficeMotion step={step} progress={progress} playing={running} seek={seek} />
      </div>
      <div className="phone-controls" role="group" aria-label="Phone demo controls">
        <button type="button" className="playback" aria-label={label} title={label}
          onClick={() => seek(step, progress, !running)}>
          {running ? <Pause /> : <Play />}
        </button>
        <div className="chapters" role="group" aria-label="Select a phone screen">
          {steps.map(({title}, i) => (
            <button key={title} type="button" title={title} aria-label={title} aria-pressed={step === i}
                onClick={() => seek(i, .59, false)}>
              <span className="track"><i style={trackProgress(step + progress - i)} /></span>
            </button>
          ))}
        </div>
        <span aria-hidden="true">{step + 1} / {steps.length}</span>
        {expand && <button type="button" className="expand" aria-label="Expand demo" title="Expand demo" onClick={expand}>
          <Maximize2 />
        </button>}
      </div>
      <p className="sample-note">Interactive demo · No real bookings or payments</p>
    </>
  );
}

function trackProgress(value: number) {
  return { transform: 'scaleX(' + Math.max(0, Math.min(1, value)) + ')' };
}

export function HomeMotionVisual() {
  const { visual, step, progress, seek } = usePlayer();
  const dialog = useRef<HTMLDialogElement>(null);
  const [expanded, setExpanded] = useState(false);

  function expand() {
    setExpanded(true);
    dialog.current?.showModal();
  }

  return (
    <div ref={visual} className="home-motion motion-visual" role="region" aria-label="Interactive Doneeo example">
      <div className="demo" style={expanded ? { visibility: 'hidden' } : undefined}>
        {!expanded && <DemoContent expand={expand} />}
      </div>
      <dialog ref={dialog} aria-label="Doneeo demo" onClose={() => {
        setExpanded(false);
        requestAnimationFrame(() => visual.current?.querySelector<HTMLButtonElement>('.expand')?.focus({preventScroll:true}));
      }}>
        <header>Live phone · {duration} seconds
          <button type="button" aria-label="Close demo" onClick={() => dialog.current?.close()}><X /></button>
        </header>
        {expanded && <>
          <div className="demo"><DemoContent /></div>
          <div className="progressArea">
            {steps[step].title}
            <input aria-label="Seek through the demo" type="range" min="0" max={duration - .01} step=".01"
              value={(step + progress) * seconds} onChange={e => {
                const value = e.currentTarget.valueAsNumber / seconds;
                seek(Math.floor(value), value % 1, false);
              }} />
          </div>
        </>}
      </dialog>
    </div>
  );
}

export function HomeMotionSteps() {
  const { step, progress, seek, reduced, visual, timeline } = usePlayer();
  function jump(i: number) {
    seek(i, .59, false);
    const target = visual.current;
    target?.scrollIntoView({ block: 'center', behavior: reduced ? 'instant' : 'smooth' });
    target?.querySelector<HTMLButtonElement>('.playback')?.focus({preventScroll: true});
  }
  return (
    <section ref={timeline} id="how" className="container process-section home-motion">
      <div className="heading center">
        <h2>How Doneeo <em>gets it done</em> for you</h2>
        <p>“Can you set up my home office by Friday?”</p>
      </div>
      <div className="timeline" role="group" aria-label="Jump to a step in the demo">
        {steps.map(({title, icon: Icon, text}, i) => (
          <button type="button" key={title} aria-pressed={step === i} className={step === i ? 'current' : ''}
            onClick={() => jump(i)}>
            <span className="track"><i style={trackProgress(step + progress - i)} /></span>
            <span className="stepIcon"><Icon size={20} aria-hidden="true" /></span>
            <span><strong>{title}</strong><small>{text}</small></span>
          </button>
        ))}
      </div>
    </section>
  );
}
