import type { IconName } from "@/components/icons/glyphs";
import type { SyncState } from "../sync/states";

/** One connection's files as the Add sheet browses them (api.connections.source). */
export type SourceData = {
  key: string;
  kind: "computer" | "notion" | "google";
  glyph: IconName;
  name: string;
  state: SyncState;
  why?: string;
  manage: string;
  folders: { id: string; nodeId: string; name: string; place: string; files: number }[];
  library: { placeId: string | null; placeName: string; items: { nodeId: string; name: string; workId: string }[] }[];
  more: boolean;
  fresh: { id: string; name: string; where: string }[];
  linked?: { externalId: string; workId: string }[];
};
