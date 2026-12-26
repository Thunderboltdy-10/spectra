import { Carlito, Inter, Noto_Sans } from "next/font/google";

/*
 * What the programs outside Spectra are set in. ManageBac uses Noto Sans.
 * Word's own Calibri is not on every computer, and Carlito has the same
 * widths; Inter stands in for the Mac's own font on a computer that is not one.
 */
const web = Noto_Sans({ variable: "--font-web", subsets: ["latin"], weight: ["400", "500", "600", "700"], display: "swap", preload: false });
const word = Carlito({ variable: "--font-word", subsets: ["latin"], weight: ["400", "700"], display: "swap", preload: false });
const mac = Inter({ variable: "--font-mac", subsets: ["latin"], display: "swap", preload: false });

export const outsideFonts = `${web.variable} ${word.variable} ${mac.variable}`;
