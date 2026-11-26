import { withStagedBody } from "@/lib/staged-body";
import { type NextRequest } from "next/server";
import { handleSpectraRunRequest } from "./runtime";

export const runtime = "nodejs";
export const maxDuration = 300;

async function handlePost(request: NextRequest) {
  return handleSpectraRunRequest(request);
}

export const POST = withStagedBody(handlePost);
