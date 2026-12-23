/*
 * How tall a sandboxed page wants to be, measured inside its frame, and the
 * host's guard against a page that grows every time it is given room.
 */

/**
 * Defines `spectraContentHeight()` in the frame. The document is never shorter
 * than its frame, so the height comes from what is in it: a frame can shrink as
 * well as grow. A part that fills the frame and scrolls inside asks for the
 * room its hidden content needs, and a page that hides what overflows it gets
 * its scrolling back. A page that fits shows no scrollbar, which a zoomed
 * window would otherwise draw for a fraction of a pixel. A bar takes width, so
 * a drawing measured beside one comes out shorter than it will be: the page is
 * measured with the bar put away, once for each size it has.
 */
export const CONTENT_HEIGHT_SCRIPT = `var spectraBarred="",spectraBarredHeight=0;function spectraContentHeight(){var root=document.documentElement,body=document.body;if(!body)return 0;var frame=window.innerHeight||0,y=window.scrollY||0;if(root.hasAttribute("data-spectra-snug")&&root.scrollHeight>frame+2){root.removeAttribute("data-spectra-snug");root.style.removeProperty("overflow-y");}var bar=frame>0&&!root.style.overflowY&&window.innerWidth>root.clientWidth;if(bar){var size=[frame,window.innerWidth,root.scrollHeight].join();if(size===spectraBarred)return spectraBarredHeight;spectraBarred=size;root.setAttribute("data-spectra-snug","");root.style.setProperty("overflow-y","hidden","important");}var style=getComputedStyle(body);var height=0;for(var i=0;i<body.children.length;i++){var child=body.children[i];if(/^(SCRIPT|STYLE|TEMPLATE|LINK)$/.test(child.tagName))continue;var box=child.getBoundingClientRect();if(!box.height&&!box.width)continue;var own=getComputedStyle(child);if(own.position==="fixed")continue;height=Math.max(height,box.bottom+y+(parseFloat(own.marginBottom)||0));}height+=(parseFloat(style.paddingBottom)||0);if(root.scrollHeight>frame)height=Math.max(height,root.scrollHeight);if(body.clientHeight<frame-1||body.scrollHeight>body.clientHeight+1)height=Math.max(height,body.scrollHeight);if(!body.children.length)height=Math.max(height,body.getBoundingClientRect().height);var room=0;if(frame>0){var all=body.getElementsByTagName("*");for(var j=0;j<all.length&&j<1500;j++){var part=all[j];var inner=part.clientHeight;if(!inner||inner<frame*0.6)continue;var over=part.scrollHeight-inner;if(over<2)continue;var flow=getComputedStyle(part).overflowY;if(flow==="auto"||flow==="scroll"||(flow==="hidden"&&part.parentElement===body&&over>24))room=Math.max(room,over);}}if(room)height=Math.max(height,frame)+room;if(bar&&height>frame+2){root.removeAttribute("data-spectra-snug");root.style.removeProperty("overflow-y");}if(height-frame>24&&!root.hasAttribute("data-spectra-scrolls")&&(/hidden|clip/.test(getComputedStyle(root).overflowY)||/hidden|clip/.test(style.overflowY))){root.setAttribute("data-spectra-scrolls","");root.style.setProperty("overflow-y","auto","important");body.style.setProperty("overflow-y","visible","important");}if(frame>0&&height>=frame-2&&height<=frame+2&&!root.style.overflowY){root.setAttribute("data-spectra-snug","");root.style.setProperty("overflow-y","hidden","important");}if(bar)spectraBarredHeight=Math.ceil(height);return Math.ceil(height);}`;

export type HeightGuard = { last: number; before: number; step: number; repeats: number; flips: number; at: number };

export const heightGuard = (): HeightGuard => ({ last: 0, before: 0, step: 0, repeats: 0, flips: 0, at: 0 });

/**
 * A page sized to its frame (100vh plus a margin) grows by the same step every
 * time it is given room. After a few equal steps in a row, stop feeding it.
 * A page whose height flips between two values (a scrollbar that comes and
 * goes, a chart redrawn at each width) would twitch for ever: after two flips
 * the frame keeps the taller height until the page settles.
 * Returns whether the frame should take this height.
 */
export function takesHeight(guard: HeightGuard, next: number, now = Date.now()) {
  const step = next - guard.last;
  const soon = now - guard.at < 600;
  guard.repeats = soon && step > 0 && step === guard.step ? guard.repeats + 1 : 0;
  guard.flips = !soon ? 0 : next === guard.before && next !== guard.last ? guard.flips + 1 : guard.flips;
  guard.step = step;
  guard.before = guard.last;
  guard.last = next;
  guard.at = now;
  if (guard.repeats >= 3) return false;
  return guard.flips < 2 || next > guard.before;
}
