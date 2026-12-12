import { useState, type ComponentType } from "react";
import { ChevronRight, LogOut, X } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { UserAvatar } from "./UserAvatar";

export type ProfileMenuItem = {
  key: string;
  label: string;
  Icon: ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" }>;
  /** Current value shown on the right (e.g. "Escuro" for Aparência). */
  value?: string;
  onSelect: () => void;
};

/**
 * Avatar button (34 px circle inside a 44 px touch target) that opens a floating
 * profile panel. The panel is portalled, so opening it never moves or resizes the
 * header. Only real destinations are passed in: callers omit what does not exist.
 */
export function ProfileMenu({
  name,
  email,
  photoUrl,
  items,
  onLogout,
  loggingOut = false,
}: {
  name: string;
  email?: string | null;
  photoUrl?: string | null;
  items: ProfileMenuItem[];
  onLogout: () => void;
  loggingOut?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Minha conta"
          data-profile-trigger
          className="nexo-profile-trigger grid size-11 shrink-0 place-items-center rounded-full transition-[filter] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
        >
          <UserAvatar name={name} photoUrl={photoUrl} size={34} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        collisionPadding={12}
        className="nexo-profile-menu w-[min(19.5rem,calc(100vw-1.5rem))] rounded-2xl border-[var(--border-subtle)] bg-[var(--surface-primary)] p-0"
      >
        <div className="flex min-w-0 items-center gap-3 px-4 pb-3 pt-4">
          <UserAvatar name={name} photoUrl={photoUrl} size={48} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-semibold text-[var(--text-primary)]">{name}</p>
            <p className="truncate text-xs text-[var(--text-secondary)]">Minha conta</p>
            {email ? <p className="sr-only">{email}</p> : null}
          </div>
          <button
            type="button"
            aria-label="Fechar menu da conta"
            onClick={() => setOpen(false)}
            className="grid size-10 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        </div>
        <DropdownMenuSeparator className="mx-4 my-0 bg-[var(--border-subtle)]" />
        <div className="p-1.5">
          {items.map(({ key, label, Icon, value, onSelect }) => (
            <DropdownMenuItem
              key={key}
              onSelect={onSelect}
              className="min-h-12 gap-3 rounded-xl px-3 text-[15px] text-[var(--text-primary)] focus:text-[var(--text-primary)]"
            >
              <Icon aria-hidden="true" className="size-5 text-[var(--text-secondary)]" />
              <span className="min-w-0 flex-1">{label}</span>
              {value ? <span className="text-xs text-[var(--text-muted)]">{value}</span> : null}
              <ChevronRight aria-hidden="true" className="size-4 text-[var(--text-muted)]" />
            </DropdownMenuItem>
          ))}
        </div>
        <DropdownMenuSeparator className="mx-4 my-0 bg-[var(--border-subtle)]" />
        <div className="p-1.5">
          <DropdownMenuItem
            onSelect={onLogout}
            disabled={loggingOut}
            className="min-h-12 gap-3 rounded-xl px-3 text-[15px] text-[var(--danger)] focus:text-[var(--danger)] [&_svg]:text-[var(--danger)]"
          >
            <LogOut aria-hidden="true" className="size-5 text-[var(--danger)]" />
            <span>{loggingOut ? "Saindo…" : "Sair da conta"}</span>
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
