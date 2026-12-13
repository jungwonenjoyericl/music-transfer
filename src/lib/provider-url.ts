export function providerHttpsUrl(value: unknown, hosts: readonly string[]): string | undefined {
  if (typeof value !== "string" || !URL.canParse(value)) return;
  const url = new URL(value);
  if (url.protocol === "https:" && !url.username && !url.password && !url.port && hosts.includes(url.hostname)) {
    return url.href;
  }
}
