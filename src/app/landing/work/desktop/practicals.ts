import type { TreeNode } from "@/features/spectra/organization/tree-client";
import { LAB_CRITERIA, LAB_METHOD } from "../how-it-works/how-works";

/* The folder on this page's computer, and what is in it. */

export const PRACTICALS = "dk-practicals";
const HOLDS: string[] = [LAB_METHOD._id, LAB_CRITERIA._id];
export const insidePracticals = (rows: TreeNode[]) => rows.filter((row) => HOLDS.includes(row.sourceId ?? ""));
