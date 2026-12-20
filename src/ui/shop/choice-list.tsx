// A dropdown drawn in the shop's own look, in place of the system's <select> menu: a button that shows the choice and
// opens a list below it, in groups, each row a name with a muted note at its right and a brass mark on what waits on
// the master. A listbox for assistive tech (the button names it, the focused row is its active descendant); from the
// keyboard: the arrows, Home and End move, Enter or Space chooses, Escape and Tab close, typing jumps to a name (one
// letter pressed again steps through the names that start with it). A press outside, or focus leaving, closes it. The
// highlight follows a choice by its id, so a refresh that adds or drops rows keeps it on the same one. A row marked
// `reveal` is not a choice but more rows: picking it asks for them and keeps the list open. Nothing animates.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "../kit";

export interface Choice {
  id: string;
  name: string;
  /** Muted, at the row's right: when, or where. */
  note: string;
  /** It waits on the master: a brass mark. */
  waits: boolean;
  /** Not a choice: picking it calls onReveal for more rows, and the list stays open. */
  reveal?: boolean;
}

export interface ChoiceGroup {
  label: string;
  choices: Choice[];
}

/** Typed letters within this long of each other make one search. */
const TYPED_MS = 700;

/** `waitsText` is what a screen reader says for the brass mark. */
export function ChoiceList({ labelId, groups, value, waitsText, onChange, onReveal }: { labelId: string; groups: readonly ChoiceGroup[]; value: string; waitsText: string; onChange(id: string): void; onReveal?(): void }) {
  const base = useId();
  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", at: 0 });
  /** The keyboard or opening moved the highlight: bring its row into view (the pointer's moves do not scroll). */
  const reveal = useRef(false);
  const shown = groups.filter((group) => group.choices.length > 0);
  const flat = shown.flatMap((group) => group.choices);
  const chosen = Math.max(0, flat.findIndex((choice) => choice.id === value));
  const found = flat.findIndex((choice) => choice.id === activeId);
  // The highlighted row left (a refresh dropped it): the chosen one is highlighted instead.
  const active = found >= 0 ? found : chosen;
  const current = flat[chosen];
  const optionId = (index: number) => `${base}-o${index}`;
  const mark = (choice: Choice) => (choice.waits ? <span className="s-choice-mark" aria-hidden="true" /> : null);
  const spoken = (choice: Choice) => (choice.waits ? <span className="s-sr">, {waitsText}</span> : null);
  const setActive = (index: number, byKeyboard: boolean) => {
    reveal.current = byKeyboard;
    setActiveId(flat[index]?.id ?? null);
  };

  useEffect(() => {
    if (!open) return;
    list.current?.focus({ preventScroll: true });
    const away = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    const leave = () => setOpen(false);
    document.addEventListener("pointerdown", away);
    window.addEventListener("blur", leave);
    return () => {
      document.removeEventListener("pointerdown", away);
      window.removeEventListener("blur", leave);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !reveal.current) return;
    reveal.current = false;
    const row = document.getElementById(optionId(active));
    const box = list.current;
    if (!row || !box) return;
    // Within the list only: scrollIntoView would scroll the page under it too. The first row brings back the heading above it.
    if (active === 0) box.scrollTop = 0;
    else if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight;
  }, [open, active]);

  if (!current) return null;

  const show = () => {
    setActive(chosen, true);
    setOpen(true);
  };
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };
  const choose = (index: number) => {
    const picked = flat[index];
    if (picked?.reveal) {
      onReveal?.();
      return;
    }
    close(true);
    if (picked && picked.id !== value) onChange(picked.id);
  };
  const typing = () => typed.current.text !== "" && Date.now() - typed.current.at < TYPED_MS;
  /**
   * The next row whose name starts with what was typed: from the active row while a word grows, from the row after it
   * for a new search or one letter pressed again (which steps through the names that start with it).
   */
  const jump = (key: string) => {
    const text = (typing() ? typed.current.text : "") + key.toLowerCase();
    typed.current = { text, at: Date.now() };
    const needle = [...text].every((letter) => letter === text[0]) ? text[0]! : text;
    const from = needle.length > 1 ? active : active + 1;
    for (let step = 0; step < flat.length; step += 1) {
      const index = (from + step) % flat.length;
      if (flat[index]!.name.toLowerCase().startsWith(needle)) return setActive(index, true);
    }
  };

  const onButtonKey = (event: KeyboardEvent) => {
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
      event.preventDefault();
      show();
    }
  };
  const onListKey = (event: KeyboardEvent) => {
    const last = flat.length - 1;
    const moves: Record<string, number> = { ArrowDown: Math.min(last, active + 1), ArrowUp: Math.max(0, active - 1), Home: 0, End: last, PageDown: Math.min(last, active + 8), PageUp: Math.max(0, active - 8) };
    if (event.key in moves) {
      event.preventDefault();
      setActive(moves[event.key]!, true);
    } else if (event.key === " " && typing()) {
      // A space inside a name being typed searches on; it does not choose.
      event.preventDefault();
      jump(" ");
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      choose(active);
    } else if (event.key === "Escape") {
      event.preventDefault();
      close(true);
    } else if (event.key === "Tab") {
      close(false);
    } else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      jump(event.key);
    }
  };

  let index = -1;
  return (
    <div className="s-choice" ref={root}>
      <button type="button" ref={button} id={`${base}-b`} className="s-choice-btn" aria-haspopup="listbox" aria-expanded={open} aria-labelledby={`${labelId} ${base}-b`} onClick={() => (open ? close(false) : show())} onKeyDown={onButtonKey}>
        {mark(current)}
        <span className="s-choice-name">{current.name}{spoken(current)}</span>
        <Icon name="down" size={12} />
      </button>
      {open ? (
        <div className="s-choice-list" role="listbox" ref={list} tabIndex={-1} aria-labelledby={labelId} aria-activedescendant={optionId(active)} onKeyDown={onListKey} onBlur={(event) => {
          if (!(event.relatedTarget instanceof Node && root.current?.contains(event.relatedTarget))) setOpen(false);
        }}>
          {shown.map((group, groupIndex) => (
            <div key={group.label} role="group" aria-labelledby={`${base}-g${groupIndex}`}>
              <div className="s-choice-group" id={`${base}-g${groupIndex}`} role="presentation">{group.label}</div>
              {group.choices.map((choice) => {
                index += 1;
                const at = index;
                return (
                  <div key={choice.id} id={optionId(at)} role="option" aria-selected={at === chosen} className={`s-choice-opt${at === active ? " active" : ""}${choice.reveal ? " reveal" : ""}`} onPointerMove={() => at !== active && setActive(at, false)} onClick={() => choose(at)}>
                    <span className="s-choice-check" aria-hidden="true">{at === chosen ? <Icon name="check" size={12} /> : null}</span>
                    {mark(choice)}
                    <span className="s-choice-name">{choice.name}{spoken(choice)}</span>
                    <span className="s-choice-note">{choice.note}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
