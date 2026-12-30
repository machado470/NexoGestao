import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// F2 · Lote 5 — Comercial: estoque com ações diretas e catálogo integrado, sem novas consultas.
const read = (path: string) => readFileSync(`client/src/${path}`, "utf8");
const inventory = read("pages/InventoryPage.tsx");
const sw = read("components/inventory/CatalogSwitch.tsx");
const services = read("pages/ServiceCatalogPage.tsx");

describe("F2 · Lote 5 — catálogo de serviços e produtos", () => {
  it("links services and products as two parts of one catalog, for who can open both", () => {
    expect(sw).toContain('!can(role, "catalog:read") || !can(role, "inventory:manage")');
    expect(services).toContain('<CatalogSwitch current="services" />');
    // No Estoque, a passagem para os serviços fica no menu Organizar.
    expect(inventory).toContain('services={Boolean(role && can(role, "catalog:read"))}');
    expect(inventory).toContain('href="/service-catalog"');
  });
});
