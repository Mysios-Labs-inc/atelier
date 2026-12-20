// Reads the board from the worker, again on every change it reports and on a timer for the agents' live states. Only the
// newest read is shown: a slow answer must not replace a newer one.
import { useCallback, useEffect, useRef, useState } from "react";
import type { BoardView } from "../../shared/board";
import { call, onChanged } from "../orca";

/** How often the board is read again when nothing in the runs changed. */
const POLL_MS = 10_000;

export function useBoard(): { view: BoardView | null; error: string | null; load(): void } {
  const [view, setView] = useState<BoardView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const load = useCallback(() => {
    const request = ++latest.current;
    call("board", {}).then((next) => {
      if (request !== latest.current) return;
      setView(next);
      setError(null);
    }, (reason: unknown) => {
      if (request === latest.current) setError(reason instanceof Error ? reason.message : String(reason));
    });
  }, []);
  useEffect(() => {
    load();
    const stop = onChanged(() => load());
    const timer = setInterval(load, POLL_MS);
    return () => {
      stop();
      clearInterval(timer);
    };
  }, [load]);
  return { view, error, load };
}
