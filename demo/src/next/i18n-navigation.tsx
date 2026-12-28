import type { AppLocale } from "@/i18n/routing";
import { hrefFor, type Href } from "../paths";
import { currentLocale, RedirectSignal, router, useRoute } from "../router";

// The same functions as i18n/navigation.ts (addresses translated per language), without Next.

export const useRouter = () => router;
/** The internal route ("/calendar"), as in next-intl; not the translated address. */
export const usePathname = () => useRoute().route;

export const getPathname = ({ href, locale }: { href: Href; locale: AppLocale }) =>
  hrefFor(href, locale);

export function redirect({ href, locale }: { href: Href; locale: string }): never {
  throw new RedirectSignal(hrefFor(href, locale as AppLocale));
}

type LinkProps = Omit<React.ComponentProps<"a">, "href"> & {
  href: Href;
  locale?: AppLocale;
  prefetch?: boolean;
  scroll?: boolean;
  replace?: boolean;
};

export function Link({ href, locale, scroll, replace, onClick, ...rest }: LinkProps) {
  // Here there is nothing to load before the click.
  const { prefetch, ...props } = rest;
  void prefetch;
  const target = hrefFor(href, locale ?? currentLocale());
  return (
    <a
      {...props}
      href={target}
      onClick={(event) => {
        onClick?.(event);
        const other = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
        if (event.defaultPrevented || event.button !== 0 || other || props.target) return;
        event.preventDefault();
        router.go(target, { replace, scroll });
      }}
    />
  );
}
