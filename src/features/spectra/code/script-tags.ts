export type ScriptTag = { start: number; end: number; attributes: string; source: string; sourceStart: number };

/**
 * A page's `<script …>…</script>` pairs, in order. Read by walking once: the
 * one pattern that would match them starts over at every tag left open, which
 * for a page of such tags takes the server many seconds.
 */
export function scriptTags(html: string): ScriptTag[] {
  const opening = /<script\b/gi, closing = /<\/script\s*>/gi;
  const found: ScriptTag[] = [];
  for (let open = opening.exec(html); open; open = opening.exec(html)) {
    const attributesAt = open.index + open[0].length;
    const sourceStart = html.indexOf(">", attributesAt) + 1;
    if (!sourceStart) break;
    closing.lastIndex = sourceStart;
    const close = closing.exec(html);
    if (!close) break;
    const end = close.index + close[0].length;
    found.push({ start: open.index, end, attributes: html.slice(attributesAt, sourceStart - 1), source: html.slice(sourceStart, close.index), sourceStart });
    opening.lastIndex = end;
  }
  return found;
}

/** The page with each script put as `written` says; undefined leaves one as it is. */
export function replaceScripts(html: string, written: (tag: ScriptTag, whole: string) => string | undefined) {
  let page = "", at = 0;
  for (const tag of scriptTags(html)) {
    const whole = html.slice(tag.start, tag.end);
    page += html.slice(at, tag.start) + (written(tag, whole) ?? whole);
    at = tag.end;
  }
  return page + html.slice(at);
}
