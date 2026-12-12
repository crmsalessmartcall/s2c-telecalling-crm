"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Live call timer: starts the first time the agent taps Call for a lead and
// keeps running until reset (next lead / screen closed).
export function useCallTimer() {
  const [startedAt, setStartedAt] = useState(null);
  const [seconds, setSeconds] = useState(0);
  const startedRef = useRef(null);

  useEffect(() => {
    startedRef.current = startedAt;
    if (!startedAt) {
      setSeconds(0);
      return undefined;
    }
    const tick = () =>
      setSeconds(Math.max(0, Math.round((Date.now() - startedAt) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [startedAt]);

  const start = useCallback(() => {
    setStartedAt((prev) => prev || Date.now());
  }, []);

  const reset = useCallback(() => setStartedAt(null), []);

  // Seconds since the call was placed (0 if no call was placed).
  const getElapsed = useCallback(() => {
    const s = startedRef.current;
    return s ? Math.max(1, Math.round((Date.now() - s) / 1000)) : 0;
  }, []);

  return { seconds, started: Boolean(startedAt), start, reset, getElapsed };
}

export function formatCallClock(totalSeconds) {
  const s = Math.max(0, Math.round(Number(totalSeconds) || 0));
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}
