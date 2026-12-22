import { useEffect, useState, type ReactNode } from "react";

/**
 * A card that folds to one row: its name, the value now in use, and a dot when
 * something in it was changed. Which cards are open is remembered.
 */
export function Fold(props: {
  /** Names the card in storage. */
  id: string;
  title: string;
  /** Shown on the row, so the card need not be opened to be read. */
  value?: string;
  changed?: boolean;
  /** Something here needs the host: the card opens by itself, and folds again once it is solved. */
  alert?: boolean;
  children: ReactNode;
}) {
  const key = `layout.fold.${props.id}`;
  const [open, setOpen] = useState(() => localStorage.getItem(key) === "open");

  useEffect(() => {
    if (!props.alert) {
      setOpen(localStorage.getItem(key) === "open");
      return;
    }
    // Not for a blip, such as one lost poll or the moment before the library is read.
    const timer = window.setTimeout(() => setOpen(true), 4000);
    return () => window.clearTimeout(timer);
  }, [props.alert, key]);

  return (
    <details className={`set-card fold${props.alert ? " is-alert" : ""}`} open={open}>
      <summary
        onClick={(event) => {
          event.preventDefault();
          localStorage.setItem(key, open ? "closed" : "open");
          setOpen(!open);
        }}
      >
        <h3>{props.title}</h3>
        {props.changed && <span className="fold-dot" role="img" aria-label="ปรับค่าไว้" />}
        {props.value && <span className="fold-value">{props.value}</span>}
      </summary>
      <div className="fold-body">{props.children}</div>
    </details>
  );
}
