import { useMemo } from "react";
import { CalendarDays, ClipboardList, BriefcaseBusiness, CreditCard, FileText, Package, Plus, ReceiptText, ShoppingCart, Truck, UserPlus, Users } from "lucide-react";
import { DetailModal } from "@/components/nexo-ui/DetailModal";
import type { TenantEntitlements } from "@/lib/commercial-navigation";
import { availableCreateActions, groupCreateActions, type CreateAction, type CreateActionKey } from "@/lib/create-actions";
import type { Role } from "@/lib/rbac";

const icons: Record<CreateActionKey, typeof Plus> = {
  customer: UserPlus,
  appointment: CalendarDays,
  order: ClipboardList,
  quote: FileText,
  sale: ShoppingCart,
  charge: CreditCard,
  purchase: Truck,
  product: Package,
  expense: ReceiptText,
  service: BriefcaseBusiness,
  person: Users,
};

export function useCreateActions(role: Role | null, entitlements: TenantEntitlements | null | undefined) {
  return useMemo(() => availableCreateActions(role, entitlements), [role, entitlements]);
}

/** Criar universal: escolhe o que criar e abre o formulário oficial no módulo dele. */
export function CreateMenu({ open, onOpenChange, actions, navigate }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: readonly CreateAction[];
  navigate: (path: string) => void;
}) {
  return (
    <DetailModal open={open} onOpenChange={onOpenChange} title="Criar" description="Escolha o que criar. O formulário abre no módulo correspondente." icon={<Plus />}>
      <div className="space-y-4">
      {groupCreateActions(actions).map(({ group, actions: items }) => (
      <section key={group} aria-label={group}>
      <h3 className="mb-2 text-xs font-semibold text-[var(--text-secondary)]">{group}</h3>
      <ul className="grid grid-cols-2 gap-2">
        {items.map(({ key, label, hint, route }) => {
          const Icon = icons[key];
          return (
            <li key={key} className="min-w-0">
              <button
                type="button"
                onClick={() => { onOpenChange(false); navigate(route); }}
                className="flex min-h-16 w-full min-w-0 items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 text-left transition-colors hover:border-[var(--nx-line-strong,var(--border-subtle))] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
              >
                <Icon aria-hidden="true" className="size-5 shrink-0 stroke-[1.6] text-[var(--nx-brand-text,var(--accent-primary))]" />
                <span className="min-w-0">
                  <span className="block break-words text-sm font-semibold leading-tight">{label}</span>
                  <span className="mt-0.5 block break-words text-xs text-[var(--text-secondary)]">{hint}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      </section>
      ))}
      </div>
    </DetailModal>
  );
}
