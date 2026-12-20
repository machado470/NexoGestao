import { useState } from "react";
import { cn } from "@/lib/utils";

/** Initial of the first name, upper-cased in pt-BR ("william machado" → "W"). */
export function avatarInitial(name: string | null | undefined) {
  const first = name?.trim().split(/\s+/)[0] ?? "";
  return first ? first.charAt(0).toLocaleUpperCase("pt-BR") : "U";
}

/**
 * Perfectly round, fixed 1:1 avatar that never shrinks: the user's photo when
 * available, otherwise the initial on the brand circle. Decorative by default —
 * the surrounding control carries the accessible name.
 */
export function UserAvatar({
  name,
  photoUrl,
  size = 34,
  className,
}: {
  name: string | null | undefined;
  photoUrl?: string | null;
  size?: number;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const showPhoto = Boolean(photoUrl) && !failed;
  return (
    <span
      aria-hidden="true"
      data-avatar
      style={{ width: size, height: size, minWidth: size, fontSize: Math.round(size * 0.46) }}
      className={cn(
        "nexo-avatar relative inline-grid aspect-square shrink-0 grow-0 place-items-center overflow-hidden rounded-full bg-[var(--accent-primary)] font-semibold leading-none text-[var(--nx-on-brand,#fff)] select-none",
        className
      )}
    >
      {showPhoto ? (
        <img src={photoUrl!} alt="" className="size-full object-cover" onError={() => setFailed(true)} draggable={false} />
      ) : (
        avatarInitial(name)
      )}
    </span>
  );
}
