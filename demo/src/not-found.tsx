import { Button } from "@/components/ui/button";
import type { AppLocale } from "@/i18n/routing";
import { Link } from "./next/i18n-navigation";
import { TEXTS } from "./texts";

/** Unknown address, below the top bar: you go back to the start without losing anything. */
export function NotFound({ locale }: { locale: AppLocale }) {
  const { title, back } = TEXTS[locale].notFound;
  return (
    <div className="flex flex-col items-center gap-4 py-24 text-center">
      <h1 className="text-xl font-semibold">{title}</h1>
      <Button asChild>
        <Link href="/calendar">{back}</Link>
      </Button>
    </div>
  );
}
