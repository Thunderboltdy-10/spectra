/*
 * The frame a visual is drawn in while it is still being written. It shows the
 * markup and styles as they come and runs none of the visual's own scripts, so
 * half-written work can neither fail nor misbehave. New parts are merged into
 * what is drawn: nothing already there blinks or starts again.
 */

import { CONTENT_HEIGHT_SCRIPT } from "../embed/content-height";
import { SPECTRA_EMBED_TOKEN_ALIASES, type SpectraSandboxTheme } from "../embed/theme-tokens";
import { WIDGET_MESSAGE, widgetThemeCss, type WidgetTheme } from "./widget-document";

export const DRAFT_MESSAGE = { html: "spectra-draft:html", ready: "spectra-draft:ready" } as const;

const csp = (nonce: string) =>
  `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'`;

const SCRIPT = `(function(){${CONTENT_HEIGHT_SCRIPT}
var last=0;
function report(){var h=spectraContentHeight();if(h&&h!==last){last=h;parent.postMessage({type:"${WIDGET_MESSAGE.size}",height:h},"*");}}
function list(nodes){return Array.prototype.slice.call(nodes);}
function merge(into,from){
  var want=list(from.childNodes);
  for(var i=0;i<want.length;i++){
    var next=want[i],had=into.childNodes[i];
    if(!had){into.appendChild(document.importNode(next,true));continue;}
    if(had.nodeType!==next.nodeType||had.nodeName!==next.nodeName){into.replaceChild(document.importNode(next,true),had);continue;}
    if(next.nodeType===1){
      list(had.attributes).forEach(function(a){if(!next.hasAttribute(a.name))had.removeAttribute(a.name);});
      list(next.attributes).forEach(function(a){if(had.getAttribute(a.name)!==a.value)had.setAttribute(a.name,a.value);});
      merge(had,next);
    }else if(had.nodeValue!==next.nodeValue)had.nodeValue=next.nodeValue;
  }
  while(into.childNodes.length>want.length)into.removeChild(into.lastChild);
}
var page=document.getElementById("spectra-draft");
window.addEventListener("message",function(e){
  if(e.source!==parent||!e.data)return;
  var d=e.data;
  if(d.type==="${DRAFT_MESSAGE.html}"&&typeof d.html==="string"){
    var doc=new DOMParser().parseFromString(d.html,"text/html");
    list(doc.querySelectorAll("script,link,meta,base,title,iframe,object,embed")).forEach(function(n){n.remove();});
    var box=document.createElement("div");
    list(doc.head.querySelectorAll("style")).concat(list(doc.body.childNodes)).forEach(function(n){box.appendChild(n);});
    document.body.className=doc.body.className;
    merge(page,box);
    requestAnimationFrame(report);
  }
  if(d.type==="${WIDGET_MESSAGE.theme}"&&(d.theme==="light"||d.theme==="dark"))document.documentElement.setAttribute("data-theme",d.theme);
  if(d.type==="${WIDGET_MESSAGE.fonts}"&&typeof d.css==="string"&&!document.getElementById("spectra-fonts")){var s=document.createElement("style");s.id="spectra-fonts";s.textContent=d.css;document.head.appendChild(s);}
});
if(typeof ResizeObserver==="function")new ResizeObserver(report).observe(document.body);
window.addEventListener("resize",report);
parent.postMessage({type:"${DRAFT_MESSAGE.ready}"},"*");
})();`;

export function buildDraftDocument(input: { nonce: string; theme: WidgetTheme; kind: "widget" | "code"; tokens: SpectraSandboxTheme["themeTokens"] }) {
  const tokens = Object.entries(input.tokens)
    .map(([name, value]) => `${name}:${value}`)
    .join(";");
  const aliases = Object.entries(SPECTRA_EMBED_TOKEN_ALIASES)
    .map(([name, [token, fallback]]) => `--spectra-${name}:var(${token},${fallback})`)
    .join(";");
  return [
    "<!doctype html>",
    `<html lang="en" data-theme="${input.theme}"><head><meta charset="utf-8">`,
    `<meta http-equiv="Content-Security-Policy" content="${csp(input.nonce)}">`,
    `<style>${widgetThemeCss()}:root{${tokens};${aliases}}html,body{background:transparent}body{padding:${input.kind === "widget" ? "8px 0" : "18px"}}</style>`,
    `</head><body><div id="spectra-draft"></div><script nonce="${input.nonce}">${SCRIPT}</script></body></html>`,
  ].join("");
}
