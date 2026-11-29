import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DashboardSnapshotChart } from "./DashboardSnapshotChart";

describe("DashboardSnapshotChart", () => {
  it("shows a real zero and leaves an unavailable value without a bar", () => {
    const html = renderToStaticMarkup(
      <DashboardSnapshotChart title="Operação" series={[
        { label: "O.S. abertas", value: 0, display: "0" },
        { label: "Agendamentos", value: null, display: "Indisponível" },
        { label: "Clientes", value: 3, display: "3" },
      ]} />
    );

    expect(html).toContain(">0</strong>");
    expect(html).toContain(">Indisponível</strong>");
    expect(html.match(/style="width:[^"]+"/g)).toEqual([
      'style="width:0%"',
      'style="width:100%"',
    ]);
  });
});
