"use client";

import { useEffect, useRef, useState, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import { useFormStatus } from "react-dom";

export function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={`${className} shrink-0 animate-spin`} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" className="opacity-25" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

type Props = Omit<ComponentProps<"button">, "type" | "children"> & {
  children: ReactNode;
  // Shown with a spinner while this button's action runs, e.g. "Sending…".
  pendingText?: ReactNode;
};

// A submit button that shows a spinner while its form is working and can't be
// pressed again until the action finishes. Every button in the same form is
// disabled while any of them runs, so one click makes one draft or one email.
export function SubmitButton({ children, pendingText, disabled, onClick, className, ...rest }: Props) {
  const { pending } = useFormStatus();
  const [clicked, setClicked] = useState(false);
  const busy = useRef(false);
  const wasPending = useRef(false);

  useEffect(() => {
    if (pending) wasPending.current = true;
    else if (wasPending.current) {
      wasPending.current = false;
      busy.current = false;
      setClicked(false);
    }
  }, [pending]);

  function handleClick(e: MouseEvent<HTMLButtonElement>) {
    // A second click that lands before React re-renders the button as disabled.
    if (busy.current) {
      e.preventDefault();
      return;
    }
    onClick?.(e);
    if (e.defaultPrevented) return;
    busy.current = true;
    setClicked(true);
    // If the form never submitted (for example a required field is empty), unlock again.
    setTimeout(() => {
      if (!wasPending.current) {
        busy.current = false;
        setClicked(false);
      }
    }, 1500);
  }

  const working = pending && clicked;
  return (
    <button
      {...rest}
      type="submit"
      disabled={disabled || pending}
      aria-busy={working || undefined}
      onClick={handleClick}
      className={`${className ?? ""} ${pending ? "cursor-wait" : ""}`}
    >
      {working ? (
        <span className="inline-flex items-center gap-2">
          <Spinner />
          {pendingText ?? children}
        </span>
      ) : (
        children
      )}
    </button>
  );
}
