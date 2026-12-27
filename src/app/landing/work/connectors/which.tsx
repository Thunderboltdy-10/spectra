"use client";

import { createContext, useContext } from "react";
import type { Provider } from "./outside";

/* Whose apps the page is shown with: Google's or Microsoft's. */

type Which = { of: Provider; choose: (of: Provider) => void };
export const WhichContext = createContext<Which | null>(null);
export const useWhich = () => useContext(WhichContext)!;

const Google = ({ size }: { size: number }) => (
  <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden>
    <path fill="#4285f4" d="M45.1 24.500c0-1.600-.1-2.700-.4-3.900H24v7.100h12.100c-.2 1.800-1.600 4.500-4.500 6.300l6.900 5.400c4.200-3.900 6.600-9.500 6.600-14.900z" />
    <path fill="#34a853" d="M24 46c5.900 0 10.900-2 14.500-5.300l-6.900-5.400c-1.900 1.300-4.400 2.200-7.600 2.200-5.800 0-10.700-3.800-12.500-9.100l-7.100 5.500C8 41.100 15.400 46 24 46z" />
    <path fill="#fbbc05" d="M11.500 28.400c-.5-1.400-.7-2.900-.7-4.400s.3-3 .7-4.400l-7.100-5.500C2.900 17.100 2 20.400 2 24s.9 6.900 2.400 9.900z" />
    <path fill="#ea4335" d="M24 10.500c4.100 0 6.900 1.800 8.500 3.300l6.200-6C34.900 4.200 29.900 2 24 2 15.400 2 8 6.900 4.400 14.100l7.100 5.500C13.300 14.300 18.200 10.500 24 10.500z" />
  </svg>
);
const Microsoft = ({ size }: { size: number }) => (
  <svg viewBox="0 0 21 21" width={size} height={size} aria-hidden>
    <path fill="#f25022" d="M0 0h10v10H0z" /><path fill="#7fba00" d="M11 0h10v10H11z" /><path fill="#00a4ef" d="M0 11h10v10H0z" /><path fill="#ffb900" d="M11 11h10v10H11z" />
  </svg>
);
export const OPTIONS = [
  { id: "google" as const, name: "Google", mark: <Google size={17} /> },
  { id: "microsoft" as const, name: "Microsoft", mark: <Microsoft size={15} /> },
];
