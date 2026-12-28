import { PHONE_QUERY } from "@/features/spectra/shell/phone-query";
import { LAST_DARK_KEY } from "@/lib/document-theme";

/**
 * Runs in the page's head, before anything is drawn: how wide the rail is,
 * whether this is a phone, the desktop app or a public page, and whether it is
 * dark. Without it the first frame would be drawn one way and then another.
 */
export const BOOT_SCRIPT = `try{var d=document.documentElement;if(matchMedia(${JSON.stringify(PHONE_QUERY)}).matches)d.setAttribute("data-spectra-phone","");if(localStorage.getItem("spectra:sidebar-collapsed")==="true"||matchMedia("(max-width: 1023px)").matches)d.dataset.spectraSidebarCollapsed="true";var w=Number(localStorage.getItem("spectra:sidebar-width"));if(w>=200&&w<=400)d.style.setProperty("--spectra-rail-expanded-width",w+"px");if(window.spectraDesktop)d.dataset.spectraApp="desktop";var p=location.pathname;if(p==="/"||["landing","sign-in","sign-up","join","request-access","legal","public","school-data"].indexOf(p.split("/")[1])>=0){d.dataset.spectraPublic="";d.style.colorScheme="light"}else if(localStorage.getItem(${JSON.stringify(LAST_DARK_KEY)})==="true"){d.dataset.spectraDark="true";d.classList.add("dark")}}catch{}`;
