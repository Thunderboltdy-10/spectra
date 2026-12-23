import { lazy, Suspense, useSyncExternalStore, type AnchorHTMLAttributes, type ComponentType, type ImgHTMLAttributes, type ReactNode } from "react";
import { go, history, listen, pathNow, searchNow } from "../address";

/* Next.js as Spectra's pages use it, over the address kept in the view (address.ts). */

type Options = { scroll?: boolean };
const router = {
  push: (href: string, _options?: Options) => go(href),
  replace: (href: string, _options?: Options) => go(href, { replace: true }),
  prefetch: () => undefined,
  back: history.back,
  forward: history.forward,
  refresh: () => undefined,
};
export const useRouter = () => router;
export const usePathname = () => useSyncExternalStore(listen, pathNow);

let kept = { search: "", params: new URLSearchParams() };
const paramsNow = () => {
  const search = searchNow();
  if (search !== kept.search) kept = { search, params: new URLSearchParams(search) };
  return kept.params;
};
export const useSearchParams = () => useSyncExternalStore(listen, paramsNow);
export const useParams = () => ({});
export const useSelectedLayoutSegment = () => null;
export const redirect = (href: string) => go(href, { replace: true });
export const notFound = () => {
  throw new Error("Not found");
};

type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; prefetch?: unknown; scroll?: unknown; replace?: boolean; children?: ReactNode };
export function Link({ href, children, prefetch: _prefetch, scroll: _scroll, replace, ...props }: LinkProps) {
  return (
    <a
      {...props}
      href={String(href)}
      onClick={(event) => {
        props.onClick?.(event);
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || (props.target && props.target !== "_self")) return;
        event.preventDefault();
        go(String(href), { replace });
      }}
    >
      {children}
    </a>
  );
}

export function Image({ src, alt, priority: _priority, fill: _fill, unoptimized: _unoptimized, ...props }: ImgHTMLAttributes<HTMLImageElement> & { src: string; priority?: unknown; fill?: unknown; unoptimized?: unknown }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img {...props} src={src} alt={alt ?? ""} />;
}

type Loaded = ComponentType<Record<string, unknown>>;
export function dynamic(load: () => Promise<Loaded | { default: Loaded }>, options?: { loading?: ComponentType }) {
  const Part = lazy(async () => {
    const found = await load();
    return typeof found === "object" && "default" in found ? found : { default: found as Loaded };
  });
  const Loading = options?.loading;
  return function Dynamic(props: Record<string, unknown>) {
    return (
      <Suspense fallback={Loading ? <Loading /> : null}>
        <Part {...props} />
      </Suspense>
    );
  };
}
