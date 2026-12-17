import { useState, type ComponentProps } from "react";
import { Check, Circle, Eye, EyeOff, LockKeyhole } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export const PASSWORD_MIN = 8;

/** Campo de senha com "mostrar": a escolha vale só nesta tela e nunca é guardada. */
export function PasswordInput({ className, ...props }: Omit<ComponentProps<typeof Input>, "type">) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <LockKeyhole aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400 dark:text-zinc-500" />
      <Input {...props} type={visible ? "text" : "password"} autoCapitalize="none" autoCorrect="off" spellCheck={false} className={cn("pl-9 pr-12", className)} />
      <button type="button" aria-pressed={visible} aria-label={visible ? "Ocultar senha" : "Mostrar senha"} onClick={() => setVisible(value => !value)}
        className="absolute right-0 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-lg text-slate-500 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-orange-600 dark:text-zinc-400 dark:hover:text-zinc-100">
        {visible ? <EyeOff aria-hidden="true" className="size-4" /> : <Eye aria-hidden="true" className="size-4" />}
      </button>
    </div>
  );
}

/** Só as regras que o cadastro realmente exige. */
export function passwordChecks(password: string, confirmation: string) {
  return [
    { key: "length", label: `Ao menos ${PASSWORD_MIN} caracteres`, ok: password.length >= PASSWORD_MIN },
    { key: "match", label: "As duas senhas iguais", ok: password.length > 0 && password === confirmation },
  ];
}

export function PasswordChecklist({ password, confirmation }: { password: string; confirmation: string }) {
  return (
    <ul aria-label="Requisitos da senha" className="space-y-1 text-xs">
      {passwordChecks(password, confirmation).map(item => (
        <li key={item.key} className={cn("flex items-center gap-2", item.ok ? "text-emerald-700 dark:text-emerald-300" : "text-slate-600 dark:text-zinc-400")}>
          {item.ok ? <Check aria-hidden="true" className="size-3.5 shrink-0" /> : <Circle aria-hidden="true" className="size-3.5 shrink-0" />}
          {item.label}<span className="sr-only">{item.ok ? ": atendido" : ": pendente"}</span>
        </li>
      ))}
    </ul>
  );
}
