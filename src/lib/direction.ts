export const directions = {
  "spotify-to-apple": { source: "spotify", sourceName: "Spotify", targetName: "Apple Music" },
  "apple-to-spotify": { source: "apple", sourceName: "Apple Music", targetName: "Spotify" },
} as const;

export type TransferDirection = keyof typeof directions;

export const defaultDirection: TransferDirection = "spotify-to-apple";

export function parseDirection(value: unknown): TransferDirection | undefined {
  if (value === "spotify-to-apple" || value === "apple-to-spotify") return value;
}
