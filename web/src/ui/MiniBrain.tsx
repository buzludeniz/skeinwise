// The mini-brain at the foot of the rail: a small flat sketch of the record's clusters on every view but Brain, so the
// brain is one glance and one click away. The whole sketch is one button that opens the Brain. It draws the model the
// brain already loaded (useBrainModel) with Canvas 2D, and fetches nothing. It draws again when the model, the theme,
// its size or the screen's pixel ratio changes, and never animates, so reduced motion asks nothing more of it. The
// rail, and so the sketch, is gone in compact windows. The marks come from miniBrain.ts.
//
// It takes only spare room: 72 px tall at most, it is the first thing in the rail to give way in a short window
// (s7.css), and under MIN_HEIGHT it steps out of sight, the Tab order and the accessibility tree, keeping its slot so
// it comes back when the room does.

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { go } from '../actions.ts';
import { useBrainModel } from '../brain/useBrain.ts';
import { miniMarks, type MiniModel } from '../miniBrain.ts';
import { useApp } from '../store.ts';
import '../styles/s7.css';

/** Below this height, in CSS pixels, the sketch is too small to read, and it steps out. */
const MIN_HEIGHT = 40;

export function MiniBrain() {
  const view = useApp((s) => s.view);
  const model = useBrainModel();
  // Not on the Brain, where the brain itself is showing, and not before the record holds an entry.
  if (view === 'brain' || !model || model.input.points.length <= model.hubs.length) return null;
  return <SketchButton model={model} />;
}

function SketchButton({ model }: { model: MiniModel }) {
  const button = useRef<HTMLButtonElement>(null);
  const [out, setOut] = useState(false);

  useLayoutEffect(() => {
    const el = button.current;
    if (!el) return;
    const measure = () => {
      // Stepped out, it gives the rail's gap back through a negative margin (s7.css), so its slot is that much taller
      // than it would be showing. Adding the margin measures it as it would show, so it comes back only when it would
      // still be MIN_HEIGHT tall, and doesn't flicker at the edge.
      const showing = el.getBoundingClientRect().height + parseFloat(getComputedStyle(el).marginBottom);
      setOut(showing < MIN_HEIGHT);
    };
    const sized = new ResizeObserver(measure);
    sized.observe(el, { box: 'border-box' });
    return () => sized.disconnect();
  }, []);

  return (
    <button
      type="button"
      ref={button}
      class={`mini-brain${out ? ' out' : ''}`}
      aria-label="Open the Brain"
      title="Open the Brain (1)"
      onClick={() => go('brain')}
    >
      <Sketch model={model} />
    </button>
  );
}

function Sketch({ model }: { model: MiniModel }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const themeKey = useApp((s) => s.config?.appearance.theme ?? 'dusk');

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const draw = () => {
      const ratio = window.devicePixelRatio || 1;
      const w = el.clientWidth;
      const h = el.clientHeight;
      el.width = Math.round(w * ratio);
      el.height = Math.round(h * ratio);
      const ctx = el.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, w, h);
      for (const mark of miniMarks(model, w, h)) {
        ctx.fillStyle = mark.color;
        ctx.beginPath();
        ctx.arc(mark.x, mark.y, mark.r, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    draw();
    const sized = new ResizeObserver(draw);
    sized.observe(el);
    // A move to a screen with another pixel ratio: draw again, sharp for that screen, and watch for the next move.
    let screen: MediaQueryList | null = null;
    const onRatio = () => {
      draw();
      watchRatio();
    };
    const watchRatio = () => {
      screen?.removeEventListener('change', onRatio);
      screen = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      screen.addEventListener('change', onRatio);
    };
    watchRatio();
    return () => {
      sized.disconnect();
      screen?.removeEventListener('change', onRatio);
    };
  }, [model, themeKey]);

  return <canvas ref={canvas} class="mini-brain-sketch" aria-hidden="true" />;
}
