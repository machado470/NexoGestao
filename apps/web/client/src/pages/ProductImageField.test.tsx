import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ProductImageField } from "./ProductContentFields";

const query = vi.hoisted(() => vi.fn());
vi.mock("@/lib/trpc", () => ({
  trpc: { commerce: { catalogPhotoEnabled: { useQuery: query } } },
}));

function render(state: object) {
  query.mockReturnValue(state);
  return renderToStaticMarkup(<ProductImageField value="https://example.org/item.jpg" onChange={vi.fn()} />);
}

describe("disponibilidade de fotos no catálogo", () => {
  it.each([
    [{ isPending: true }, "Verificando o envio de fotos"],
    [{ isError: true }, "Não foi possível verificar o envio de fotos"],
    [{ data: false }, "O envio de arquivos está indisponível"],
  ] as const)("preserva a alternativa HTTPS quando o envio não está confirmado (%s)", (state, message) => {
    const html = render(state);
    expect(html).toContain(message);
    expect(html).toContain('type="url"');
    expect(html).toContain('value="https://example.org/item.jpg"');
    expect(html).not.toContain('type="file"');
  });

  it("oferece nova consulta sem submeter o formulário nem repetir uma solicitação em andamento", () => {
    const idle = render({ isError: true, isFetching: false });
    expect(idle).toMatch(/<button[^>]*type="button"[^>]*>Tentar novamente/);
    expect(idle).not.toContain("disabled=");
    expect(render({ isError: true, isFetching: true })).toMatch(/<button[^>]*disabled=/);
  });

  it("prioriza falha de revalidação sobre o valor antigo e volta a permitir fotos após sucesso", async () => {
    const client = new QueryClient();
    const queryKey = ["catalogPhotoEnabled"];
    client.setQueryData(queryKey, true);
    const observer = new QueryObserver(client, {
      queryKey, retry: false,
      queryFn: vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(true),
    });
    try {
      const failed = await observer.refetch();
      expect(failed).toMatchObject({ data: true, isError: true });
      const html = render(failed);
      expect(html).toContain("Tentar novamente");
      expect(html).not.toContain('type="file"');
      const recovered = render(await observer.refetch());
      expect(recovered).toContain("Escolher foto");
      expect(recovered).toContain("Tirar foto");
      expect(recovered).not.toContain("Tentar novamente");
    } finally {
      observer.destroy();
      client.clear();
    }
  });
});
