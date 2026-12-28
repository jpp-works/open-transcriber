import * as calendar from "@/app/[locale]/(app)/calendar/page";
import * as history from "@/app/[locale]/(app)/history/page";
import AppLayout from "@/app/[locale]/(app)/layout";
import * as management from "@/app/[locale]/(app)/management/page";
import * as meeting from "@/app/[locale]/(app)/meetings/[id]/page";
import * as tasks from "@/app/[locale]/(app)/tasks/page";

/** The demo screens: the same files as the app. */
export const PAGES = {
  "/calendar": calendar,
  "/history": history,
  "/tasks": tasks,
  "/management": management,
  "/meetings/[id]": meeting,
};

/** The app's top bar and frame around the screen. */
export const Shell = AppLayout as unknown as React.FC<{
  children: React.ReactNode;
}>;
