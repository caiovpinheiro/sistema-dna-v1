import { AppError } from "./errors.js";

/** envio_automatico: a própria ZapSign manda o link por e-mail assim que o documento é criado. */
export type ZapSigner = { name: string; email: string; external_id?: string; papel?: string; envio_automatico?: boolean };

/**
 * Quem assina pela DNA Work (agente de integração) no TCE e na rescisão. Vem de DNA_ASSINANTE_NOME/EMAIL;
 * sem elas, Eduardo Tang. Entra em todo documento enviado à ZapSign e recebe o link na hora.
 */
export function assinanteDna(config: { DNA_ASSINANTE_NOME?: string; DNA_ASSINANTE_EMAIL?: string }) {
  return {
    nome: config.DNA_ASSINANTE_NOME?.trim() || "Eduardo Tang",
    email: config.DNA_ASSINANTE_EMAIL?.trim().toLowerCase() || "eduardo.tang@dnawork.ai",
  };
}
export type ZapSignerResult = {
  name?: string;
  email?: string;
  status?: string;
  sign_url?: string;
  token?: string;
  signed_at?: string | null;
};
export type ZapDoc = {
  token?: string;
  status?: string;
  original_file?: string | null;
  signed_file?: string | null;
  signers?: ZapSignerResult[];
};

export async function criarDocumentoZapSign(input: {
  apiUrl: string;
  apiToken: string;
  userToken?: string;
  folderPath?: string;
  name: string;
  externalId: string;
  pdf: Buffer;
  signers: ZapSigner[];
}): Promise<ZapDoc> {
  if (!input.apiToken) {
    throw new AppError(503, "ZAPSIGN_NAO_CONFIGURADA", "Defina ZAPSIGN_API_TOKEN no ambiente antes de enviar um termo.");
  }
  const url = `${input.apiUrl.replace(/\/$/, "")}/api/v1/docs/?api_token=${encodeURIComponent(input.apiToken)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: input.name,
      external_id: input.externalId,
      lang: "pt-br",
      ...(input.folderPath ? { folder_path: input.folderPath } : {}),
      ...(input.userToken ? { user_token: input.userToken } : {}),
      signers: input.signers.map((signer) => ({
        name: signer.name,
        email: signer.email,
        auth_mode: "tokenEmail",
        lock_email: true,
        external_id: signer.external_id,
        ...(signer.envio_automatico ? { send_automatic_email: true } : {}),
      })),
      base64_pdf: input.pdf.toString("base64"),
    }),
  });
  const body = await response.json().catch(() => null) as { detail?: string; message?: string } & ZapDoc | null;
  if (!response.ok || !body?.token) {
    throw new AppError(502, "ZAPSIGN_RECUSOU", "A ZapSign não aceitou o termo.", {
      status: response.status,
    });
  }
  return body;
}

export async function consultarDocumentoZapSign(input: {
  apiUrl: string;
  apiToken: string;
  token: string;
}): Promise<ZapDoc | null> {
  if (!input.apiToken || !input.token) return null;
  const url = `${input.apiUrl.replace(/\/$/, "")}/api/v1/docs/${encodeURIComponent(input.token)}/?api_token=${encodeURIComponent(input.apiToken)}`;
  const response = await fetch(url);
  const body = await response.json().catch(() => null) as ZapDoc | null;
  if (!response.ok || !body?.token) return null;
  return body;
}

/**
 * Exclui o documento na ZapSign: os links de assinatura param de funcionar. Documento que já não existe lá (404)
 * conta como excluído. Sem token configurado, não faz nada (o termo nunca poderia ter sido enviado).
 */
export async function excluirDocumentoZapSign(input: { apiUrl: string; apiToken: string; token: string }): Promise<void> {
  if (!input.apiToken || !input.token) return;
  const url = `${input.apiUrl.replace(/\/$/, "")}/api/v1/docs/${encodeURIComponent(input.token)}/?api_token=${encodeURIComponent(input.apiToken)}`;
  const response = await fetch(url, { method: "DELETE" });
  if (response.ok || response.status === 404) return;
  throw new AppError(502, "ZAPSIGN_RECUSOU", "A ZapSign não deixou cancelar o documento. Tente de novo em alguns minutos.", {
    status: response.status,
  });
}
