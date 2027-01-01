/** Moving graphs for the numbers reached. Everything stands still for people who ask their
 * computer for less motion. */
import { useEffect, useRef, useState } from 'react';
import { TONE_LABEL, type Tone } from './tone';

const still = () =>
  typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Runs from the number shown before to the new one. */
export function useCount(target: number, ms = 1100): number {
  const [value, setValue] = useState(() => (still() ? target : 0)),
    now = useRef(value);
  useEffect(() => {
    if (still() || !Number.isFinite(target)) {
      now.current = target;
      return setValue(target);
    }
    const from = now.current,
      start = performance.now();
    let frame = requestAnimationFrame(function step(t) {
      const p = Math.min(Math.max((t - start) / ms, 0), 1);
      now.current = p === 1 ? target : from + (target - from) * (1 - (1 - p) ** 4);
      setValue(now.current);
      if (p < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [target, ms]);
  return value;
}

/** "5.2%", "1,204" or "–": counts up the number and keeps what is around it. */
export function Counting({ text }: { text: string }) {
  const m = text.match(/^([+-]?)([\d,]+(?:\.(\d+))?)(%?)$/),
    value = useCount(m ? Number(m[2].replace(/,/g, '')) : 0);
  if (!m) return <>{text}</>;
  const digits = m[3]?.length || 0;
  return (
    <>
      <span aria-hidden="true">
        {m[1]}
        {value.toLocaleString('en-US', {
          minimumFractionDigits: digits,
          maximumFractionDigits: digits,
        })}
        {m[4]}
      </span>
      <span className="sr-only">{text}</span>
    </>
  );
}

const R = 74,
  SWEEP = 270,
  point = (share: number, r = R): [number, number] => {
    const a = ((135 + SWEEP * share) * Math.PI) / 180;
    return [90 + r * Math.cos(a), 90 + r * Math.sin(a)];
  },
  arc = (from: number, to: number, r = R) => {
    const [x1, y1] = point(from, r),
      [x2, y2] = point(to, r);
    return `M${x1} ${y1}A${r} ${r} 0 ${(to - from) * SWEEP > 180 ? 1 : 0} 1 ${x2} ${y2}`;
  };

/** A dial: how much is reached, the target marked on the rim, the colour saying if it is enough. */
export function Dial({
  percent,
  text,
  target,
  full = 100,
  tone,
  label,
  detail,
  more,
  verdict = TONE_LABEL[tone],
  selected,
  onSelect,
}: {
  percent: number;
  /** The percentage in words: "<1%", "5.2%" or "–". */
  text: string;
  target: number;
  /** The percentage at the end of the dial. */
  full?: number;
  tone: Tone;
  label: string;
  detail: string;
  /** Shown instead of the detail while pointing at the dial. */
  more: string;
  /** What the colour means here, when it is not about a target. */
  verdict?: string;
  selected: boolean;
  onSelect: () => void;
}) {
  const share = useCount(Math.min(percent / full, 1)),
    goal = target / full,
    [hx, hy] = point(share),
    [t1, t2] = [point(goal, R - 11), point(goal, R + 11)];
  return (
    <button
      type="button"
      className={`dial tone-${tone}`}
      aria-pressed={selected}
      onClick={onSelect}
      aria-label={`${label}: ${text}. ${detail}. ${more}. ${verdict}.`}
    >
      <svg viewBox="0 0 180 168" aria-hidden="true">
        {/* The scale itself: where red, orange and green begin. */}
        <path className="rim bad" d={arc(0, goal / 2 - 0.008, R + 13)} />
        <path className="rim near" d={arc(goal / 2 + 0.008, goal - 0.008, R + 13)} />
        <path className="rim good" d={arc(goal + 0.008, 1, R + 13)} />
        <path className="track" d={arc(0, 1)} />
        {share > 0.002 && <path className="value" d={arc(0, share)} />}
        <line className="goal" x1={t1[0]} y1={t1[1]} x2={t2[0]} y2={t2[1]} />
        <circle className="halo" cx={hx} cy={hy} r="9" />
        <circle className="head" cx={hx} cy={hy} r="5" />
      </svg>
      <span className="dial-text">
        <strong>
          <Counting text={text} />
        </strong>
        <span>{verdict}</span>
      </span>
      <b>{label}</b>
      <small>
        <span>{detail}</span>
        <span>{more}</span>
      </small>
    </button>
  );
}

/** One column per day, rising one after the other, against the daily maximum. */
export function DayColumns({
  days,
  max,
  limit,
  toneOf,
}: {
  days: { d: string; n: number }[];
  max: number;
  limit: number;
  toneOf: (n: number) => Tone;
}) {
  const top = Math.max(max, ...days.map((x) => x.n)) * 1.12,
    at = (v: number) => `${(v / top) * 100}%`,
    name = (d: string, o: Intl.DateTimeFormatOptions) =>
      new Date(`${d}T12:00:00`).toLocaleDateString(undefined, o),
    every = Math.ceil(days.length / 7);
  return (
    <div className="day-columns" role="group" aria-label="Invitations sent per day">
      <span className="line max" style={{ bottom: at(max) }}>
        <em>Maximum about {max} a day</em>
      </span>
      {limit < max && (
        <span className="line" style={{ bottom: at(limit) }}>
          <em>Your limit: {limit}</em>
        </span>
      )}
      <div>
        {days.map((x, i) => (
          <span
            className={`day tone-${x.n ? toneOf(x.n) : 'none'}`}
            key={x.d}
            tabIndex={0}
            aria-label={`${name(x.d, { month: 'long', day: 'numeric' })}: ${x.n} invitations`}
          >
            <i
              style={{
                height: x.n ? at(x.n) : 3,
                animationDelay: `${(i * 420) / days.length}ms`,
              }}
            />
            {(days.length - 1 - i) % every === 0 && (
              <small>{name(x.d, { month: 'short', day: 'numeric' })}</small>
            )}
            <span className={`day-tip ${i > days.length / 2 ? 'left' : ''}`}>
              <strong>{name(x.d, { weekday: 'short', month: 'short', day: 'numeric' })}</strong>
              {x.n} sent · {Math.round((x.n / max) * 100)}% of the maximum
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}

/** A rate in the colour of the shared scale. */
export function Rated({ text, tone, target }: { text: string; tone: Tone; target: number }) {
  return (
    <span className={`rated tone-${tone}`} title={`${TONE_LABEL[tone]} (target: ${target}%)`}>
      {text}
    </span>
  );
}
