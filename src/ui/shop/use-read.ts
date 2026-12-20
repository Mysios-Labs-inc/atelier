// Reads a view from the worker, again on every change it reports and on a timer. Only the newest read is shown: a slow
// answer must not replace a newer one. The floor, the dock and the ledger use it. `whileVisible` asks only while the
// page can be seen, and again as it comes back: the dock's worker reads GitHub each minute only while a page asks.
import { useCallback, useEffect, useRef, useState } from "react";
import { onChanged } from "../orca";

export function useRead<T>(read: () => Promise<T>, everyMs: number, options: { whileVisible?: boolean } = {}): { value: T | null; error: string | null; load(): void } {
  const whileVisible = options.whileVisible === true;
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const reader = useRef(read);
  reader.current = read;
  const load = useCallback(() => {
    const request = ++latest.current;
    reader.current().then((next) => {
      if (request !== latest.current) return;
      setValue(next);
      setError(null);
    }, (reason: unknown) => {
      if (request === latest.current) setError(reason instanceof Error ? reason.message : String(reason));
    });
  }, []);
  useEffect(() => {
    const ask = () => {
      if (!whileVisible || document.visibilityState !== "hidden") load();
    };
    ask();
    const stop = onChanged(ask);
    const timer = setInterval(ask, everyMs);
    if (whileVisible) document.addEventListener("visibilitychange", ask);
    return () => {
      stop();
      clearInterval(timer);
      if (whileVisible) document.removeEventListener("visibilitychange", ask);
    };
  }, [load, everyMs, whileVisible]);
  return { value, error, load };
}
