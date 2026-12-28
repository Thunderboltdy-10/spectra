import { Arimo, Carlito, Google_Sans, Inter, Noto_Sans } from "next/font/google";

/*
 * What the programs outside Spectra are set in. ManageBac uses Noto Sans.
 * Word's own Calibri is not on every computer, and Carlito has the same
 * widths, as Arimo has Arial's; Inter stands in for the Mac's own font on a computer that is not one.
 */
const web = Noto_Sans({ variable: "--font-web", subsets: ["latin"], weight: ["400", "500", "600", "700"], display: "swap", preload: false });
const word = Carlito({ variable: "--font-word", subsets: ["latin"], weight: ["400", "700"], display: "swap", preload: false });
const mac = Inter({ variable: "--font-mac", subsets: ["latin"], display: "swap", preload: false });
const google = Google_Sans({ variable: "--font-google", subsets: ["latin"], weight: ["400", "500", "700"], display: "swap", preload: false });
const arial = Arimo({ variable: "--font-arial", subsets: ["latin"], weight: ["400", "700"], display: "swap", preload: false });

/** For the pages that show Google's programs. */
export const googleFonts = `${google.variable} ${arial.variable}`;
export const outsideFonts = `${web.variable} ${word.variable} ${mac.variable}`;
