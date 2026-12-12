import { KoiosProvider } from "@meshsdk/core";

/**
 * A KoiosProvider for the public, keyless API at `url`. Mesh's URL form always
 * sends `Authorization: Bearer <token>`, which becomes `Bearer undefined`
 * without a token, and the public Koios answers that with a 403 (Mesh then
 * swallows the error and returns no UTxOs). The header is dropped here.
 */
export function keylessKoios(url: string): KoiosProvider {
  const provider = new KoiosProvider(url);
  const http = (provider as unknown as { _axiosInstance: { defaults: { headers: Record<string, unknown> } } })._axiosInstance;
  delete http.defaults.headers.Authorization;
  for (const group of Object.values(http.defaults.headers)) {
    if (group && typeof group === "object") delete (group as Record<string, unknown>).Authorization;
  }
  return provider;
}
