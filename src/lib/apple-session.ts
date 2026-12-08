import { cookies } from "next/headers";
import { secureCookies } from "@/lib/config";

const tokenCookie = "musictransfer-apple-token";
const storefrontCookie = "musictransfer-apple-storefront";

export async function getAppleConnection(): Promise<{ token: string; storefront: string } | null> {
  const jar = await cookies();
  const token = jar.get(tokenCookie)?.value;
  const storefront = jar.get(storefrontCookie)?.value;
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
