"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { useTranslations } from "next-intl";
import { showToast } from "@/components/shell/toaster";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

// Export: PDF, Word and Markdown, with the option to include the full transcript. The file is
// generated on the server on the spot and downloaded (never stored). If the project has a minutes
// template there is also "Word (minutes template)", always without the transcript.

const FORMATS = [
  { id: "pdf", ext: ".pdf" },
  { id: "docx", ext: ".docx" },
  { id: "md", ext: ".md" },
] as const;

export function ExportMenu({
  meetingId,
  version,
  hasTemplate = false,
}: {
  meetingId: string;
  version: number;
  /** The meeting's project has a minutes template. */
  hasTemplate?: boolean;
}) {
  const t = useTranslations("Meeting.export");
  const [open, setOpen] = useState(false);
  const [transcript, setTranscript] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const formats = hasTemplate ? [...FORMATS, { id: "ata", ext: ".docx" } as const] : FORMATS;
  const download = async (format: (typeof formats)[number]["id"]) => {
    setBusy(format);
    try {
      const query = new URLSearchParams({
        formato: format,
        ...(transcript && format !== "ata" && { transcricao: "1" }),
      });
      const response = await fetch(`/api/meetings/${meetingId}/export?${query}`);
      if (!response.ok) {
        // The template was removed, or the meeting moved to another project, after the page was
        // opened.
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        if (
          format === "ata" &&
          (body?.error === "noTemplate" || body?.error === "templateFailed")
        ) {
          showToast("error", t("failed.title"), t(`failed.${body.error}`));
          return;
        }
        throw new Error(String(response.status));
      }
      const name =
        /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ??
        `reuniao.${format}`;
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      URL.revokeObjectURL(url);
      setOpen(false);
      showToast("success", t("done"));
    } catch {
      showToast("error", t("failed.title"), t("failed.description"));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="h-10 gap-2 px-3.5 max-md:h-11 max-md:flex-1"
        >
          <Download aria-hidden className="size-4" strokeWidth={1.5} />
          {t("button")}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={16}
        className="flex w-[260px] flex-col gap-0.5 p-1.5"
        aria-label={t("button")}
      >
        {formats.map((f) => (
          <button
            key={f.id}
            type="button"
            disabled={busy !== null}
            onClick={() => download(f.id)}
            className="flex h-10 items-center justify-between rounded-md px-2.5 text-left text-sm outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/30 disabled:opacity-60"
          >
            <span>{busy === f.id ? t("busy", { format: t(f.id) }) : t(f.id)}</span>
            <span className="font-mono text-xs text-muted-foreground">{f.ext}</span>
          </button>
        ))}
        <div className="my-1 h-px bg-border" />
        <div className="flex items-center gap-2.5 px-2.5 py-2">
          <Checkbox
            id="export-transcript"
            checked={transcript}
            onCheckedChange={(v) => setTranscript(v === true)}
          />
          <Label htmlFor="export-transcript" className="text-[13px] font-normal">
            {t("transcript")}
          </Label>
        </div>
        <span className="px-2.5 pb-1.5 text-xs text-muted-foreground">
          {t("note", { number: version })}
        </span>
      </PopoverContent>
    </Popover>
  );
}
