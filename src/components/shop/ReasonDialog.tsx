import { useEffect, useId, useRef, useState } from "react";

type Props = {
  title: string;
  action: string;
  missingReason: string;
  onDismiss: () => void;
  onConfirm: (reason: string) => void;
};

export default function ReasonDialog({
  title,
  action,
  missingReason,
  onDismiss,
  onConfirm,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const [invalid, setInvalid] = useState(false);

  const dismiss = () => {
    dialog.current?.close();
    onDismiss();
  };

  useEffect(() => {
    const modal = dialog.current;
    if (!modal) return;
    modal.showModal();
    input.current?.focus();
    return () => modal.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={id}
      onCancel={dismiss}
      className="m-auto w-[min(92vw,420px)] rounded-xl border border-white/15 bg-[#111827] p-6 text-white shadow-xl backdrop:bg-black/70"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const reason = input.current?.value.trim();
          if (!reason) {
            setInvalid(true);
            input.current?.focus();
            return;
          }
          dialog.current?.close();
          onConfirm(reason);
        }}
      >
        <h2 id={id} className="break-words text-lg font-bold">
          {title}
        </h2>
        <label className="mt-4 block text-sm text-slate-300">
          Internal reason (required)
          <input
            ref={input}
            aria-required="true"
            aria-invalid={invalid}
            aria-describedby={invalid ? `${id}-error` : undefined}
            onChange={() => setInvalid(false)}
            className="mt-2 block w-full rounded-lg border border-white/25 bg-black/30 p-3 text-base text-white focus:outline-[#F0C75E]"
          />
        </label>
        {invalid && (
          <p id={`${id}-error`} role="alert" className="mt-2 text-sm text-rose-300">
            {missingReason}
          </p>
        )}
        <div className="mt-6 flex flex-wrap justify-end gap-3 text-sm font-bold">
          <button
            type="button"
            className="cursor-pointer rounded-full border border-white/25 px-4 py-2"
            onClick={dismiss}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="cursor-pointer rounded-full bg-[#F0C75E] px-4 py-2 text-[#181104]"
          >
            {action}
          </button>
        </div>
      </form>
    </dialog>
  );
}
