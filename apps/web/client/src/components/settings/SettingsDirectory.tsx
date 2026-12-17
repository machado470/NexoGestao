import { useState } from "react";
import { ChevronRight, Moon, Search, Sun } from "lucide-react";
import { Link } from "wouter";
import { AppInput } from "@/components/app-system";
import { Button } from "@/components/ui/button";
import { useTheme } from "@/contexts/ThemeContext";
import { SETTINGS_GROUPS, filterSettings, type SettingsEntry } from "@/lib/settings-directory";

const row = "flex min-h-14 w-full min-w-0 items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-[var(--surface-elevated)] focus-visible:outline-2 focus-visible:outline-[var(--ring)] aria-[current=page]:bg-[var(--accent-soft)]";

export function goToSettingsSection(id: string) {
  const target = document.getElementById(id);
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "start" });
}

/** Índice das configurações, com busca por assunto. `saved` mostra o valor salvo ao lado do caminho. */
export function SettingsDirectory({ current, saved }: { current: "company" | "access"; saved: string | null }) {
  const [term, setTerm] = useState("");
  const groups = filterSettings(SETTINGS_GROUPS, term);
  const body = (entry: SettingsEntry) => (
    <>
      <span className="min-w-0 flex-1">
        <span className="block break-words text-sm font-semibold">{entry.label}</span>
        <span className="block break-words text-xs text-[var(--text-secondary)]">{entry.key === "company" && saved ? saved : entry.hint}</span>
      </span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-[var(--text-muted)]" />
    </>
  );
  return (
    <nav aria-label="Configurações da empresa" className="min-w-0 space-y-4 self-start rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3">
      <div className="relative">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--text-muted)]" />
        <AppInput type="search" aria-label="Buscar nas configurações" placeholder="Buscar configuração" autoComplete="off" maxLength={60} className="pl-9" value={term} onChange={event => setTerm(event.target.value)} />
      </div>
      {groups.length ? groups.map(group => (
        <section key={group.group} aria-label={group.group}>
          <h2 className="px-3 pb-1 text-xs font-semibold text-[var(--text-muted)]">{group.group}</h2>
          <ul>
            {group.entries.map(entry => (
              <li key={entry.key}>
                {entry.href
                  ? <Link href={entry.href} aria-current={current === entry.key ? "page" : undefined} className={row}>{body(entry)}</Link>
                  : current === "company"
                    ? <button type="button" onClick={() => goToSettingsSection(entry.anchor!)} className={row}>{body(entry)}</button>
                    : <Link href="/settings" className={row}>{body(entry)}</Link>}
              </li>
            ))}
          </ul>
        </section>
      )) : <p role="status" className="px-3 text-sm text-[var(--text-secondary)]">Nenhuma configuração com esse nome.</p>}
    </nav>
  );
}

/** O tema é do aparelho, não da empresa: por isso fica fora do formulário e vale na hora. */
export function AppearanceSettings() {
  const { theme, toggleTheme } = useTheme();
  if (!toggleTheme) return null;
  const options = [{ value: "light", label: "Claro", Icon: Sun }, { value: "dark", label: "Escuro", Icon: Moon }] as const;
  return (
    <section id="settings-appearance" tabIndex={-1} aria-labelledby="settings-appearance-title" className="min-w-0 scroll-mt-24 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4 outline-none sm:p-5">
      <h2 id="settings-appearance-title" className="text-lg font-semibold">Aparência</h2>
      <p className="mt-1 text-sm text-[var(--text-secondary)]">Vale só neste aparelho e muda na hora. Não altera o tema das outras pessoas.</p>
      <div role="group" aria-label="Tema" className="mt-3 grid grid-cols-2 gap-2 sm:max-w-sm">
        {options.map(({ value, label, Icon }) => (
          <Button key={value} type="button" variant="outline" aria-pressed={theme === value} className="min-h-12 aria-pressed:border-[var(--accent-primary)] aria-pressed:bg-[var(--accent-soft)]" onClick={() => { if (theme !== value) toggleTheme(); }}>
            <Icon aria-hidden="true" className="size-4" />{label}
          </Button>
        ))}
      </div>
    </section>
  );
}
