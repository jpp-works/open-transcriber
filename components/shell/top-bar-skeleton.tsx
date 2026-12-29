import { AppLogo } from "@/components/common/app-logo";
import { Skeleton } from "@/components/ui/skeleton";
import { TopBar } from "./top-bar";

/**
 * While the session loads: the bar already has its final shape (app logo visible, blocks in place
 * of the tabs and avatar), so nothing jumps when the data arrives.
 */
export function TopBarSkeleton({
  appName,
  tabs = false,
}: {
  appName: string;
  /** With tabs: on a phone they sit at the bottom of the screen. */
  tabs?: boolean;
}) {
  return (
    <TopBar
      start={
        <>
          <AppLogo name={appName} />
          <Skeleton className="h-5 w-56 self-center rounded-sm max-md:hidden" />
          {tabs && (
            <div
              data-tab-bar
              aria-hidden
              className="fixed inset-x-0 bottom-0 h-(--tab-bar) border-t bg-card md:hidden"
            />
          )}
        </>
      }
      end={
        <>
          <Skeleton className="size-10" />
          <Skeleton className="size-8 rounded-full" />
        </>
      }
    />
  );
}
