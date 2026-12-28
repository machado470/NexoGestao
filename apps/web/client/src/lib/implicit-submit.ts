const ownEnter = new Set(["submit", "button", "reset", "image", "checkbox", "radio", "file"]);

/**
 * Enter em um campo de texto envia o formulário no navegador, e o leitor de código de barras manda Enter ao fim
 * de cada leitura. Nos formulários do Comercial, só o botão de confirmação grava.
 */
export function blocksImplicitSubmit(key: string, target: { tagName: string; type?: string }) {
  return key === "Enter" && target.tagName === "INPUT" && !ownEnter.has(target.type ?? "text");
}
