// Reads a view from the worker, again on every change it reports and on a timer. Only the newest read is shown: a slow
// answer must not replace a newer one. The floor, the dock and the ledger use it.
import { useCallback, useEffect, useRef, useState } from "react";
import { onChanged } from "../orca";

export function useRead<T>(read: () => Promise<T>, everyMs: number): { value: T | null; error: string | null; load(): void } {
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
    load();
    const stop = onChanged(() => load());
    const timer = setInterval(load, everyMs);
    return () => {
      stop();
      clearInterval(timer);
    };
  }, [load, everyMs]);
  return { value, error, load };
}
