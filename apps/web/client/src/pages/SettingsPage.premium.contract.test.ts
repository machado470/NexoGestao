import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./SettingsPage.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");
const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");

describe("Settings Premium V1", () => {
  it("shares the premium banner and keeps the legacy shell and navigation", () => {
    expect(source).toContain('data-settings={premiumSkin ? "premium" : undefined}');
    expect(source).toContain("nexo-dash-hero");
    expect(source).toContain("<MobileModuleHeader");
    expect(source).toContain("<AppOperationalHeader");
    expect(source).toContain('<AccountNavigation current="/settings" />');
    expect(css).toContain('[data-settings="premium"]');
  });

  it("shows saved preferences from the official response rather than draft defaults", () => {
    for (const marker of ["value: settings?.name, Icon: Building2", "value: settings?.timezone, Icon: Globe", "value: settings?.currency, Icon: Wallet", "Preferência salva", "Alterações não salvas"]) expect(source).toContain(marker);
    expect(source).toContain('settingsQuery.isError ? "Indisponível" : settingsQuery.isFetching || settingsQuery.isLoading ? "Consultando…" : value ?? "Indisponível"');
  });

  it("retains protected routes, official settings mutations and confirmation", () => {
    expect(app).toContain('const SettingsRoute = lazyProtectedPage(SettingsPage, {\n  requiredRoles: ["ADMIN"]');
    expect(source).toContain('isPremiumSkinEnabled() && isAuthenticated && role === "ADMIN" && !teamSection');
    for (const marker of ["<OrganizationAccessSection />", "<ConnectionsMap />", "/audit?action=ORGANIZATION_SETTINGS_UPDATED", "useFormDiscardGuard", "guardNavigation: true", "if (timezoneChanged || currencyChanged)", "updateMutation.mutate({", "utils.settings.get.setData(undefined, data)"]) expect(source).toContain(marker);
  });
});
