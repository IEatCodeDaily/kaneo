import { useEffect, useRef, useState } from "react";

/**
 * Keeps the search box and the URL's `?q=` in step (KFL-445). Typing reaches
 * the URL after a pause and rewrites the current history entry; a discrete
 * edit (chip, clear) goes at once and adds one. A query that did not come
 * from this box (saved search, Back) replaces the text and drops whatever
 * was still waiting, so a late keystroke cannot undo a click.
 */
export function useQueryBox(
  q: string,
  go: (q: string, replace: boolean) => void,
) {
  const [input, setInput] = useState(q);
  const sent = useRef(q);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    if (q === sent.current) return;
    clearTimeout(timer.current);
    sent.current = q;
    setInput(q);
  }, [q]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const send = (next: string, replace: boolean) => {
    sent.current = next;
    go(next, replace);
  };
  const type = (next: string) => {
    setInput(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => send(next, true), 300);
  };
  const commit = (next: string) => {
    clearTimeout(timer.current);
    setInput(next);
    send(next, false);
  };
  return { input, type, commit };
}
