/** Lines that came and went. */
export function Count({ added, removed }: { added: number | null; removed: number | null }) {
  if (!added && !removed) return null;
  return (
    <span className="code-count">
      {added ? <span data-kind="added">+{added}</span> : null}
      {removed ? <span data-kind="removed">−{removed}</span> : null}
    </span>
  );
}
