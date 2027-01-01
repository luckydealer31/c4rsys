import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { ApiError } from "../api/client";
import { Icon, type IconName } from "./icons";

/** Shows a refusal by its translation key; the server text is never shown (A08). */
export function ErrorMessage({ error }: { error: ApiError | null }) {
  const { t } = useTranslation();
  if (!error) return null;
  const key = `errors.${error.code.toLowerCase()}`;
  const text = t(key, {
    field: error.field ?? "",
    ...error.params,
    defaultValue: t("errors.unknown", { code: error.code }),
  });
  return (
    <div className="alert error" role="alert">
      {text}
    </div>
  );
}

export function Field({
  label,
  children,
  hint,
  hintTitle,
  info,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
  /** Shown when the pointer is over the hint: the full name behind a short record. */
  hintTitle?: string;
  /** An explanation under the «i» beside the label, instead of a note always printed
   * (decision of 16.11.2026). */
  info?: string;
}) {
  return (
    <label className="field">
      <span>
        {label}
        {info ? <Info text={info} /> : null}
      </span>
      {children}
      {hint ? (
        <small className="muted" title={hintTitle}>
          {hint}
        </small>
      ) : null}
    </label>
  );
}

/** A small «i» beside a field or a title (decision of 16.11.2026): an explanation is shown
 * when the pointer is over it or it has the focus, instead of a note always printed on the
 * screen. */
export function Info({ text }: { text: string }) {
  const mark = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties>({ visibility: "hidden" });
  // The explanation is put where it is seen whole (found on 18.11.2026: in a window it went
  // beyond the edge and was cut): under the mark, moved inside the screen; above the mark when
  // there is no room below. It is fixed to the screen, so a window does not cut it.
  useLayoutEffect(() => {
    if (!open || !mark.current || !pop.current) return;
    const at = mark.current.getBoundingClientRect();
    const size = pop.current.getBoundingClientRect();
    const edge = 8;
    const left = Math.min(Math.max(edge, at.left + at.width / 2 - size.width / 2), window.innerWidth - size.width - edge);
    const below = at.bottom + 6;
    const top = below + size.height > window.innerHeight - edge ? Math.max(edge, at.top - size.height - 6) : below;
    setPlace({ left, top, visibility: "visible" });
  }, [open, text]);
  const hide = () => {
    setOpen(false);
    setPlace({ visibility: "hidden" });
  };
  return (
    <span
      ref={mark}
      className="info-tip"
      tabIndex={0}
      role="note"
      aria-label={text}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={hide}
      onFocus={() => setOpen(true)}
      onBlur={hide}
    >
      i
      {open ? (
        <span ref={pop} className="info-pop" style={place} aria-hidden="true">
          {text}
        </span>
      ) : null}
    </span>
  );
}

/** A switch: on to the right and green, off to the left (customer's decision of 16.11.2026).
 * `name` is what it switches, said to a screen reader; the words beside it say the state. */
export function Switch({
  name,
  checked,
  onChange,
  children,
}: {
  name: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="switch">
      <span className="switch-box">
        <input
          type="checkbox"
          role="switch"
          aria-label={name}
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="switch-track" aria-hidden="true" />
      </span>
      <span>{children}</span>
    </label>
  );
}

/** A field with its caption inside the box, above the value (customer's decision of
 * 14.11.2026): takes no line of its own. */
export function FloatField({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="float-field">
      <span>{label}</span>
      {children}
      {hint ? <small className="muted">{hint}</small> : null}
    </label>
  );
}

export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="card">
      {title ? <h2>{title}</h2> : null}
      {children}
    </section>
  );
}

/** A filter of one list drawn as tabs under the tabs of the section — «All» and the kinds — the
 * same in every list (customer's decision of 11.12.2026, by the look of the park). */
export function FilterTabs<K extends string>({
  label,
  items,
  value,
  onChange,
}: {
  label?: string;
  items: [K, string][];
  value: K;
  onChange: (key: K) => void;
}) {
  return (
    <div className="tabs left" role="group" aria-label={label}>
      {items.map(([key, text]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          className={value === key ? "active" : undefined}
          onClick={() => onChange(key)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** The arrow of the order of a list — one everywhere (customer's decision of 11.12.2026): up —
 * from the first to the last (A→Z, 1→9, the earliest first), down — the other way. `idle` — the
 * list is not ordered by this column yet: the arrow is pale. It stands before the name of what
 * the list is ordered by. */
export function SortArrow({ down, idle = false }: { down: boolean; idle?: boolean }) {
  return (
    <svg
      className={`sort-arrow${down ? " down" : ""}${idle ? " idle" : ""}`}
      data-direction={idle ? "none" : down ? "down" : "up"}
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {/* A thin arrow: a bold one did not go with the text (customer's remark of 11.12.2026). */}
      <path d="M12 20V4M5 11l7-7 7 7" />
    </svg>
  );
}

export function Loading() {
  const { t } = useTranslation();
  return <p className="muted">{t("common.loading")}</p>;
}

/** § 4.3.2: archiving the last tariff, standalone service or service work leaves a location not
 * configured — allowed after this warning; existing operations go on. */
export function UnconfiguredConfirm({
  error,
  pending,
  onConfirm,
}: {
  error: ApiError | null;
  pending: boolean;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  if (error?.code !== "CONTEXT_WOULD_BE_UNCONFIGURED") return null;
  return (
    <div className="alert warn">
      <p>{t("common.unconfigured_warning", { locations: (error.params.locations as string[] | undefined)?.join(", ") ?? "" })}</p>
      <button type="button" className="danger" disabled={pending} onClick={onConfirm}>
        {t("common.archive_anyway")}
      </button>
    </div>
  );
}

/** A small action of a row shown by an icon; the label is its tooltip and its accessible name
 * (customer's decision of 11.11.2026: rows carry small icons, not large buttons). */
export function IconButton({
  icon,
  label,
  onClick,
  disabled = false,
  primary = false,
  tip = false,
}: {
  icon: IconName;
  label: string;
  /** The name is shown at once under the button, not after the pause of the browser. */
  tip?: boolean;
  onClick: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <button
      type="button"
      className={primary ? "icon-button primary" : "icon-button"}
      title={tip ? undefined : label}
      data-tip={tip ? label : undefined}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} size={18} />
    </button>
  );
}

/** The end of a short form that opened in its place: a tick does it, a cross folds it back
 * (customer's remark of 16.12.2026). The names are the tooltips and the accessible names. */
export function TickCross({
  confirm,
  cancel,
  onConfirm,
  onCancel,
  disabled = false,
  submit = false,
}: {
  confirm: string;
  cancel: string;
  /** Not needed in a form the tick submits. */
  onConfirm?: () => void;
  onCancel: () => void;
  disabled?: boolean;
  submit?: boolean;
}) {
  return (
    <div className="actions tick-cross">
      <button
        type={submit ? "submit" : "button"}
        className="icon-button primary"
        title={confirm}
        aria-label={confirm}
        disabled={disabled}
        onClick={onConfirm}
      >
        <Icon name="check" size={18} />
      </button>
      <IconButton icon="close" label={cancel} onClick={onCancel} />
    </div>
  );
}

/** A window over the page for a short form; closed by its cross, Esc or a click outside. */
export function Modal({
  title,
  onClose,
  children,
  wide = false,
  roomy = false,
  cross = true,
  centered = false,
  info,
  beside,
  quietTitle = false,
}: {
  /** What stands in the line of the title, at its right: the state of what the window shows. */
  beside?: ReactNode;
  /** The title is not drawn — the window begins with its contents, which name it themselves
   * (a field with the name of what is changed); what stands beside the title stays in the
   * corner. The title still names the window for a screen reader. */
  quietTitle?: boolean;
  title: string;
  /** An explanation under the «i» beside the title. */
  info?: string;
  onClose: () => void;
  children: ReactNode;
  /** Without the cross. Every window has it since the customer's decision of 10.12.2026 — it
   * stands outside the window, and «Cancel» beside the action is not kept. */
  cross?: boolean;
  /** For a picture or a page of a document: as wide as the screen allows. */
  wide?: boolean;
  /** For a form with three fields in a line. */
  roomy?: boolean;
  /** In the middle of the screen — for a small window whose contents do not grow (customer's
   * remark of 09.12.2026); the others keep their top still. */
  centered?: boolean;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
      // The «i» beside the title is the first thing to take the focus, and its explanation
      // would open by itself over the contents: the focus stays on the window.
      if (info) dialog.focus();
    }
    return () => dialog?.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <dialog
      ref={ref}
      className={`${wide ? "modal modal-wide" : roomy ? "modal modal-roomy" : "modal"}${centered ? " modal-centered" : ""}`}
      aria-label={title}
      tabIndex={info ? -1 : undefined}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
    >
      {/* The cross stands outside the window, beside its corner — on what is around it, where
          any press closes the window (customer's decision of 10.12.2026, for every window). */}
      {cross ? (
        <span className="modal-out-cross">
          <IconButton icon="close" label={t("common.cancel")} onClick={onClose} />
        </span>
      ) : null}
      <div className="modal-body">
        <div className={`${beside ? "page-head with-beside" : "page-head"}${quietTitle ? " head-quiet" : ""}`}>
          <h2 style={{ margin: 0 }} className={quietTitle ? "sr-only" : undefined}>
            {title}
            {info ? <Info text={info} /> : null}
          </h2>
          {beside}
        </div>
        {children}
      </div>
    </dialog>
  );
}

/** An ID under a title: small, without a caption; a click copies it (customer's decision of
 * 02.12.2026). */
export function CopyId({ id }: { id: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="copy-id"
      data-testid="copy-id"
      title={t("persons.copy_id")}
      onClick={() => {
        void navigator.clipboard?.writeText(id);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? t("persons.copied") : id}
    </button>
  );
}
