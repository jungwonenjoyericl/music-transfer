export const providers = {
  spotify: "Spotify",
  apple: "Apple Music",
  soundcloud: "SoundCloud",
  youtube: "YouTube Music",
} as const;

export type Provider = keyof typeof providers;
export type TransferDirection = {
  [Source in Provider]: `${Source}-to-${Exclude<Provider, Source>}`;
}[Provider];
export const providerIds = Object.keys(providers) as Provider[];

export const defaultDirection: TransferDirection = "spotify-to-apple";
export const defaultArtistDirection: TransferDirection = "spotify-to-soundcloud";
export type TransferIntent = "playlists" | "artists" | "saved-songs" | "albums" | "recently-played" | "top-tracks";

export function parseTransferIntent(value: unknown): TransferIntent {
  return value === "artists" || value === "saved-songs" || value === "albums" || value === "recently-played" || value === "top-tracks" ? value : "playlists";
}

export const artistCapabilities: Record<Provider, { source: boolean; target: boolean }> = {
  spotify: { source: true, target: true },
  apple: { source: false, target: true },
  soundcloud: { source: true, target: true },
  youtube: { source: true, target: true },
};

export function supportsArtistDirection(direction: TransferDirection): boolean {
  const { source, target } = directions[direction];
  return artistCapabilities[source].source && artistCapabilities[target].target;
}

export const demoExamples: Record<Provider, string> = {
  spotify: "kvallsskiftet",
  apple: "studiofavoriter",
  soundcloud: "nattljus",
  youtube: "sondermix",
};

interface ProviderPair {
  source: Provider;
  target: Provider;
  sourceName: string;
  targetName: string;
}

export function getDirection(source: Provider, target: Provider): TransferDirection | undefined {
  if (source !== target) return `${source}-to-${target}` as TransferDirection;
}

export const directions = Object.fromEntries(providerIds.flatMap((source) =>
  providerIds.flatMap((target) => {
    const direction = getDirection(source, target);
    return direction ? [[direction, { source, target, sourceName: providers[source], targetName: providers[target] }]] : [];
  }),
)) as Record<TransferDirection, ProviderPair>;

export function isProvider(value: unknown): value is Provider {
  return typeof value === "string" && Object.hasOwn(providers, value);
}

export function parseDirection(value: unknown): TransferDirection | undefined {
  if (typeof value === "string" && Object.hasOwn(directions, value)) return value as TransferDirection;
}
