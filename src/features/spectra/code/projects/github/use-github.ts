"use client";

import { api } from "../../../../../../convex/_generated/api";
import { useAuthedArgs } from "../../../data/use-authed-args";
import { useSideQuery } from "../../../data/use-kept-query";

/** The person's GitHub, as the account knows it. `account` is undefined until it was read, null when there is none. */
export function useGitHub() {
  const account = useSideQuery(api.github.mine, useAuthedArgs({}));
  return { account };
}

/** Where a person says which repositories Spectra may use. */
export const CHOOSE_REPOSITORIES = "https://github.com/apps/spectra-for-github/installations/new";
