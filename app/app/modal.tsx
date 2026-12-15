'use client';

import { useEffect, useRef, type ReactNode } from 'react';

export function Modal({ labelId, onDismiss, className, children }: {
  labelId: string;
  onDismiss: () => void;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog ref={ref} aria-labelledby={labelId} className={className} onCancel={(event) => {
      event.preventDefault();
      onDismiss();
    }}>{children}</dialog>
  );
}
