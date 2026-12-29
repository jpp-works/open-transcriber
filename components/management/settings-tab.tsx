"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Check } from "lucide-react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { Controller, useForm, useWatch } from "react-hook-form";
import { SubmitButton } from "@/components/auth/auth-card";
import { showToast } from "@/components/shell/toaster";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useRouter } from "@/i18n/navigation";
import {
  companySettingsSchema,
  LOGO_MAX_BYTES,
  LOGO_TYPES,
  TIME_ZONES,
  type CompanySettingsInput,
} from "@/lib/schemas/settings";
import { saveCompanySettingsAction, type CompanySettingsError } from "@/server/actions/settings";

// Admin › Settings: on the left the company (name and logo, off by default), on the right the
// default language and the time zone. Everything is a draft until "Save settings", with "There are
// unsaved changes" and "Discard". The chosen logo is part of the draft.

const ZONE_LABEL = {
  "Europe/Lisbon": "lisbon",
  "Atlantic/Azores": "azores",
  "Africa/Luanda": "luanda",
  "America/Sao_Paulo": "saoPaulo",
} as const satisfies Record<(typeof TIME_ZONES)[number], string>;

/** The logo in the draft: what is shown and, if new, the file to send. */
type LogoDraft = { url: string | null; file: File | null };

export function SettingsTab({
  initial,
  logoUrl,
}: {
  initial: CompanySettingsInput;
  logoUrl: string | null;
}) {
  const t = useTranslations("Management.settings");
  const toasts = useTranslations("Toasts");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [done, setDone] = useState(false);
  const values = useMemo(() => initial, [initial]);
  const form = useForm<CompanySettingsInput>({
    resolver: zodResolver(companySettingsSchema),
    values,
  });
  const [companyName, showLogo] = useWatch({
    control: form.control,
    name: ["companyName", "showLogo"],
  });

  // The saved logo and the draft one. When the page comes back from the server with another logo,
  // the draft follows.
  const [saved, setSaved] = useState(logoUrl);
  const [logo, setLogo] = useState<LogoDraft>({ url: logoUrl, file: null });
  const [serverLogo, setServerLogo] = useState(logoUrl);
  if (serverLogo !== logoUrl) {
    setServerLogo(logoUrl);
    setSaved(logoUrl);
    setLogo({ url: logoUrl, file: null });
  }
  const [logoError, setLogoError] = useState<CompanySettingsError | null>(null);
  const logoDirty = logo.file !== null || logo.url !== saved;
  const dirty = form.formState.isDirty || logoDirty;

  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 2000);
    return () => clearTimeout(timer);
  }, [done]);

  // Previews of new images are released once they are no longer shown.
  useEffect(() => {
    const url = logo.url;
    return () => {
      if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
    };
  }, [logo.url]);

  const pick = (file: File | undefined) => {
    if (!file) return;
    setLogoError(null);
    if (!(LOGO_TYPES as readonly string[]).includes(file.type)) return setLogoError("logoType");
    if (file.size > LOGO_MAX_BYTES) return setLogoError("logoSize");
    setLogo({ url: URL.createObjectURL(file), file });
  };

  const discard = () => {
    form.reset(values);
    setLogo({ url: saved, file: null });
    setLogoError(null);
  };

  const onSubmit = form.handleSubmit((data) =>
    startTransition(async () => {
      const body = new FormData();
      body.set("values", JSON.stringify(data));
      if (logo.file) body.set("logo", logo.file);
      else if (saved && !logo.url) body.set("removeLogo", "1");
      const result = await saveCompanySettingsAction(body).catch(() => null);
      if (!result?.ok) {
        if (
          result?.error === "logoType" ||
          result?.error === "logoSize" ||
          result?.error === "demoDisabled"
        ) {
          setLogoError(result.error);
          return;
        }
        showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
        return;
      }
      form.reset(data);
      setSaved(logo.url);
      setLogo({ url: logo.url, file: null });
      setDone(true);
      showToast("success", t("toast.title"), t("toast.description"));
      router.refresh();
    }),
  );

  const zones: string[] = [...TIME_ZONES];
  if (!zones.includes(initial.timeZone)) zones.push(initial.timeZone);

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="grid grid-cols-2 items-start gap-4 max-lg:grid-cols-1">
        <section
          aria-labelledby="settings-company"
          className="flex flex-col gap-4 rounded-lg border bg-card shadow-card p-5"
        >
          <h2 id="settings-company" className="text-base font-semibold">
            {t("company")}
          </h2>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="settings-name">{t("name")}</Label>
            <Input
              id="settings-name"
              className="h-10"
              autoComplete="off"
              maxLength={80}
              {...form.register("companyName")}
            />
          </div>
          <div className="flex items-center justify-between gap-4 border-t pt-4">
            <div>
              <Label htmlFor="settings-show-logo">{t("showLogo")}</Label>
              <p className="text-xs text-muted-foreground">{t("showLogoHint")}</p>
            </div>
            <Controller
              control={form.control}
              name="showLogo"
              render={({ field }) => (
                <Switch
                  id="settings-show-logo"
                  checked={field.value}
                  onCheckedChange={field.onChange}
                />
              )}
            />
          </div>
          {showLogo && (
            <LogoField
              companyName={companyName}
              url={logo.url}
              error={logoError ? t(`errors.${logoError}` as "errors.logoType") : null}
              onPick={pick}
              onRemove={() => {
                setLogo({ url: null, file: null });
                setLogoError(null);
              }}
            />
          )}
        </section>

        <section
          aria-labelledby="settings-region"
          className="flex flex-col gap-4 rounded-lg border bg-card shadow-card p-5"
        >
          <h2 id="settings-region" className="text-base font-semibold">
            {t("region")}
          </h2>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="settings-language">{t("language")}</Label>
            <Controller
              control={form.control}
              name="defaultLocale"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger
                    id="settings-language"
                    className="h-10 w-full"
                    aria-describedby="settings-language-hint"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="pt">{t("locales.pt")}</SelectItem>
                    <SelectItem value="en">{t("locales.en")}</SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
            <span id="settings-language-hint" className="text-xs text-muted-foreground">
              {t("languageHint")}
            </span>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="settings-time-zone">{t("timeZone")}</Label>
            <Controller
              control={form.control}
              name="timeZone"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger
                    id="settings-time-zone"
                    className="h-10 w-full"
                    aria-describedby="settings-time-zone-hint"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {zones.map((zone) => (
                      <SelectItem key={zone} value={zone}>
                        {zone in ZONE_LABEL
                          ? t(`timeZones.${ZONE_LABEL[zone as keyof typeof ZONE_LABEL]}`)
                          : zone}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            <span id="settings-time-zone-hint" className="text-xs text-muted-foreground">
              {t("timeZoneHint")}
            </span>
          </div>
        </section>
      </div>

      <div className="flex items-center justify-end gap-3 max-md:flex-wrap">
        {dirty && !pending && (
          <span className="text-[13px] text-muted-foreground">{t("unsaved")}</span>
        )}
        <Button
          type="button"
          variant="ghost"
          className="h-10 px-3.5"
          disabled={!dirty || pending}
          onClick={discard}
        >
          {t("discard")}
        </Button>
        <SubmitButton
          pending={pending}
          pendingLabel={t("saving")}
          disabled={(!dirty && !done) || !companyName?.trim()}
          className="h-10 w-auto px-4.5"
        >
          {done && !dirty ? (
            <>
              <Check aria-hidden className="size-4" strokeWidth={1.5} />
              {t("saved")}
            </>
          ) : (
            t("save")
          )}
        </SubmitButton>
      </div>
    </form>
  );
}

function LogoField({
  companyName,
  url,
  error,
  onPick,
  onRemove,
}: {
  companyName: string;
  url: string | null;
  error: string | null;
  onPick: (file: File | undefined) => void;
  onRemove: () => void;
}) {
  const t = useTranslations("Management.settings");
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-col gap-1.5">
      <span id="settings-logo-label" className="text-sm font-medium">
        {t("logo")}
      </span>
      <div className="flex flex-wrap items-center gap-3">
        <span
          className={
            url
              ? "inline-flex h-10 w-24 items-center justify-center overflow-hidden rounded-md border"
              : "inline-flex h-10 w-24 items-center justify-center rounded-md border border-dashed border-input text-xs text-muted-foreground"
          }
        >
          {url ? (
            // eslint-disable-next-line @next/next/no-img-element -- file from the bucket or local preview
            <img src={url} alt={companyName} className="max-h-8 max-w-20 object-contain" />
          ) : (
            t("noLogo")
          )}
        </span>
        <input
          ref={input}
          type="file"
          accept=".png,.svg,image/png,image/svg+xml"
          aria-labelledby="settings-logo-label"
          aria-describedby="settings-logo-hint"
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => {
            onPick(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <Button
          type="button"
          variant="outline"
          className="h-9 px-3"
          onClick={() => input.current?.click()}
        >
          {url ? t("replace") : t("upload")}
        </Button>
        {url && (
          <Button type="button" variant="ghost" className="h-9 px-3" onClick={onRemove}>
            {t("remove")}
          </Button>
        )}
      </div>
      {error ? (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      ) : (
        <span id="settings-logo-hint" className="text-xs text-muted-foreground">
          {t("logoHint")}
        </span>
      )}
    </div>
  );
}
