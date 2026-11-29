export function workspacePath(workspaceId: string) {
  return `/workspace/${encodeURIComponent(workspaceId)}`;
}

export function libraryWorkPath(workId: string) {
  return `/library/${encodeURIComponent(workId)}`;
}
