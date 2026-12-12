import React from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MobileHome, dashboardGreeting } from "@/components/MobileHome";
import { describePendingGroup } from "@/components/DashboardPendingChart";
import { isDrawableSeries, niceCeil } from "./DashboardCharts";

const base = {
  role: "ADMIN" as const,
  name: "william machado",
  summary: [],
  empty: false,
  loading: false,
  failed: false,
  partial: false,
  onRetry: () => {},
  navigate: () => {},
};

describe("Dashboard Original composition (Premium skin)", () => {
  const html = renderToStaticMarkup(
    <MobileHome
      {...base}
      primarySummary={[
        { label: "Pedidos hoje", value: "46", path: "/sales-orders", tone: "orange", badge: "hoje", series: [1, 3, 2, 5] },
        { label: "Vendas hoje", value: "Indisponível", path: "/commercial-insights", tone: "purple", badge: "hoje" },
        { label: "O.S. em andamento", value: "0", path: "/service-orders", tone: "green", badge: "sem atrasos", meter: { value: 0, total: 4 } },
        { label: "Novos clientes", value: "18", path: "/customers", tone: "blue", badge: "este mês" },
      ]}
      performance={<section id="slot-performance" />}
      alerts={<section id="slot-alerts" />}
      overview={<section id="slot-overview" />}
      assistant={<section id="slot-assistant" />}
    />
  );

  it("renders the approved sections in the reference order", () => {
    const order = [
      "nexo-dashboard-greeting",
      "Sua operação em um só lugar",
      'aria-label="Resumo da operação"',
      'id="slot-performance"',
      'aria-label="Ações rápidas"',
      'id="slot-alerts"',
      'id="slot-overview"',
      'id="slot-assistant"',
    ].map(marker => html.indexOf(marker));
    order.forEach(position => expect(position).toBeGreaterThan(-1));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("greets with the capitalised first name and keeps the monogram decorative", () => {
    expect(html).toContain(">William</span>");
    expect(html).toMatch(/aria-hidden="true" class="nexo-dash-monogram[^"]*">N</);
  });

  it("keeps zero values and never labels an unavailable value with a period badge", () => {
    expect(html).toContain(">0</strong>");
    expect(html).toContain(">Indisponível</strong>");
    const salesCard = html.slice(html.indexOf("Vendas hoje"), html.indexOf("O.S. em andamento"));
    expect(salesCard).not.toContain(">hoje</span>");
  });

  it("draws a sparkline only for a real series", () => {
    const ordersCard = html.slice(html.indexOf("Pedidos hoje"), html.indexOf("Vendas hoje"));
    const clientsCard = html.slice(html.indexOf("Novos clientes"));
    expect(ordersCard).toContain('id="spark-');
    expect(clientsCard.slice(0, clientsCard.indexOf("</button>"))).not.toContain('id="spark-');
  });

  it("does not show indicators, performance or alerts for an empty operation", () => {
    const empty = renderToStaticMarkup(<MobileHome {...base} empty performance={<i id="p" />} alerts={<i id="a" />} />);
    expect(empty).not.toContain('id="p"');
    expect(empty).not.toContain('aria-label="Resumo da operação"');
  });
});

describe("Dashboard Original helpers", () => {
  it("greets by the local hour", () => {
    expect(dashboardGreeting(new Date(2026, 0, 1, 8))).toBe("Bom dia");
    expect(dashboardGreeting(new Date(2026, 0, 1, 14))).toBe("Boa tarde");
    expect(dashboardGreeting(new Date(2026, 0, 1, 21))).toBe("Boa noite");
    expect(dashboardGreeting(new Date(2026, 0, 1, 2))).toBe("Boa noite");
  });

  it("describes pending groups from their real counts", () => {
    expect(describePendingGroup("OVERDUE_CHARGE", 1)).toBe("1 cobrança vencida para cobrar.");
    expect(describePendingGroup("OVERDUE_CHARGE", 3)).toBe("3 cobranças vencidas para cobrar.");
    expect(describePendingGroup("FAILED_MESSAGE", 2)).toBe("2 mensagens não entregues.");
  });

  it("accepts only finite series with two or more points", () => {
    expect(isDrawableSeries([1, 2])).toBe(true);
    expect(isDrawableSeries([1])).toBe(false);
    expect(isDrawableSeries([1, Number.NaN])).toBe(false);
    expect(isDrawableSeries(undefined)).toBe(false);
  });

  it("rounds axis maxima up to readable steps", () => {
    expect(niceCeil(0)).toBe(1);
    expect(niceCeil(43)).toBe(50);
    expect(niceCeil(48320)).toBe(50000);
    expect(niceCeil(120)).toBe(200);
  });
});

describe("Dashboard Original data boundary", () => {
  const router = readFileSync("server/routers/dashboard.ts", "utf8");
  const assistant = readFileSync("client/src/components/AssistantEntryPanel.tsx", "utf8");

  it("reads monthly new customers from the existing API endpoint with a strict schema", () => {
    const block = router.slice(router.indexOf("customerGrowth: protectedProcedure"), router.indexOf("executivePipeline: protectedProcedure"));
    expect(block).toContain("nexoFetch<unknown>(ctx, `/dashboard/growth`");
    expect(block).toContain("newCustomers: nonnegativeInteger");
    expect(block).not.toContain("catch");
  });

  it("draws the Luma composer without a text field while the chat is unavailable", () => {
    expect(assistant).toContain("Pergunte à Luma…");
    expect(assistant).toContain("Chat em preparação");
    expect(assistant).not.toMatch(/<input|<textarea|contentEditable/);
  });
});
