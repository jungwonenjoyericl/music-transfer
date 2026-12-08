type MusicKitInstance = {
  authorize(): Promise<string>;
  unauthorize(): Promise<unknown>;
};

type MusicKit = {
  configure(config: {
    developerToken: string;
    app: { name: string; build: string };
  }): Promise<MusicKitInstance> | MusicKitInstance;
};

declare global {
  interface Window {
    MusicKit?: MusicKit;
  }
}

let instance: MusicKitInstance | undefined;
let preparing: Promise<void> | undefined;
let connecting: Promise<{ storefront: string }> | undefined;

class AppleAuthError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function loadMusicKit(): Promise<MusicKit> {
  if (window.MusicKit) return Promise.resolve(window.MusicKit);

  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://js-cdn.music.apple.com/musickit/v3/musickit.js";
    script.async = true;

    const timer = window.setTimeout(failed, 15_000);

    function cleanup() {
      window.clearTimeout(timer);
      script.removeEventListener("load", loaded);
      script.removeEventListener("error", failed);
      document.removeEventListener("musickitloaded", loaded);
    }

    function failed() {
      cleanup();
      script.remove();
      reject(new Error("MusicKit gick inte att ladda. Kontrollera anslutningen och försök igen."));
    }

    function loaded() {
      if (!window.MusicKit) return;
      cleanup();
      resolve(window.MusicKit);
    }

    script.addEventListener("load", loaded);
    script.addEventListener("error", failed);
    document.addEventListener("musickitloaded", loaded);
    document.head.appendChild(script);
  });
}

async function appleAuthRequest(path: string, fallback: string, init?: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, { ...init, cache: "no-store" });
  } catch {
    throw new Error(fallback);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: unknown } | null;
    throw new AppleAuthError(typeof body?.error === "string" ? body.error : fallback, response.status);
  }
  return response;
}

async function configureMusicKit() {
  const response = await appleAuthRequest("/api/apple/token", "MusicKits utvecklartoken gick inte att hämta.");
  const { developerToken } = await response.json() as { developerToken: string };
  const musicKit = await loadMusicKit();

  try {
    instance = await musicKit.configure({
      developerToken,
      app: { name: "MusicTransfer", build: "1.0.0" },
    });
  } catch {
    throw new Error("MusicKit gick inte att starta. Försök igen.");
  }
}

export function prepareAppleMusic(): Promise<void> {
  preparing ??= configureMusicKit().catch((error: unknown) => {
    preparing = undefined;
    throw error;
  });
  return preparing;
}

async function authorize(music: MusicKitInstance): Promise<{ storefront: string }> {
  let musicUserToken: string;
  try {
    musicUserToken = await music.authorize();
  } catch {
    throw new Error("Apple Music godkände inte anslutningen. Tillåt popupfönster och godkänn åtkomst i Apples fönster.");
  }
  if (!musicUserToken) throw new Error("Apple Music godkände inte anslutningen.");

  try {
    const response = await appleAuthRequest("/api/apple/connect", "Anslutningen till Apple Music kunde inte sparas.", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ musicUserToken }),
    });
    return await response.json() as { storefront: string };
  } catch (error) {
    if (error instanceof AppleAuthError && error.status === 403) {
      await music.unauthorize().catch(() => undefined);
    }
    throw error;
  }
}

export function connectAppleMusic(): Promise<{ storefront: string }> {
  connecting ??= (instance
    ? authorize(instance)
    : prepareAppleMusic().then(() => {
      if (!instance) throw new Error("MusicKit är inte klart. Försök igen.");
      return authorize(instance);
    })
  ).finally(() => { connecting = undefined; });

  return connecting;
}
