import { useEffect, useRef } from "react";

import alert from "./alert-triangle-drop.svg?raw";
import calendar from "./calendar-flip.svg?raw";
import swap from "./arrow-left-right-push.svg?raw";
import bell from "./bell-ring.svg?raw";
import check from "./check-write.svg?raw";
import images from "./images-deal.svg?raw";
import logout from "./log-out-exit.svg?raw";
import more from "./more-horizontal-wave.svg?raw";
import box from "./package-open.svg?raw";
import sliders from "./sliders-move.svg?raw";
import settings from "./settings-ratchet.svg?raw";
import trash from "./trash-drop.svg?raw";
import undo from "./undo-return.svg?raw";
import unlink from "./unlink-snap.svg?raw";
import wallet from "./wallet-fill.svg?raw";
import wrench from "./wrench-turn.svg?raw";

/** Animated icons from Gentleface (https://gentleface.com, MIT licensed), kept as downloaded:
 * native SVG animation, no script. The drawing rests on its first frame and plays once when the
 * pointer comes to the link or the button it stands in, or when that gets the focus (customer's
 * decision of 11.11.2026). People who ask for reduced motion get the still drawing.
 * `autoplay` — it also plays once by itself when it appears: a drawing that replaces another one
 * under the pointer, or on a screen that has no pointer to come. */
const DRAWINGS = { wallet, settings, bell, box, wrench, swap, check, more, unlink, trash, logout, alert, calendar, images, sliders, undo } as const;
// The part of the loop worth showing once, in seconds — as the source of the icon advises.
const PLAY = {
  wallet: [0.18, 2.5],
  settings: [0.25, 2.1],
  bell: [0.2, 1.5],
  box: [0.25, 2.7],
  wrench: [0.25, 3.1],
  swap: [0.25, 1.3],
  check: [0.25, 1.3],
  more: [0.25, 1.85],
  unlink: [0.2, 1.95],
  trash: [0.2, 1.8],
  logout: [0.25, 1.8],
  alert: [0.2, 2.1],
  calendar: [0.25, 2.2],
  images: [0.3, 2.2],
  sliders: [0.3, 2.4],
  undo: [0.2, 1.9],
} as const;

export type MotionName = keyof typeof DRAWINGS;

export function MotionIcon({ name, size = 20, autoplay = false }: { name: MotionName; size?: number; autoplay?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const span = ref.current;
    const svg = span?.querySelector("svg");
    if (!span || !svg || typeof svg.pauseAnimations !== "function") return;
    svg.pauseAnimations();
    svg.setCurrentTime(0);
    const host: Element = span.closest("a, button, label") ?? span;
    const [from, to] = PLAY[name];
    let timer = 0;
    const play = () => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      window.clearTimeout(timer);
      svg.setCurrentTime(from);
      svg.unpauseAnimations();
      timer = window.setTimeout(() => {
        svg.pauseAnimations();
        svg.setCurrentTime(0);
      }, (to - from) * 1000);
    };
    host.addEventListener("mouseenter", play);
    host.addEventListener("focus", play);
    if (autoplay) play();
    return () => {
      window.clearTimeout(timer);
      host.removeEventListener("mouseenter", play);
      host.removeEventListener("focus", play);
    };
  }, [name, autoplay]);
  const markup = DRAWINGS[name].replace('width="16" height="16"', `class="icon" width="${size}" height="${size}" aria-hidden="true"`);
  return <span ref={ref} style={{ display: "inline-flex" }} dangerouslySetInnerHTML={{ __html: markup }} />;
}
