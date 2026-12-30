/* Paths inside a project, the same in a browser as on a server. Always with "/". */

export function normalizePath(path: string) {
  const rooted = path.startsWith("/");
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.length && parts.at(-1) !== "..") parts.pop();
    else if (!rooted) parts.push(part);
  }
  if (!parts.length) return rooted ? "/" : path.endsWith("/") ? "./" : ".";
  return `${rooted ? "/" : ""}${parts.join("/")}${path.endsWith("/") ? "/" : ""}`;
}

export const folderOf = (path: string) => {
  const at = path.lastIndexOf("/");
  return at < 0 ? "." : at === 0 ? "/" : path.slice(0, at);
};

export const joinPath = (folder: string, path: string) => normalizePath(path ? `${folder}/${path}` : folder);

const encoder = new TextEncoder();
export const bytesOf = (text: string) => encoder.encode(text).byteLength;
