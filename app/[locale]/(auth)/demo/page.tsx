import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DemoStart } from "@/components/demo/demo-start";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Demo.start");
  return { title: t("title") };
}

export default function DemoPage() {
  return <DemoStart />;
}
