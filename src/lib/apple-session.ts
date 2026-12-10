import { cookies } from "next/headers";
import { secureCookies } from "@/lib/config";
import { readSyncCookie } from "@/lib/sync-credentials";

const tokenCookie = "musictransfer-apple-token";
const storefrontCookie = "musictransfer-apple-storefront";

export async function getAppleConnection(): Promise<{ token: string; storefront: string } | null> {
  const [token, storefront] = await Promise.all([readSyncCookie(tokenCookie), readSyncCookie(storefrontCookie)]);
  if (!token || !storefront || !/^[a-z]{2}$/.test(storefront)) return null;
  return { token, storefront };
}

export async function setAppleConnection(token: string, storefront: string): Promise<void> {
  const jar = await cookies();
  const options = {
    httpOnly: true,
    secure: secureCookies(),
    sameSite: "lax" as const,
    path: "/",
    maxAge: 86_400,
  };

  jar.set(tokenCookie, token, options);
  jar.set(storefrontCookie, storefront, options);
}
