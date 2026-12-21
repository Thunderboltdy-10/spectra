import { lazy, Suspense, type AnchorHTMLAttributes, type ComponentType, type ImgHTMLAttributes, type ReactNode } from "react";
import { openInSpectra } from "../host";

/* The parts of Next.js the editor uses. A page of the app opens in Spectra itself. */

const router = { push: openInSpectra, replace: openInSpectra, prefetch: () => undefined, back: () => undefined, forward: () => undefined, refresh: () => undefined };
const noParams = new URLSearchParams();
export const useRouter = () => router;
export const usePathname = () => "/assistant-view";
export const useSearchParams = () => noParams;
export const useParams = () => ({});
export const useSelectedLayoutSegment = () => null;
export const redirect = openInSpectra;
export const notFound = () => {
  throw new Error("Not found");
};

export function Link({ href, children, prefetch: _prefetch, scroll: _scroll, replace: _replace, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; prefetch?: unknown; scroll?: unknown; replace?: unknown; children?: ReactNode }) {
  return (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        props.onClick?.(event);
        if (event.defaultPrevented) return;
        event.preventDefault();
        openInSpectra(String(href));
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
