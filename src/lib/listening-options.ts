import type { Provider } from "./direction";

export const listeningSources = {
  "recently-played": { id: "recently-played", name: "Nyligen spelade", intent: "recently-played" },
  "top-tracks-short": { id: "top-tracks-short", name: "Topplåtar · kort period", intent: "top-tracks", range: "short_term" },
  "top-tracks-medium": { id: "top-tracks-medium", name: "Topplåtar · medellång period", intent: "top-tracks", range: "medium_term" },
  "top-tracks-long": { id: "top-tracks-long", name: "Topplåtar · lång period", intent: "top-tracks", range: "long_term" },
} as const;

export type ListeningSourceId = keyof typeof listeningSources;
export type TopTrackRange = Extract<(typeof listeningSources)[ListeningSourceId], { intent: "top-tracks" }>["range"];

export function listeningSourceOptions(provider: Provider) {
  if (provider === "spotify") return Object.values(listeningSources);
  return provider === "apple" ? [listeningSources["recently-played"]] : [];
}

export function listeningSource(id: unknown) {
  if (typeof id === "string" && Object.hasOwn(listeningSources, id)) return listeningSources[id as ListeningSourceId];
}
