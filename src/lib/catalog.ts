import { findAppleTracksByIsrc, searchAppleTracks } from "./apple";
import { demoLookupTarget } from "./demo";
import type { TransferDirection } from "./direction";
import type { LookupTarget } from "./preview";
import { spotifyLookupTarget } from "./spotify";
import type { requireSession } from "./workflow-session";

export async function catalogLookup(
  direction: TransferDirection,
  session: Awaited<ReturnType<typeof requireSession>>,
): Promise<LookupTarget> {
  if (session.demo) return demoLookupTarget(direction);
  if (direction === "apple-to-spotify") return spotifyLookupTarget();
  const { storefront } = session.apple;
  return {
    byIsrc: (isrc) => findAppleTracksByIsrc(storefront, isrc),
    search: (query) => searchAppleTracks(storefront, query),
  };
}
